import { it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { findCatalogFoodMatch } from '@/lib/nutrition/catalog';

import { foodIdentityViolations } from '@/lib/nutrition/trust/identityGate';
import { snackChoices } from '@/lib/nutrition/snackIdentity';
import { dominosSlice } from '@/lib/nutrition/pizzaToppings';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { learnedFoodMatchKey } from '@/lib/nutrition/learnedFoods';
import { buildQaState, runQaScenario } from './utils/assistantQaHarness';

it('rejects unrelated local substitutions in the 150-product panel', () => {
  const rows = readFileSync('tests/fixtures/branded-snacks-coverage.jsonl', 'utf8').trim().split('\n');
  expect(rows).toHaveLength(150);
  for (const line of rows) {
    const { query, expected } = JSON.parse(line);
    expect.soft(findCatalogFoodMatch(query)?.food.id ?? null, query).toBe(expected);
  }
});

it.each([
  ['Warheads hard candy', 'Warheads soda'], ['Snickers', 'Snickers protein bar'],
  ["Reese's Cups", "Reese's Pieces"], ['Doritos Nacho Cheese', 'Doritos Cool Ranch'],
  ['Oreo', 'Oreo Double Stuf'],
])('keeps %s distinct from %s', (left, right) => {
  expect(snackChoices(left)).toEqual([left, right]);
  expect(foodIdentityViolations(left, right)).not.toHaveLength(0);
  expect(foodIdentityViolations(right, left)).not.toHaveLength(0);
});

it('keeps candy counts, package sizes and uncertainty', async () => {
  const log = async (text: string) => (await runQaScenario({name: text, messages: [text]})).turns[0].response;
  expect((await log('3 Warheads')).meal?.items[0]).toMatchObject({ quantity: 3, confidence_label: 'Estimated' });
  expect((await log('a fun size Snickers')).meal?.items[0].calories).toBe(80);
  expect((await log('a bag of Warheads')).assistant_reply).toContain('grams');
});

it('uses topped cheese portions and declines unavailable units', () => {
  const pizza = (s: string) => dominosSlice(s, Number);
  expect(pizza("3 slices of Domino's medium hand tossed pepperoni pizza")).toMatchObject({ calories: 630, confidence_label: 'Matched' });
  expect(pizza("3 slices of Domino's pizza with pepperoni, green peppers and sausage")).toMatchObject({ calories: 780, confidence_label: 'Estimated' });
  expect(pizza("3 slices of Domino's small crunchy thin pizza")).toBeNull();
  expect(pizza("3 slices of Domino's pizza with olives and another pizza")).toBeNull();
});

it('uses label counts and asks about unmeasured packages without model or provider calls', async () => {
  const classify = vi.fn(async () => { throw new Error('unexpected classification'); });
  const resolveItemNutrition = vi.fn(async () => null);
  const generateAssistantReply = vi.fn(async () => null);
  const log = (message: string) => runMealAssistant({ message, state: buildQaState() },
    { classify, resolveItemNutrition, generateAssistantReply });
  expect((await log('4 Oreo Double Stuf')).meal.items[0]).toMatchObject({ calories: 300, quantity: 4 });
  expect((await log('28 g Doritos Cool Ranch')).meal.items[0].calories).toBe(150);
  expect((await log('a bag of Doritos Cool Ranch')).assistant_reply).toContain('grams');
  expect((await log('2 packs of Oreo Double Stuf')).assistant_reply).toContain('grams');
  expect((await log('Snickers king size')).assistant_reply).toContain('grams');
  for (const query of ['a Twix King Size', 'Kit Kat Duos', 'Warheads Sour Soda', 'Snickers Protein Bar']) {
    const result = await log(query);
    expect(result.assistant_reply).toMatch(/grams|flavor/);
    expect(result.next_state.currentMealItems).toEqual([]);
    expect(result.should_save_meal).toBe(false);
  }
  expect((await log('1 Hostess Twinkies')).meal.items[0].calories).toBe(140);
  expect((await log('3 donuts of Hostess Donettes Powdered')).meal.items[0].calories).toBe(240);
  expect((await log('2 cookies of Oreo Thins')).meal.items[0].calories).toBe(70);
  expect(findCatalogFoodMatch('one birthday cake')).toBeNull();
  expect((await log('one birthday cake')).assistant_reply).toContain('protein bar?');
  expect((await log('ONE Birthday Cake')).meal.items[0].calories).toBe(220);
  expect((await log('1 bar of Quest Birthday Cake')).meal.items[0].calories).toBe(180);
  expect(classify).not.toHaveBeenCalled();
  expect(resolveItemNutrition).not.toHaveBeenCalled();
  expect(generateAssistantReply).not.toHaveBeenCalled();
});

it('uses a personal serving only from the supplied learned foods and keeps review open', async () => {
  const classify = vi.fn(async () => { throw new Error('unexpected classification'); });
  const learnedFoods = [{ matchKey: learnedFoodMatchKey('smoothie'), foodName: 'Mango smoothie', quantity: 12, unit: 'oz',
    calories: 200, protein: 10, carbs: 31, fat: 4, fiber: 3, sugar: 18, sodium: 90 }];
  const result = await runMealAssistant({ message: 'two of my usual smoothies', state: buildQaState() }, { learnedFoods, classify });
  expect(result.meal.items[0]).toMatchObject({ quantity: 24, unit: 'oz', calories: 400, food_name: 'Mango smoothie' });
  expect(result.should_save_meal).toBe(false);
  expect(classify).not.toHaveBeenCalled();
});
