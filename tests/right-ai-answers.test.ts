import { afterEach, describe, expect, it, vi } from 'vitest';

import { readableMessage } from '@/lib/ai/foodLines';
import { createFoodPipelineTrace } from '@/lib/ai/foodPipelineTrace';
import { dropWholeMessageEstimates, noteMissingFoods } from '@/lib/ai/missingFoods';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import type { MealAssistantState } from '@/lib/ai/mealAssistantSchema';
import type { LearnedFood } from '@/lib/nutrition/learnedFoods';
import { finalizeAssistantResponse } from '@/lib/nutrition/trust/finalize';
import { correctMealSpelling } from '@/lib/nutrition/trust/mealSpelling';
import { buildQaState } from './utils/assistantQaHarness';

/**
 * The AI often reads a message right and our own rules then break it. Here the AI's answer is written by hand and
 * correct, so a wrong card is our bug. Nothing calls OpenAI: these prove the rules, not the model.
 */
type Food = { name: string; quantity: number; unit: string; kcal: number };
type Action = 'create_pending_meal' | 'add_to_pending_meal' | 'replace_pending_meal';
const foods = (text: string): Food[] => text.split(';').map((part) => {
  const [name, quantity, unit, kcal] = part.trim().split(',');
  return { name: name!, quantity: Number(quantity), unit: unit!, kcal: Number(kcal) };
});

function aiAnswer(message: string, items: Food[], action: Action) {
  return JSON.stringify({
    action, confidence: 0.95, mealContext: { restaurant: null, brand: null, mealName: null, mealType: 'generic' },
    ambiguity: { isAmbiguous: false, reason: null, clarificationQuestion: null }, userFacingMessage: 'ok',
    items: items.map((food) => ({
      rawText: items.length === 1 ? message : food.name.toLowerCase(), canonicalName: food.name, databaseName: food.name, restaurant: null, brand: null, category: 'food',
      quantity: { amount: food.quantity, unit: food.unit, naturalUnit: food.unit }, servingDefault: { amount: 1, unit: food.unit, reason: 'standard' },
      modifiers: [], mustIncludeTerms: [], mustNotMatchTerms: [], confidence: 0.95, needsClarification: false, clarificationQuestion: null,
      portionEstimate: { grams: Math.round(food.kcal / 1.8), kcal: food.kcal, proteinG: Math.round(food.kcal * 0.05), carbsG: Math.round(food.kcal * 0.12), fatG: Math.round(food.kcal * 0.035), kcalPerUnit: food.kcal / food.quantity },
    })),
  });
}

/** Answers for the message it was asked about. A lookup of one food gets only that food. */
function stubAi(message: string, items: Food[], action: Action) {
  vi.stubEnv('OPENAI_API_KEY', 'offline-placeholder');
  vi.stubGlobal('fetch', async (url: string | URL | Request, options?: RequestInit) => {
    const body = String(options?.body ?? '');
    if (!String(url instanceof Request ? url.url : url).includes('openai') || !body.includes('create_pending_meal')) return new Response('{}', { status: 503 });
    const alone = !body.includes(JSON.stringify(message).slice(1, -1));
    const asked = alone ? items.filter((food) => body.slice(-1500).toLowerCase().includes(food.name.toLowerCase().split(' ').at(-1)!.replace(/s$/, ''))) : items;
    return new Response(JSON.stringify({
      id: 'x', object: 'chat.completion', created: 1, model: 'gpt-4.1-mini', usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', refusal: null, content: aiAnswer(message, asked, alone ? 'create_pending_meal' : action) } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
  });
}

async function send(typed: string, state: MealAssistantState, learnedFoods: LearnedFood[] = []) {
  const message = readableMessage(typed);
  const raw = await runMealAssistant({ message, state, context: { favoriteMeals: [], recentMeals: [] }, conversationHistory: [] } as never, { trace: createFoodPipelineTrace(), learnedFoods });
  return noteMissingFoods(dropWholeMessageEstimates(finalizeAssistantResponse(raw, message, message, state.currentMealItems), message), message);
}

async function chat(...turns: Array<[message: string, ai: string, action?: Action]>) {
  let state = buildQaState() as MealAssistantState;
  for (const [message, ai, action = state.currentMealItems.length ? 'replace_pending_meal' : 'create_pending_meal'] of turns) {
    stubAi(message, foods(ai), action);
    state = (await send(message, state)).next_state;
  }
  return state.currentMealItems.map((item) => ({ name: item.food_name.toLowerCase(), quantity: item.quantity, calories: Math.round(item.calories) }));
}

async function offline(message: string, learnedFoods: LearnedFood[] = []) {
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 503 }));
  return (await send(message, buildQaState() as MealAssistantState, learnedFoods)).meal.items;
}

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('a right AI answer stays right', () => {
  it.each([
    ['steak with butter', 'Steak,6,oz,400; Butter,1,tbsp,102', [[/steak/, 300, 560], [/butter/, 90, 110]]],
    ['bagel with cream cheese, 2 eggs, 3 slices of bacon and oj', 'Bagel,1,bagel,270; Cream cheese,2,tbsp,100; Egg,2,egg,145; Bacon,3,slice,130; Orange juice,8,fl oz,110', [[/bagel/, 220, 340], [/cream cheese/, 70, 130], [/egg/, 130, 190], [/bacon/, 100, 180], [/orange juice/, 90, 130]]],
    ['steak and eggs', 'Steak,6,oz,400; Eggs,2,egg,145', [[/steak/, 300, 560], [/egg/, 130, 190]]],
    ['ice cream', 'Vanilla ice cream,1,cup,270', [[/ice cream/, 230, 330]]],
  ] as const)('%s', async (message, ai, want) => {
    const items = await chat([message, ai]);
    expect(items).toHaveLength(want.length);
    for (const [name, low, high] of want) {
      const row = items.find((item) => name.test(item.name))!;
      expect(row, String(name)).toBeDefined();
      expect(row.calories).toBeGreaterThanOrEqual(low);
      expect(row.calories).toBeLessThanOrEqual(high);
    }
  });

  it('swaps the fries for the salad at the salad\'s own calories', async () => {
    const items = await chat(['burger and fries', 'Hamburger,1,burger,400; French fries,1,serving,320'], ['no fries, i had a side salad instead', 'Hamburger,1,burger,400; Side salad,1,salad,60']);
    expect(items.map((item) => item.name)).toEqual(['hamburger', 'side salad']);
    expect(items[1]!.calories).toBeLessThan(100);
  });

  it('reads "12 wings 2 beers" as both counts', async () => {
    const items = await chat(['wings and beer', 'Chicken wings,6,wing,540; Beer,1,can,150'], ['12 wings 2 beers', 'Chicken wings,12,wing,1080; Beer,2,can,300']);
    expect(items.map((item) => item.quantity)).toEqual([12, 2]);
  });

  it('counts "had 4 more" on the one beer', async () => {
    const items = await chat(['beer', 'Beer,1,can,150'], ['had 4 more', 'Beer,5,can,750']);
    expect(items).toHaveLength(1);
    expect(items[0]!.quantity).toBe(5);
  });

  it('replaces the yogurt when they say which one it was', async () => {
    const items = await chat(['greek yogurt and berries', 'Greek yogurt,1,cup,150; Mixed berries,0.5,cup,40'], ['nonfat yogurt', 'Nonfat Greek yogurt,1,cup,130; Mixed berries,0.5,cup,40']);
    expect(items.filter((item) => item.name.includes('yogurt'))).toHaveLength(1);
  });

  it('uses the whole can, not the cup logged before it', async () => {
    const items = await chat(['soup', 'Chicken noodle soup,1,cup,80'], ['tomato soup, a whole can', 'Tomato soup,1,can,220']);
    expect(items).toHaveLength(1);
    expect(items[0]!.name).toContain('tomato');
    expect(items[0]!.calories).toBeGreaterThan(150);
  });
});

describe('without the AI', () => {
  it.each([
    ['a side salad', [[/salad/, 20, 80]]],
    ['veggie burger', [[/veggie burger/, 250, 450]]],
    ['2 turkey burgers', [[/turkey burger/, 550, 800]]],
    ['chicken burger', [[/chicken burger/, 280, 450]]],
    ['french toast 3 slices', [[/french toast/, 400, 650]]],
    ['a burger without the bun', [[/burger/, 250, 360]]],
    ['didnt eat the fries, just the burger', [[/burger/, 350, 600]]],
    ['2 slices of leftover pizza', [[/pizza/, 480, 700]]],
    ['a large coke', [[/cola|coke/, 250, 330]]],
    ['coffee with a splash of cream', [[/coffee/, 0, 10], [/cream/, 30, 110]]],
    ['jello', [[/jello/, 50, 100]]],
    ['ice cream', [[/ice cream/, 230, 330]]],
    ['2 oatmeal cookies', [[/cookie/, 80, 350]]],
    // Found by the real-AI run on 2026-12-24.
    ['chicken wings, 6', [[/wing/, 400, 620]]],
    ['a cup and a half of chili', [[/chili/, 380, 520]]],
    ['idk maybe 2 cups of chili', [[/chili/, 500, 680]]],
    ['sleeve of saltines', [[/saltine/, 450, 500]]],
    ['4 mozzarella sticks', [[/mozzarella/, 380, 450]]],
    ['100 g uncooked jasmine rice', [[/rice/, 350, 370]]],
    ['frosted flakes with milk', [[/frosted flakes/, 100, 180], [/milk/, 80, 160]]],
    ['honey nut cheerios with milk', [[/cheerios/, 120, 160], [/milk/, 80, 160]]],
    ['1.5 cups cheerios w skim', [[/cheerios/, 130, 150], [/skim milk/, 75, 95]]],
    ['bowl of corn flakes', [[/corn flakes/, 90, 180]]],
    ['pierogies, 6, with sour cream', [[/pierog/, 400, 540], [/sour cream/, 20, 80]]],
    ['5 meatballs with marinara', [[/meatball/, 200, 400], [/marinara/, 40, 150]]],
    ['burrito bowl at home: 4 oz chicken, 1 cup white rice, salsa', [[/chicken/, 120, 260], [/rice/, 180, 250], [/salsa/, 5, 40]]],
    ['3 tamales with salsa', [[/tamale/, 500, 850], [/salsa/, 5, 40]]],
  ] as const)('%s', async (message, want) => {
    const items = await offline(message);
    expect(items).toHaveLength(want.length);
    for (const [name, low, high] of want) {
      const row = items.find((item) => name.test(item.food_name.toLowerCase()))!;
      expect(row, String(name)).toBeDefined();
      expect(row.calories).toBeGreaterThanOrEqual(low);
      expect(row.calories).toBeLessThanOrEqual(high);
    }
  });

  it('says so when it can\'t count one of two foods', async () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 503 }));
    const response = await send('2 empanadas with sour cream', buildQaState() as MealAssistantState);
    expect(response.assistant_reply + JSON.stringify(response.meal.items)).toMatch(/empanada/i);
  });

  it('gives the same card when the AI fails as when there is none', async () => {
    for (const message of ['a side salad', 'burger and a side salad', 'veggie burger', '2 rice cakes with almond butter']) {
      const none = (await offline(message)).map((item) => [item.food_name, item.calories]);
      vi.stubEnv('OPENAI_API_KEY', 'offline-placeholder');
      expect((await send(message, buildQaState() as MealAssistantState)).meal.items.map((item) => [item.food_name, item.calories]), message).toEqual(none);
    }
  });
});

describe('corrections that start with "and"', () => {
  async function talk(...turns: string[]) {
    let state = buildQaState() as MealAssistantState;
    vi.stubEnv('OPENAI_API_KEY', '');
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 503 }));
    for (const turn of turns) state = (await send(turn, state)).next_state;
    return state.currentMealItems.map((item) => item.food_name.toLowerCase());
  }
  // Each of these used to add a second one of the food it was told to remove.
  it.each([
    [['1 banana 1 apple', 'and take off the banana'], /apple/],
    [['1 banana 1 apple', 'and remove the banana'], /apple/],
    [['eggs and toast', 'also remove the toast'], /egg/],
    [['eggs and toast', 'also, take the toast off'], /egg/],
    [['turkey burger with cheddar', 'and take the cheese off'], /turkey burger/],
  ] as const)('%s', async (turns, left) => {
    const names = await talk(...turns);
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(left);
  });
  it('still adds a food', async () => expect(await talk('eggs and toast', 'and a banana')).toHaveLength(3));
  it('keeps the onion rings when the fries have a long name', async () => {
    const items = await chat(['hamburger with fries', 'Hamburger,1,item,250; Fast food French fries potatoes,1,serving,343'], ['no fries, i had onion rings instead', 'Hamburger,1,item,250; Onion rings,1,serving,410']);
    expect(items.map((item) => item.name)).toEqual(['hamburger', 'onion rings']);
    expect(items[1]!.calories).toBeGreaterThan(300);
  });
  it('reads "it was oat milk not cream"', async () => {
    const names = await talk('iced coffee with 2 tbsp heavy cream', 'it was oat milk not cream');
    expect(names).toHaveLength(2);
    expect(names[1]).toMatch(/oat milk/);
  });
});

describe('real foods that look like typos', () => {
  it.each(['burrata', 'jello', 'macaron', 'icee', 'bangers', 'broccolini', 'granita', 'linguica', 'bavette', 'calamansi'])('%s stays as typed', (food) => {
    expect(correctMealSpelling(food)).toBe(food);
  });
  it('still fixes a typo', () => expect(correctMealSpelling('brocolli')).toBe('broccoli'));
});

describe('foods they added themselves', () => {
  const lasagna: LearnedFood = { matchKey: 'moms lasagna', foodName: 'Moms lasagna', quantity: 1, unit: 'piece', calories: 420, protein: 28, carbs: 38, fat: 18, fiber: 0, sugar: 0, sodium: 0, own: true };
  it.each([['moms lasagna', 420], ["2 pieces of mom's lasagna", 840], ['half a moms lasagna', 210], ['i had moms lasagna for lunch', 420]] as const)('%s', async (message, calories) => {
    const items = await offline(message, [lasagna]);
    expect(items.map((item) => [item.food_name, item.calories])).toEqual([['Moms lasagna', calories]]);
  });
  it('reads the other foods as usual', async () => {
    const items = await offline('moms lasagna and 2 eggs', [lasagna]);
    expect(items).toHaveLength(2);
    expect(items[0]!.calories).toBe(420);
    expect(items[1]!.food_name).toMatch(/egg/i);
  });
});
