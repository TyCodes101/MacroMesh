import { beforeEach, describe, expect, it, vi } from 'vitest';
import { canonicalFollowUp } from '@/lib/ai/followUpPhrasing';
import { findMissingFoods } from '@/lib/ai/missingFoods';
import { shortMacros } from '@/lib/ai/foodLines';
import type { MealAssistantState } from '@/lib/ai/mealAssistantSchema';
import { usdaTableItemFor } from '@/lib/nutrition/providers/usdaTable';
import { runQaScenario } from './utils/assistantQaHarness';

beforeEach(() => { vi.stubEnv('OPENAI_API_KEY', ''); });

async function card(chat: string) {
  const { turns } = await runQaScenario({ name: chat, messages: chat.split(' | ') });
  const last = turns.at(-1)!.response;
  return { rows: last.meal.items.map((item) => `${item.quantity} ${item.unit} ${item.food_name}`.toLowerCase()), items: last.meal.items, reply: last.assistant_reply };
}

const on = (...names: string[]) => ({
  currentMealItems: names.map((food_name) => ({ food_name, quantity: 1, unit: 'serving' })), userCorrections: [], saved: false,
}) as unknown as MealAssistantState;

describe('follow-ups about one food on the card', () => {
  it.each([
    ['minus the banana', 'remove banana'],
    ['the coke wasnt mine', 'remove coca-cola'],
    ['forget the coke', 'remove coca-cola'],
    ['delete the last one', 'remove coca-cola'],
    ['remove the first one', 'remove banana'],
    ['no banana, apple', 'swap banana for apple'],
  ])('%s', (message, command) => {
    expect(canonicalFollowUp(message, on('Banana', 'Coca-Cola'))).toBe(command);
  });

  it('leaves a take-off alone when the food is not on the card', () => {
    expect(canonicalFollowUp('no mustard', on('Banana', 'Coca-Cola'))).toBe('no mustard');
    expect(canonicalFollowUp('delete the third one', on('Banana', 'Coca-Cola'))).toBe('delete the third one');
  });
});

describe('short follow-ups without the AI', () => {
  it.each<[string, RegExp[]]>([
    ['burger | fries', [/burger/, /fries/]],
    ['3 tacos | chicken ones', [/^3 .*chicken taco/]],
    ['beef burrito | chicken', [/^1 burrito chicken burrito$/]],
    ['mcdonalds medium fries | it was large', [/large fries/]],
    ['hot dog | with a bun | and mustard', [/hot dog$/, /bun/, /mustard/]],
    ['coffee with cream | no cream', [/^1 cup coffee$/]],
    ['toast and jam | swap jam for peanut butter', [/toast/, /peanut butter/]],
    ['8 oz steak and fries | no fries, side salad', [/^8 oz steak/, /side salad/]],
    ['2 eggs | actually had twice as much egg', [/^4 egg/]],
    ['handful of blueberries | it was a full cup', [/^1 cup blueberries/]],
    ['salad | with ranch', [/salad/, /ranch/]],
    ['chicken sandwich | turkey', [/turkey sandwich/]],
  ])('%s', async (chat, rows) => {
    const after = await card(chat);
    expect(after.rows).toHaveLength(rows.length);
    rows.forEach((row, index) => expect(after.rows[index]).toMatch(row));
  });

  it.each([
    ['4 oz chicken and 1 cup rice | more chicken', /how much chicken/i],
    ['a banana and peanut butter | 16 oz', /which food/i],
  ])('asks instead of guessing: %s', async (chat, question) => {
    const after = await card(chat);
    expect(after.reply).toMatch(question);
    expect(after.items).toHaveLength(2);
  });

  it('never makes a triple smaller than the single', async () => {
    const [single] = (await card('whopper')).items;
    const [after] = (await card('whopper | triple')).items;
    expect(after!.calories).toBeGreaterThanOrEqual(single!.calories);
  });

  it('keeps nothing from before "start over"', async () => {
    expect((await card("One bottle of GT's Trilogy kombucha | 2 bottles | start over | one banana")).rows).toHaveLength(1);
  });
});

describe('amounts that used to vanish', () => {
  it.each<[string, RegExp]>([
    ['2 cups milk and toast', /^2 cup milk/],
    ['12 oz milk and toast', /^12 fl oz milk/],
    ['rice 1 and 1/2 cups cooked', /^1\.5 cup cooked .*rice/],
    ['6 oz chicken weighed raw', /^6 oz raw chicken/],
  ])('%s', async (message, row) => {
    expect((await card(message)).rows[0]).toMatch(row);
  });

  it('reads short macros as grams', () => {
    expect(shortMacros('shake 150 cal, 30g pro, 4 carb, 2.5 fat')).toBe('shake 150 cal, 30g protein, 4g carbs, 2.5g fat');
    expect(shortMacros('2 protein bars')).toBe('2 protein bars');
  });
});

it('uses the raw meat record for raw meat', () => {
  // Was fried wings "from raw" (289 kcal per 100 g) and chicken skin (440).
  expect(usdaTableItemFor('raw chicken', '100 g', 'raw chicken')?.calories).toBe(119);
  expect(usdaTableItemFor('raw chicken thigh', '100 g', 'raw chicken thigh')?.calories).toBe(121);
  expect(usdaTableItemFor('uncooked pork chops', '100 g', 'uncooked pork chops')?.calories).toBe(201);
});

it('does not add a row for words that describe the food', () => {
  expect(findMissingFoods('chicken pot pie, one of the little frozen ones', ['Chicken Pot Pie'])).toEqual([]);
  expect(findMissingFoods('shepherds pie, a good helping', ["Shepherd's Pie"])).toEqual([]);
  expect(findMissingFoods('rice 1c, chix 4oz', ['Cooked white rice', 'Chicken breast'])).toEqual([]);
  expect(findMissingFoods('burger, fries, a coke', ['Burger', 'Fries'])).toEqual(['a coke']);
});
