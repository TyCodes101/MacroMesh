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
