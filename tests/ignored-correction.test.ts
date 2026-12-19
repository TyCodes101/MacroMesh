import { describe, expect, it } from 'vitest';
import { flagIgnoredCorrection } from '@/lib/ai/ignoredCorrection';
import type { MealAssistantResponse, MealAssistantState } from '@/lib/ai/mealAssistantSchema';
import { buildQaState } from './utils/assistantQaHarness';

const bagel = { food_name: 'Bagel', quantity: 1, unit: 'serving', calories: 277 } as MealAssistantState['currentMealItems'][number];
const state = (items: MealAssistantState['currentMealItems']) => ({ ...buildQaState(), currentMealItems: items, saved: false }) as MealAssistantState;
const reply = (items: MealAssistantState['currentMealItems'], text: string) =>
  ({ assistant_reply: text, should_ask_clarification: false, next_state: state(items), meal: { items } }) as unknown as MealAssistantResponse;

describe('a correction that changed nothing says so', () => {
  it.each(['no i meant an english muffin', 'it was a plain bagel', 'actually it was sourdough', 'oops, i meant the everything one'])('%s', (message) => {
    const out = flagIgnoredCorrection(reply([bagel], 'Updated that to 1 Bagel.'), message, state([bagel]));
    expect(out.assistant_reply).toMatch(/^I couldn't switch that.*nothing changed/);
  });
  it('leaves a correction that changed the card alone', () => {
    const changed = { ...bagel, food_name: 'English muffin', calories: 134 };
    const out = flagIgnoredCorrection(reply([changed], 'Updated.'), 'no i meant an english muffin', state([bagel]));
    expect(out.assistant_reply).toBe('Updated.');
  });
  it.each(['add a coffee', 'remove the bagel', 'looks good', 'it was good, save it?'])('ignores non-corrections: %s', (message) => {
    expect(flagIgnoredCorrection(reply([bagel], 'x'), message, state([bagel])).assistant_reply).toBe('x');
  });
});
