import { afterEach, expect, it, vi } from 'vitest';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { buildQaState } from './utils/assistantQaHarness';

afterEach(() => vi.unstubAllEnvs());

async function offline(message: string) {
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubEnv('USDA_FDC_API_KEY', '');
  return (await runMealAssistant({ message, state: buildQaState() })).next_state.currentMealItems;
}

// With no model and no USDA, the fallback must name the add-in the person said, never a different one.
it.each([
  ['coffee with oat milk', /oat milk/i, 20, 60],
  ['coffee with almond milk', /almond milk/i, 5, 30],
  ['coffee with skim milk', /skim milk/i, 15, 40],
  ['coffee with half and half', /half and half/i, 30, 60],
  ['coffee with cream', /cream/i, 40, 80],
  ['black coffee', /^(?:black )?coffee$/i, 0, 10],
])('%s', async (message, label, min, max) => {
  const items = await offline(message);
  expect(items).toHaveLength(1);
  expect(items[0]!.food_name).toMatch(label);
  if (!/cream|half/.test(message)) expect(items[0]!.food_name).not.toMatch(/cream/i);
  expect(items[0]!.calories).toBeGreaterThanOrEqual(min);
  expect(items[0]!.calories).toBeLessThanOrEqual(max);
  expect(items[0]!.confidence_label).not.toBe('Verified');
});

it.each([
  ['soy milk', /^soy milk$/i, 80, 130],
  ['a glass of almond milk', /^almond milk$/i, 30, 60],
  ['oat milk', /^oat milk$/i, 90, 150],
])('a plant milk is that milk, not cow milk or a placeholder: %s', async (message, label, min, max) => {
  const items = await offline(message);
  expect(items).toHaveLength(1);
  expect(items[0]!.food_name).toMatch(label);
  expect(items[0]!.calories).toBeGreaterThanOrEqual(min);
  expect(items[0]!.calories).toBeLessThanOrEqual(max);
});

it('keeps the soy milk next to oatmeal', async () => {
  const names = (await offline('oatmeal with soy milk')).map(item => item.food_name.toLowerCase());
  expect(names.some(name => name.includes('oatmeal'))).toBe(true);
  expect(names).toContain('soy milk');
});

// "toast with butter" logged Buttered toast (butter included) beside a Butter row; "english muffin" logged a 330 kcal bakery muffin.
it.each([
  ['toast with butter', [['toast', 90, 110], ['butter', 90, 110]]],
  ['2 eggs and a piece of white toast with butter', [['egg', 130, 160], ['toast', 90, 110], ['butter', 90, 110]]],
  ['english muffin with peanut butter', [['english muffin', 120, 150], ['peanut butter', 85, 105]]],
] as const)('spread on bread is counted once: %s', async (message, expected) => {
  const items = await offline(message);
  expect(items.map(item => item.food_name)).toHaveLength(expected.length);
  for (const [word, min, max] of expected) {
    const row = items.find(item => item.food_name.toLowerCase().includes(word));
    expect(row, `${word} in ${items.map(item => item.food_name).join(', ')}`).toBeDefined();
    expect(row!.calories).toBeGreaterThanOrEqual(min);
    expect(row!.calories).toBeLessThanOrEqual(max);
  }
});
