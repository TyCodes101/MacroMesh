import { afterEach, expect, it, vi } from 'vitest';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { buildQaState } from './utils/assistantQaHarness';
import type { MealAssistantState } from '@/lib/ai/mealAssistantSchema';

afterEach(() => vi.unstubAllEnvs());

/** Runs a conversation with no model and no USDA key: the path every user hits when AI is down. */
async function offline(...messages: string[]) {
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubEnv('USDA_FDC_API_KEY', '');
  let state: MealAssistantState = buildQaState();
  let reply = '';
  for (const message of messages) {
    const response = await runMealAssistant({ message, state }, { saveMeal: async () => undefined });
    state = response.next_state;
    reply = response.assistant_reply;
  }
  return { items: state.currentMealItems, reply };
}

it.each([
  ['a fried egg', /egg/i, 60, 100],
  ['kimchi fried rice', /kimchi fried rice/i, 150, 600],
  ['1/2 cup oats', /oats/i, 130, 170],
  ['half a bagel', /bagel/i, 120, 160],
  ['1 cup marinara', /marinara/i, 100, 180],
  ['200 ml orange juice', /orange juice/i, 80, 110],
  ['300ml milk', /milk/i, 120, 180],
  ['500ml coke', /coke/i, 180, 230],
  ['apple juice', /apple juice/i, 100, 130],
  ['a cup of tomato soup', /tomato soup/i, 70, 120],
  ['hummus', /hummus/i, 50, 100],
])('offline, one food keeps its identity and amount: %s', async (message, label, min, max) => {
  const { items } = await offline(message);
  expect(items).toHaveLength(1);
  expect(items[0]!.food_name).toMatch(label);
  expect(items[0]!.calories).toBeGreaterThanOrEqual(min);
  expect(items[0]!.calories).toBeLessThanOrEqual(max);
  expect(items[0]!.confidence_label).not.toBe('Verified');
});

it('egg rolls are not eggs, and apple juice is not an apple', async () => {
  expect((await offline('egg rolls')).items.map(item => item.food_name)).not.toContainEqual(expect.stringMatching(/^(?:fried |scrambled )?eggs?$/i));
  expect((await offline('apple juice')).items.map(item => item.food_name)).not.toContainEqual(expect.stringMatching(/^apples?$/i));
});

it('overnight oats are dry oats, not a cup of cooked oatmeal', async () => {
  const { items } = await offline('overnight oats');
  expect(items.map(item => item.food_name).join(' ')).not.toMatch(/oatmeal/i);
});

it.each([
  ['orange juice and a bagel', [/orange juice/i, /bagel/i]],
  ['grilled cheese & tomato soup', [/grilled cheese/i, /tomato soup/i]],
  ['rice cakes and hummus', [/rice cake/i, /hummus/i]],
  ['bagel with cream cheese', [/bagel/i, /cream cheese/i]],
])('offline, a pair is two rows, never one merged row or a dropped food: %s', async (message, labels) => {
  const { items, reply } = await offline(message);
  expect(items).toHaveLength(labels.length);
  labels.forEach((label, index) => expect(items[index]!.food_name).toMatch(label));
  // One message gets one reply, not "Added X" as if it were a second message.
  expect(reply).not.toMatch(/^Added\b/);
});

it('a lone extra food on a live meal is added, not a new meal', async () => {
  const { items } = await offline('eggs and toast', 'a banana');
  expect(items.map(item => item.food_name.toLowerCase())).toEqual([expect.stringMatching(/eggs$/), 'toast', 'banana']);
});

it.each(['a large', 'swap the toast for zorblax'])('an edit the fallback cannot apply keeps the meal and says so: %s', async (edit) => {
  const { items, reply } = await offline('eggs and toast', edit);
  expect(items.map(item => item.food_name.toLowerCase())).toEqual([expect.stringMatching(/eggs$/), 'toast']);
  expect(reply).toMatch(/couldn't make that change/i);
});

it('a swap for a food on file replaces only that food', async () => {
  const { items } = await offline('eggs and toast', 'swap the toast for a bagel');
  expect(items.map(item => item.food_name.toLowerCase())).toEqual([expect.stringMatching(/eggs$/), 'bagel']);
});

it('an add that finds nothing never replies "Updated."', async () => {
  const { items, reply } = await offline('grilled cheese', 'add zorblax');
  expect(items).toHaveLength(1);
  expect(reply).not.toMatch(/^Updated/);
});

it('an add of a known food on a live meal is added', async () => {
  const { items } = await offline('grilled cheese', 'add tomato soup');
  expect(items.map(item => item.food_name)).toEqual([expect.stringMatching(/grilled cheese/i), expect.stringMatching(/tomato soup/i)]);
});

it('dish names joined by "and" stay one food', async () => {
  const { items } = await offline('peanut butter and jelly sandwich');
  expect(items).toHaveLength(1);
});
