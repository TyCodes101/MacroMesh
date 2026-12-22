import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { amountOnly, asksAmount, saysSize, saysUsualAmount, tidySpokenPackages } from '@/lib/ai/spokenPackages';
import { packageNamedFor, packagePortion, packagedFoods } from '@/lib/nutrition/packagePortion';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { getItemSourceLine } from '@/lib/trust';
import { buildQaState, runQaScenario } from './utils/assistantQaHarness';

beforeEach(() => { vi.stubEnv('OPENAI_API_KEY', ''); });
afterEach(() => { vi.unstubAllEnvs(); });

const chat = async (...messages: string[]) => (await runQaScenario({ name: messages[0]!, messages })).turns.map(turn => turn.response);
const rows = (response: Awaited<ReturnType<typeof chat>>[number]) => response.meal.items.map(item => [item.food_name, item.quantity, item.unit, Math.round(item.calories)]);

describe('packages said the way people talk', () => {
  it('reads a count that comes after the food', () => {
    expect(tidySpokenPackages('I had cookie dough bites the candy, 2 boxes of it then a bag of popcorn'))
      .toBe('I had 2 boxes of cookie dough bites and a bag of popcorn');
    expect(tidySpokenPackages('popcorn, 3 bags of it')).toBe('3 bags of popcorn');
    expect(tidySpokenPackages('eggs then toast')).toBe('eggs and toast');
    expect(tidySpokenPackages('how much of it then?')).toBe('how much of it then?');
    expect(tidySpokenPackages('chips and salsa, 2 cups of it')).toBe('chips and salsa, 2 cups of it');
  });

  it('logs every food in the reported meal without a question', async () => {
    const [meal] = await chat('I had cookie dough bites the candy, 2 boxes of it then a bag of popcorn');
    expect(meal!.should_ask_clarification).toBe(false);
    expect(rows(meal!)).toEqual([['Cookie Dough Bites (3.1 oz box)', 2, 'box', 780], ['Popcorn', 1, 'bag', 440]]);
    expect(meal!.meal.items.every(item => item.confidence_label === 'Estimated')).toBe(true);
    expect(meal!.meal.items[1]!.notes).toContain('regular microwave bag');
  });

  it.each([
    ['2 bags of popcorn', 2, 881], ['a small bag of popcorn', 1, 145], ['half a bag of popcorn', 0.5, 220], ['a 3 oz bag of popcorn', 1, 441],
    ['a bag of kettle corn', 1, 303], ['a bag of pretzels', 1, 108], ['a bag of trail mix', 1, 227], ['a box of raisins', 1, 129],
  ])('uses the usual size for %s', (text, quantity, calories) => {
    expect(packagePortion(text)).toMatchObject({ quantity, calories, confidence_label: 'Estimated', is_trusted: false });
  });

  it('leaves alone what has no usual size on file', () => {
    for (const text of ['a bag of apples', 'a bag of takis', 'a bag of ice', 'a bag of popcorn?', 'a bag of popcorn and a burger']) expect(packagePortion(text)).toBeNull();
    expect(packagedFoods('a bag of popcorn and a burger')).toBeNull();
  });

  it('never logs milk for Milk Duds, and keeps the food beside a package', async () => {
    const [candy] = await chat('a bag of popcorn and a box of milk duds and a coke');
    expect(candy!.meal.items.map(item => item.food_name)).toEqual(['Popcorn', 'Milk Duds (5 oz box)', 'Coca-Cola']);
    const [lunch] = await chat('a sandwich and a bag of popcorn');
    expect(lunch!.meal.items.map(item => item.food_name)).toEqual(['Sandwich', 'Popcorn']);
  });
});

describe('when the AI reads the meal', () => {
  const item = (name: string, quantity: number, unit: string) => ({ name, brand: null, quantity, unit, modifiers: [], action: 'add' as const });
  const classify = (items: ReturnType<typeof item>[]) => async () => ({
    intent: 'new_food_item' as const, action: 'add_food' as const, operations: [], assistant_reply: '', contains_food_to_log: true,
    contains_quantity_update: false, target_item: null, target_item_id: null, target_item_index: null, should_mutate_pending_meal: true,
    assistant_reply_goal: '', items, corrections: [], should_lookup_nutrition: true, should_save_meal: false,
    should_ask_clarification: false, clarification_question: null, confidence: 'medium' as const,
  });

  it('prices the bag at its usual size, and a food that needs a question does not hide the others', async () => {
    const looked: string[] = [];
    const meal = await runMealAssistant({ message: 'zorbin stew and a bag of popcorn', state: buildQaState() }, {
      classify: classify([item('zorbin stew', 1, 'bowl'), item('popcorn', 1, 'bag')]),
      generateAssistantReply: async () => null,
      resolveItemNutrition: async ({ item: asked }) => {
        looked.push(asked.name);
        return { needs_clarification: true, clarifying_question: 'Which stew was it?', confidence_score: 0.4, meal_type: 'LUNCH', items: [],
          totals: { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0 } } as never;
      },
    });
    expect(looked).toEqual(['zorbin stew']);
    expect(meal.meal.items.map(row => [row.food_name.toLowerCase(), row.calories, row.confidence_label])).toEqual([['zorbin stew', 0, 'Needs Review'], ['popcorn', 440, 'Estimated']]);
    expect(getItemSourceLine(meal.meal.items[1]!)).toBe('USDA, usual size');
  });
});

describe('answers to an amount question', () => {
  it('recognizes a usual amount, a size and a bare amount, and nothing else', () => {
    for (const text of ['just a normal size gang', 'regular', 'a standard bag', 'idk', "i don't know, normal i guess", 'not sure', 'average size bro', 'whatever', '1 serving']) expect(saysUsualAmount(text), text).toBe(true);
    for (const text of ['normal coke', 'regular fries', '2 eggs', 'no', 'a turkey sandwich', 'idk what that means', 'usual breakfast']) expect(saysUsualAmount(text), text).toBe(false);
    expect(saysSize('the large one')).toBe('large');
    expect(saysSize('large fries')).toBeNull();
    expect(amountOnly('about 10 pieces')).toBe('10 pieces');
    expect(amountOnly('10 pieces of gum')).toBeNull();
    expect(asksAmount('How much bread did you have?')).toBe(true);
    expect(asksAmount('Was it diet or regular?')).toBe(false);
  });

  it.each([
    [['some chips', 'just a normal size gang'], [['Chips', 1, 'bag', 149]]],
    [['some chips', 'large'], [['Chips', 1, 'bag', 452]]],
    [['bread', 'regular'], [['Bread', 1, 'serving', 75]]],
    [['a sandwich', 'normal size'], [['Sandwich', 1, 'serving', 330]]],
    [['brown rice and black beans dont know how much of either', 'just normal'], [['Brown rice', 1, 'serving', 181], ['Black beans', 1, 'serving', 118]]],
    [['an omelette and some hash browns', 'idk'], [['Omelette', 1, 'serving', 204], ['Hash browns', 1, 'serving', 174]]],
  ])('%j', async (messages, expected) => {
    const [question, answer] = await chat(...messages);
    expect(question!.should_ask_clarification).toBe(true);
    expect(rows(answer!)).toEqual(expected);
    expect(answer!.next_state.pendingClarification).toBeNull();
    expect(answer!.should_save_meal).toBe(false);
    expect(answer!.meal.items.every(item => item.confidence_label === 'Estimated')).toBe(true);
  });

  it('keeps the food when the answer is only an amount', async () => {
    const [, answer] = await chat('a bag of warheads', '10 pieces');
    expect(answer!.meal.items.map(item => [item.catalog_food_id, item.quantity])).toEqual([['warheads_extreme_sour', 10]]);
  });

  it('keeps a finished meal as it is when a normal size is added late', async () => {
    const [first, second] = await chat('2 bags of popcorn and a box of milk duds', 'just a normal size gang');
    expect(rows(second!)).toEqual(rows(first!));
  });

  it('says so, and keeps the question open, when there is no usual size to use', async () => {
    const [, answer] = await chat('a bag of warheads', 'idk');
    expect(answer!.meal.items).toEqual([]);
    expect(answer!.assistant_reply).toMatch(/^No problem\. I don't have a usual size for warheads/);
    expect(answer!.next_state.pendingClarification).toBeTruthy();
  });
});

describe('review findings', () => {
  it('does not give one food the package of another that shares a word', () => {
    const meal = 'a bag of potato chips and a baked potato';
    expect(packageNamedFor('baked potato', 1, meal)).toBeNull();
    expect(packageNamedFor('potato chips', 1, meal)?.food_name).toMatch(/chips/i);
    expect(packageNamedFor('popcorn chicken', 1, 'a bag of popcorn and popcorn chicken')).toBeNull();
  });

  it.each(['1 serving', 'just one serving'])('treats "%s" on a reviewed meal as a new amount', async answer => {
    const replies = await chat('2 bags of popcorn', answer);
    expect(replies.at(-1)!.meal.items.map(item => item.quantity)).toEqual([1]);
  });

  it('keeps foods named after "idk how much"', async () => {
    const replies = await chat('brown rice idk how much and black beans', 'normal size');
    expect(replies.at(-1)!.meal.items.map(item => item.food_name.toLowerCase())).toEqual([expect.stringContaining('rice'), expect.stringContaining('beans')]);
  });
});
