import { describe, expect, it, vi } from 'vitest';

import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { correctMealFoodTypos } from '@/lib/nutrition/trust/foodVocabulary';

import { buildQaContext, buildQaState } from './utils/assistantQaHarness';

vi.mock('@/lib/learned-foods', () => ({ getLearnedFoods: vi.fn(async () => []), rememberFoodChoice: vi.fn(async () => false) }));
vi.mock('@/lib/nutrition/trust/hotfixStore', () => ({ loadFoodHotfixes: vi.fn(async () => []) }));

const offline = { classify: vi.fn(async () => { throw new Error('offline'); }), generateAssistantReply: vi.fn(async () => null), saveMeal: async () => undefined };

// Live 2026-12-21: the smoothie answer logged "Smoothie with banana, protein powder, and milk" (325) plus
// whey again (452 total), and counted almond milk as dairy milk.
describe('a smoothie ingredients answer', () => {
  it('logs each ingredient once', async () => {
    vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
    const asked = await runMealAssistant({ message: 'had a smoothie', state: buildQaState(), context: buildQaContext() }, offline);
    expect(asked.should_ask_clarification || asked.next_state.pendingClarification).toBeTruthy();
    const answered = await runMealAssistant({ message: '1 banana, 1 cup spinach, 1 scoop whey, 1 cup almond milk', state: asked.next_state, context: buildQaContext() }, offline);
    const items = answered.next_state.currentMealItems;
    expect(items.map((item) => item.food_name.toLowerCase()).sort()).toEqual(['banana', 'spinach', 'unsweetened almond milk', 'whey protein powder']);
    const total = items.reduce((sum, item) => sum + item.calories, 0);
    expect(total).toBeGreaterThan(230);
    expect(total).toBeLessThan(340);
  });
});

describe('misspelled food words in a meal', () => {
  it.each([
    ['2 egs and toast w buter', '2 egs and toast w butter'],
    ['1 cup brocoli', '1 cup broccoli'],
    ['2 slices of chese pizza', '2 slices of cheese pizza'],
  ])('%s', (input, expected) => expect(correctMealFoodTypos(input)).toBe(expected));

  it.each(['i had a meal later with my friends', 'with ranch', 'with dinner', 'and steak and chips', 'with my mom'])('leaves "%s" alone', (input) => {
    expect(correctMealFoodTypos(input)).toBe(input);
  });
});

it.each(['28 grams of paste sesame butter seeds', '1 breadstick parmesan garlic'])('does not turn a real word into another food: %s', (input) => {
  expect(correctMealFoodTypos(input)).toBe(input);
});
