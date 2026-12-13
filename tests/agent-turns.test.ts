import { appendFileSync } from 'node:fs';
import { expect, it, vi, afterEach } from 'vitest';
import { createQaItem, runQaScenario } from './utils/assistantQaHarness';

afterEach(() => vi.unstubAllEnvs());

const cases = [
  { id: 'ambiguous', messages: ['actually, make that 2'], quantities: [1, 1], ask: true },
  { id: 'named', messages: ['actually, make that 2', 'eggs'], quantities: [2, 1] },
  { id: 'ordinal', messages: ['make that two', 'the second one'], quantities: [1, 2] },
  { id: 'missing', messages: ['make that two', 'waffles'], quantities: [1, 1], ask: true },
  { id: 'recent', prior: 'add toast', messages: ['make it three'], quantities: [1, 3] },
  { id: 'compound', prior: 'add eggs and toast', messages: ['double it'], quantities: [1, 1], ask: true },
  { id: 'retry', messages: ['make it two', 'toast', 'make it two'], quantities: [1, 2] },
  { id: 'repeat-focus', messages: ['make it two', 'eggs', 'actually three', 'make it four'], quantities: [4, 1] },
  { id: 'ordinal-fourth', messages: ['make it two', 'fourth one'], quantities: [1, 1], ask: true },
  { id: 'explicit-both', messages: ['make it two', 'eggs and toast'], quantities: [1, 1], ask: true },
];

it.each(cases.map(c => ({ ...c, count: c.messages.length })))('edit-$id [$count turns]', async ({ prior, messages, quantities, ask, id }) => {
  vi.stubEnv('OPENAI_API_KEY', '');
  const classify = vi.fn(async () => { throw new Error('Unexpected model call'); });
  const currentMealItems = [
    createQaItem({ food_name: 'Eggs', calories: 72, unit: 'egg' }),
    createQaItem({ food_name: 'Toast', calories: 90, unit: 'slice' }),
  ];
  const { turns, finalState } = await runQaScenario({
    name: id, initialState: { currentMealItems, previousUserMessage: prior, editingMealId: 'original' },
    messages, classify,
  });
  const last = turns.at(-1)!.response;
  if (process.env.MM_AGENT_METRICS) {
    const wrong = last.meal.items.some((food, i) => food.quantity !== quantities[i] && ['Matched', 'Verified'].includes(food.confidence_label ?? ''));
    appendFileSync(process.env.MM_AGENT_METRICS, JSON.stringify({
      id: 'edit-' + id, category: 'correction', outcome: wrong ? 'confidently_wrong' : 'evaluated',
      turns: turns.map(({ response }, i) => ({
        kind: (i === 0 && messages.length > 1) || (i === turns.length - 1 && ask) ? 'vague' : 'log',
        asked: response.should_ask_clarification, saved: response.next_state.saved,
      })),
    }) + '\n');
  }
  expect(classify).not.toHaveBeenCalled();
  expect(turns.every(t => !t.response.should_save_meal && !t.response.next_state.saved)).toBe(true);
  expect(finalState.editingMealId).toBe('original');
  expect(last.should_ask_clarification).toBe(Boolean(ask));
  expect(last.meal.items.map(i => i.quantity)).toEqual(quantities);
  expect(last.meal.totals.calories).toBe(72 * quantities[0] + 90 * quantities[1]);
});
