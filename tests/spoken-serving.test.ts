import { describe, expect, it, vi } from 'vitest';

import dishData from '@/data/usda-dishes.json';
import labelData from '@/data/package-labels.json';
import type { MealAssistantItem, MealAssistantModelOutput } from '@/lib/ai/mealAssistantSchema';
import { createFoodPipelineTrace } from '@/lib/ai/foodPipelineTrace';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { spokenServing, type SpokenServingInput } from '@/lib/nutrition/spokenServing';
import { hasImpossibleMacros } from '@/lib/nutrition/trust/macroCheck';
import { usdaRowById } from '@/lib/nutrition/usdaTable';

import { buildQaContext, buildQaState } from './utils/assistantQaHarness';

vi.mock('@/lib/nutrition/trust/hotfixStore', () => ({ loadFoodHotfixes: vi.fn(async () => []) }));

const say = (name: string, quantity = 1, unit: string | null = null, rest: Partial<SpokenServingInput> = {}) => spokenServing({ name, quantity, unit, ...rest });

async function log(message: string, item: Partial<MealAssistantItem> & { name: string }, calories: number, grams: number) {
  const trace = createFoodPipelineTrace();
  const response = await runMealAssistant({ message, state: buildQaState(), context: buildQaContext() }, {
    trace,
    classify: vi.fn(async (): Promise<MealAssistantModelOutput> => {
      // The real classifier records that the model answered.
      trace.decisionPath = 'model';
      return {
        intent: 'new_food_item', action: 'add_food', assistant_reply: 'Got it.', corrections: [],
        items: [{ brand: null, quantity: 1, unit: null, modifiers: [], action: 'add', estimate: { grams, calories, protein: calories * 0.05, carbs: calories * 0.125, fat: calories / 30 }, ...item }],
        contains_food_to_log: true, should_lookup_nutrition: true, should_save_meal: false,
        should_ask_clarification: false, clarification_question: null, confidence: 'high',
      };
    }),
    resolveItemNutrition: vi.fn(async () => null),
    generateAssistantReply: vi.fn(async () => null),
  });
  return response.meal.items;
}

describe('the reviewed tables', () => {
  it('takes every dish weight from the USDA row it names', () => {
    for (const dish of dishData.dishes) {
      if (dish.fdc === undefined) continue;
      const row = usdaRowById(dish.fdc);
      expect(row?.n, String(dish.fdc)).toBe(dish.row);
      for (const portion of Object.values(dish.portions as unknown as Record<string, string | [number, string]>)) {
        const text = Array.isArray(portion) ? portion[1] : portion;
        expect(row!.m.map(([listed]) => listed), dish.row).toContain(text);
      }
    }
  });

  it('names a government source for every dish USDA does not list', () => {
    const foreign = dishData.dishes.filter(dish => dish.fdc === undefined);
    expect(foreign.length).toBeGreaterThan(0);
    for (const dish of foreign) {
      expect(dish.source, dish.row).toMatch(/CoFID|Norwegian Food Composition Table/);
      expect(dish.url, dish.row).toMatch(/^https:\/\//);
      const [calories, protein, fat, carbs] = dish.per100g as number[];
      expect(Math.abs(4 * protein! + 4 * carbs! + 9 * fat! - calories!) / calories!, dish.row).toBeLessThan(0.15);
    }
  });

  it('gives every label a source link, a size and nutrition that adds up', () => {
    const ids = labelData.labels.map(label => label.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const label of labelData.labels as { label: string; source: string; grams?: number; ml?: number; nutrition: number[] }[]) {
      const [calories, protein, carbs, fat, fiber, sugar, sodium] = label.nutrition as [number, number, number, number, number, number, number];
      expect(label.source, label.label).toMatch(/^https:\/\//);
      expect((label.grams ?? 0) > 0 || (label.ml ?? 0) > 0, label.label).toBe(true);
      // Calories from alcohol are not in the macros.
      if (!/seltzer/i.test(label.label)) expect(hasImpossibleMacros({ food_name: label.label, calories, protein, carbs, fat, fiber, sugar, sodium } as never), label.label).toBeFalsy();
    }
  });
});

describe('a package label sets the calories of the amount said', () => {
  it.each([
    ['siggis vanilla', 2, 'container', 220],
    ['mini oreos', 18, 'cookie', 280],
    ['eggo blueberry waffles', 3, 'waffle', 270],
    ['klondike bar', 2, 'bar', 500],
    ['banquet chicken pot pie', 1, 'pie', 370],
    ['cocoa pebbles', 2, 'cup', 280],
  ])('%s x%s', (name, quantity, unit, calories) => {
    expect(say(name, quantity, unit)?.calories).toBe(calories);
  });

  it('counts "cookies" and "cookie" the same', () => {
    expect(say('Chips Ahoy cookies', 6, 'cookies')?.calories).toBe(320);
    expect(say('Chips Ahoy', 6, 'cookie')?.calories).toBe(320);
  });

  it('leaves another product of the same brand alone', () => {
    for (const name of ['chips ahoy chunky reeses', 'pop tart protein', 'klondike reeses bar', 'red bull zero', 'eggo chocolate chip waffle', 'club soda', 'club sandwich', 'hot pocket philly steak', 'oreo cakester', 'premier protein powder', 'alani nu protein powder', 'ritz bits']) {
      expect(say(name), name).toBeNull();
    }
    expect(say('Skittles', 1, 'pack', { modifiers: ['size: fun size: Skittles'] })).toBeNull();
    expect(say('Chips Ahoy', 1, 'pack', { modifiers: ['size: king size: Chips Ahoy'] })).toBeNull();
  });
});

describe('a USDA dish row sets the calories of the amount said', () => {
  it("uses USDA's own portion", () => {
    const rangoon = say('cream cheese rangoon', 3, 'piece');
    const puff = usdaRowById(2708707)!;
    const weight = puff.m.find(([text]) => text === '1 puff')![1];
    expect(rangoon).toMatchObject({ grams: weight * 3, calories: Math.round(puff.p[0] * weight * 3 / 100), sourceId: '2708707' });
    expect(rangoon!.note).toMatch(/USDA portion: 1 puff/);
  });

  it('reads a size, and keeps the parser weight for one USDA does not list', () => {
    expect(say('cheese pizza', 1, 'pizza', { modifiers: ['size: large: pizza'] })!.grams).toBeGreaterThan(say('cheese pizza', 1, 'pizza', { modifiers: ['size: small: pizza'] })!.grams!);
    const sub = say('philly cheesesteak', 1, 'sandwich', { modelGrams: 250, modifiers: ['size: 10 inch: philly cheesesteak'] });
    expect(sub).toMatchObject({ grams: 250 });
    expect(sub!.note).toMatch(/About 250 g from your description/);
  });

  it('does not take a dish for a different one', () => {
    for (const name of ['french toast', 'chili dog casserole', 'buffalo chicken pizza', 'turkey hot dog', 'garlic bread pizza', 'root beer', 'ginger beer', 'veggie burger patty', 'spicy beef jello', 'chocolate cheesecake']) {
      expect(say(name, 1, 'serving', { modelGrams: 150 }), name).toBeNull();
    }
    expect(say('hot dog', 1, 'item', { modifiers: ['add: chili: hot dog'] })?.sourceId).toBe('2707078');
    expect(say('gyoza', 1, 'piece', { modifiers: ['preparation: battered: gyoza'] })).toBeNull();
  });

  it('does not read an unstated amount as one fry or one whole pizza', () => {
    expect(say('french fries', 1, 'item', { modelGrams: 117 })).toBeNull();
    expect(say('cheese pizza', 2, 'count', { modelGrams: 220 })?.grams).toBe(220);
    // A stated count stands even when the parser's weight is absurd.
    expect(say('bagel bites', 8, 'count', { modelGrams: 1280 })?.calories).toBe(380);
  });

  it('refuses an amount that is not a number of anything', () => {
    expect(say('naan', 0)).toBeNull();
    expect(say('naan', Number.NaN)).toBeNull();
  });
});

describe('logging a meal', () => {
  it('replaces the AI calorie guess, says where the number is from and stays Estimated', async () => {
    const [logged] = await log('3 eggo blueberry waffles', { name: 'Blueberry waffles', brand: 'Eggo', quantity: 3, unit: 'waffle' }, 330, 120);
    expect(logged).toMatchObject({ calories: 270, quantity: 3, unit: 'waffle', confidence_label: 'Estimated', is_trusted: false });
    expect(logged!.notes).toMatch(/Eggo Blueberry Waffles label: 2 waffles \(70 g\) is 180 calories/);
  });

  it("never answers a dish with one chain's row when no chain was named", async () => {
    for (const [message, name, unit] of [['cream cheese rangoon 6', 'Cream cheese rangoon', 'piece'], ['philly cheesesteak', 'Philly cheesesteak', 'sandwich']] as const) {
      const [logged] = await log(message, { name, unit, quantity: message.endsWith('6') ? 6 : 1 }, 400, 180);
      expect(logged!.food_name, message).not.toMatch(/panda|subway/i);
      expect(logged!.source_name, message).toBe('USDA FoodData Central');
      expect(logged!.confidence_label).toBe('Estimated');
    }
  });

  it('still uses the chain menu when the chain was named', async () => {
    const [logged] = await log('panda express cream cheese rangoon', { name: 'Cream cheese rangoon', brand: 'Panda Express', unit: 'order' }, 400, 180);
    expect(logged).toMatchObject({ calories: 190, source_type: 'OFFICIAL_RESTAURANT' });
  });
});
