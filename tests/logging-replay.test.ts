import { expect, it, vi, afterEach } from 'vitest';
import { createQaItem, runQaScenario } from './utils/assistantQaHarness';
import { mealDecision } from '@/lib/mealDecision';
import { getItemTrustPresentation } from '@/lib/trust';
import { mapMealForNative } from '@/lib/native-meals';

afterEach(() => vi.unstubAllEnvs());

const replay = async (...messages: string[]) => {
  vi.stubEnv('OPENAI_API_KEY', '');
  const currentMealItems = [
    createQaItem({ food_name: 'Eggs', calories: 72, unit: 'egg' }),
    createQaItem({ food_name: 'Toast', calories: 90, unit: 'slice' }),
  ];
  return runQaScenario({ name: 'count correction', initialState: { currentMealItems, editingMealId: 'original' }, messages });
};

it('asks before choosing between two foods, then edits only the named one', async () => {
  const { turns, finalState } = await replay('actually, make that 2.', 'eggs');
  expect(turns[0].assistantReply).toMatch(/which/i);
  expect(turns[0].response.meal.items.map(i => i.quantity)).toEqual([1, 1]);
  expect(finalState.currentMealItems.map(i => i.calories)).toEqual([144, 90]);
  expect(finalState.editingMealId).toBe('original');
  expect(finalState.pendingMeal?.items.map(i => i.quantity)).toEqual([2, 1]);
  expect(turns[1].response.meal.totals.calories).toBe(234);
});

it('keeps the meal intact for an absent target and accepts an ordinal', async () => {
  const { turns, finalState } = await replay('make that two', 'waffles', 'second one');
  expect(turns[1].response.meal.items.map(i => i.quantity)).toEqual([1, 1]);
  expect(finalState.currentMealItems.map(i => i.quantity)).toEqual([1, 2]);
});

it('keeps focus for an immediate second correction without adding a food', async () => {
  const { finalState } = await replay('make that two', 'eggs', 'actually 3');
  expect(finalState.currentMealItems.map(i => i.quantity)).toEqual([3, 1]);
});

it('discards food focus after the pending meal revision changes', async () => {
  const { finalState } = await replay('make it two', 'eggs');
  expect(finalState.countFocus?.index).toBe(0);
  const pending = finalState.pendingMeal!;
  const next = await runQaScenario({
    name: 'stale focus',
    initialState: { ...finalState, pendingMeal: { ...pending, version: pending.version + 1 } },
    messages: ['actually three'],
  });
  expect(next.turns[0].response.should_ask_clarification).toBe(true);
  expect(next.finalState.currentMealItems.map(item => item.quantity)).toEqual([2, 1]);
});

it('a bare "third" answers "Which food?" as the third item, not one third', async () => {
  vi.stubEnv('OPENAI_API_KEY', '');
  const currentMealItems = ['Eggs', 'Toast', 'Bacon'].map(food_name => createQaItem({ food_name, calories: 90, unit: 'piece' }));
  const { finalState } = await runQaScenario({ name: 'ordinal third', initialState: { currentMealItems }, messages: ['make that 2', 'third'] });
  expect(finalState.currentMealItems.map(i => i.quantity)).toEqual([1, 1, 2]);
});

it('asks which food "i only ate half" means when several are logged, then halves only that one', async () => {
  const { turns, finalState } = await replay('i only ate half', 'toast');
  expect(turns[0].assistantReply).toMatch(/which/i);
  expect(turns[0].response.meal.items.map(i => i.calories)).toEqual([72, 90]);
  expect(finalState.currentMealItems.map(i => i.calories)).toEqual([72, 45]);
});

it('does not halve only the last addition for a whole-meal "half"', async () => {
  const { finalState } = await replay('add a coke', 'i ate half the meal');
  expect(finalState.currentMealItems.find(i => /eggs/i.test(i.food_name))?.calories).toBe(72);
  expect(finalState.currentMealItems.find(i => /coke/i.test(i.food_name))?.quantity ?? 1).not.toBe(0.5);
});

function readBadge(notes: string) {
  return mapMealForNative({
    id: 'fixture', mealType: 'LUNCH', rawText: null, createdAt: new Date(), date: new Date(),
    confidenceScore: 1, totalCalories: 72, totalProtein: 6, totalCarbs: 0, totalFat: 5,
    items: [{ foodName: 'Egg', quantity: 1, unit: 'egg', calories: 72, protein: 6, carbs: 0, fat: 5,
      fiber: 0, sugar: 0, sodium: 0, nutritionSourceType: 'GENERIC_REFERENCE', nutritionSourceName: 'USDA', notes }],
  }).items[0];
}

it('uses only the latest review evidence in a previously edited item', () => {
  const flagged = 'Trace: confidence=Needs Review | reviewStatus=required';
  const resolved = 'Trace: confidence=Matched | provider=usda';
  expect(readBadge(flagged + '\n\n' + resolved)).toMatchObject({ is_trusted: true, confidence_label: 'Matched', review_status: null });
  expect(readBadge(resolved + '\n\n' + flagged)).toMatchObject({ is_trusted: false, confidence_label: 'Needs Review' });
});

it('does not double a repeated absolute correction or issue another save key', async () => {
  const egg = createQaItem({ food_name: 'Egg', quantity: 1, unit: 'egg', calories: 72 });
  const { turns, finalState } = await runQaScenario({
    name: 'repeat', initialState: { currentMealItems: [egg] },
    messages: ['actually, make that 2', 'actually, make that 2'],
  });
  expect(finalState.currentMealItems).toHaveLength(1);
  expect(finalState.currentMealItems[0].calories).toBe(144);
  expect(finalState.pendingMeal?.idempotencyKey).toBeTruthy();
  expect(finalState.pendingMeal?.idempotencyKey).toEqual(turns[0].response.next_state.pendingMeal?.idempotencyKey);
});

it('keeps required review above a verified label and excludes free text from history', () => {
  const item = {
    ...createQaItem({ food_name: 'Eggs', calories: 72 }),
    is_trusted: true, confidence_label: 'Verified' as const, review_status: 'required' as const,
    match_type: 'exact_barcode' as const, original_user_text: 'private text', notes: 'private notes',
  };
  expect(getItemTrustPresentation(item)).toMatchObject({ trusted: false, badgeLabel: 'Needs Review' });
  const record = mealDecision('save', [item]);
  expect(record.snapshot.items[0]).toMatchObject({ match: 'exact_barcode', review: 'required', calories: 72 });
  expect(JSON.stringify(record)).not.toContain('private');
});
