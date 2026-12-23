import { describe, expect, it } from 'vitest';
import { canonicalFollowUp } from '@/lib/ai/followUpPhrasing';
import { namedAmountEdit } from '@/lib/ai/namedAmountEdit';
import { resolveRemoval } from '@/lib/ai/removeFood';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { buildQaState } from '@/tests/utils/assistantQaHarness';

const rows = [
  { food_name: 'Cooked skinless chicken breast', quantity: 4, unit: 'oz' },
  { food_name: 'Cooked white rice', quantity: 1, unit: 'cup' },
  { food_name: 'Large egg', quantity: 2, unit: 'egg' },
  { food_name: 'Coca-Cola', quantity: 12, unit: 'fl oz' },
];
const [chicken, rice, egg, coke] = [0, 1, 2, 3];

describe('a new amount for one food on the card', () => {
  it.each([
    ['only ate half the chicken', chicken, 0.5],
    ['two thirds of the chicken', chicken, 2 / 3],
    ['only had half my rice', rice, 0.5],
    ['1/2 the rice', rice, 0.5],
    ['I left a quarter of the rice', rice, 0.75],
    ['cut the rice in half', rice, 0.5],
    ['i had half the rice and all the eggs', rice, 0.5],
    ['double the coke', coke, 2],
    ['actually had twice as much rice', rice, 2],
    ['actually 5 oz chicken breast', chicken, 1.25],
    ['it was 6 oz of chicken', chicken, 1.5],
    ['the chicken was 6 oz', chicken, 1.5],
    ['cut the chicken down to 3 oz', chicken, 0.75],
    ['the rice was only half a cup', rice, 0.5],
    ['more like 1.5 cups of rice', rice, 1.5],
    ['there were 3 eggs', egg, 1.5],
    ['just 1 egg', egg, 0.5],
  ])('%s', (message, index, factor) => {
    const edit = namedAmountEdit(message, rows);
    expect(edit?.index).toBe(index);
    expect((edit!.change as { factor: number }).factor).toBeCloseTo(factor, 5);
  });

  it('converts grams for a food logged in ounces', () => {
    const edit = namedAmountEdit('chicken was 200g', rows);
    expect((edit!.change as { factor: number }).factor).toBeCloseTo(200 / 113.398, 3);
  });

  it('counts drinks by the can', () => {
    expect(namedAmountEdit('actually 2 cokes', rows)).toEqual({ index: coke, change: { count: 2 } });
  });

  it.each([
    'it was brown rice', 'it was 2 cups of brown rice', 'add half an avocado', 'half an avocado', 'actually a banana',
    'also had 2 eggs', 'i had 3 eggs', 'rice was 300 calories', 'double chicken', 'actually 2 cups of strawberries',
    'the chicken was dry', 'rice was 3', 'how much is half the rice?', 'swap the rice for 2 eggs',
  ])('leaves "%s" to the assistant', (message) => {
    expect(namedAmountEdit(message, rows)).toBeNull();
  });

  it('does not guess between two rows', () => {
    expect(namedAmountEdit('half the eggs', [{ food_name: 'Fried eggs', quantity: 2 }, { food_name: 'Boiled eggs', quantity: 1 }])).toBeNull();
  });

  it('does not read "cut the rice in half" as removing the rice', () => {
    const state = { ...buildQaState(), currentMealItems: rows as never };
    expect(canonicalFollowUp('cut the rice in half', state)).toBe('cut the rice in half');
    expect(canonicalFollowUp('cut the rice', state)).toBe('remove rice');
  });
});

describe('a food the person says they never had', () => {
  it.each(["didn't have the eggs", 'i did not eat the eggs', 'i never ate the eggs', 'skipped the eggs'])('%s', (message) => {
    expect(resolveRemoval(message, rows)).toEqual({ kind: 'remove', indexes: [egg] });
  });
  it.each(['i didnt eat breakfast', "i didn't have time"])('leaves "%s" alone', (message) => {
    expect(resolveRemoval(message, rows)).toBeNull();
  });
});

describe('without the AI, a meal under review is never lost', () => {
  const start = async () => (await runMealAssistant({ message: '4 oz chicken breast, 1 cup of white rice, 2 eggs', state: buildQaState() })).next_state;
  it.each(['the chicken was dry', 'only 9 flarns'])('"%s" leaves the card as it was', async (message) => {
    const state = await start();
    const { meal } = await runMealAssistant({ message, state });
    expect(meal.items.map((item) => [item.food_name, item.quantity])).toEqual(state.currentMealItems.map((item) => [item.food_name, item.quantity]));
  });
  it('adds a food named on its own', async () => {
    const state = await start();
    const { meal } = await runMealAssistant({ message: 'scrambled eggs', state });
    expect(meal.items).toHaveLength(4);
  });
  it('does not double another food when the named one is not there', async () => {
    const state = await start();
    const { meal } = await runMealAssistant({ message: 'double the lasagna', state });
    expect(meal.items.map((item) => item.quantity)).toEqual([4, 1, 2]);
  });
  it('knows oats are the oatmeal', () => {
    expect(namedAmountEdit('half the oats', [{ food_name: 'Oatmeal', quantity: 1, unit: 'cup' }, ...rows])).toEqual({ index: 0, change: { factor: 0.5 } });
  });
  it('does not resize another food when a new one is named', async () => {
    const state = await start();
    const { meal } = await runMealAssistant({ message: 'actually a cookie', state });
    expect(meal.items.slice(0, 3).map((item) => item.quantity)).toEqual([4, 1, 2]);
  });
});

describe('without the AI, a list keeps every food and amount', () => {
  it.each([
    '4 oz chicken breast, half an avocado, 1 cup oatmeal',
    '4 oz chicken breast\nhalf an avocado\n1 cup oatmeal',
    '4 oz chicken breast; half an avocado; 1 cup oatmeal',
    'for lunch: 4 oz chicken breast + half an avocado + 1 cup oatmeal',
  ])('%s', async (message) => {
    const { meal } = await runMealAssistant({ message, state: buildQaState() });
    expect(meal.items.map((item) => [item.quantity, item.unit])).toEqual([[4, 'oz'], [0.5, 'avocado'], [1, 'cup']]);
    expect(meal.items.every((item) => item.calories > 0)).toBe(true);
  });
  it('does not turn "forgot a slice of cheddar" into rice cakes', async () => {
    const { next_state: state } = await runMealAssistant({ message: 'a banana', state: buildQaState() });
    const { meal } = await runMealAssistant({ message: 'forgot a slice of cheddar', state });
    expect(meal.items.map((item) => item.food_name)).toEqual(['Banana', 'Cheddar cheese']);
  });
});

it('answers "whats my protein" about the open meal', async () => {
  const { next_state: state } = await runMealAssistant({ message: '2 eggs', state: buildQaState() });
  const reply = await runMealAssistant({ message: 'whats my protein', state });
  expect(reply.assistant_reply).toMatch(/\d+g protein/);
  expect(reply.meal.items).toHaveLength(1);
});
