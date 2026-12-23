import { describe, expect, it } from 'vitest';
import { frameMealMessage } from '@/lib/ai/mealFraming';
import { trailingCountFirst } from '@/lib/ai/messyInput';
import { findMissingFoods } from '@/lib/ai/missingFoods';
import { removalTarget, resolveRemoval } from '@/lib/ai/removeFood';
import { describedRow, foodThenCalories, restatedAmount } from '@/lib/ai/restatedFood';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { splitFoods } from '@/lib/nutrition/trust/foodVocabulary';
import { buildQaState } from '@/tests/utils/assistantQaHarness';

const row = (food_name: string, quantity: number, unit: string) => ({ food_name, quantity, unit, calories: 100 }) as ParsedFoodItem;

describe('mistakes the real AI run found on 2026-12-23', () => {
  it('reads nugs as nuggets', () => {
    expect(frameMealMessage('10 chkn nugs')).toBe('10 chicken nuggets');
  });

  it.each([['chicken nuggets 10', '10 chicken nuggets'], ['fig newtons 2', '2 fig newtons']])('reads "%s" as "%s"', (said, meant) => {
    expect(trailingCountFirst(said)).toBe(meant);
  });

  it.each(['the eggs were 3', 'make it 3', 'five guys 2', '6 inch sub', 'mixed nuts'])('leaves "%s" alone', (said) => {
    expect(trailingCountFirst(said)).toBe(said);
  });

  it.each(['10 chkn nugs', 'chkn nugs 10'])('never makes nuts out of "%s"', async (message) => {
    const { meal } = await runMealAssistant({ message, state: buildQaState() });
    expect(meal.items).toHaveLength(1);
    expect(meal.items[0]!.food_name).toMatch(/nugget/i);
    expect(meal.items[0]!.calories).toBeGreaterThan(350);
    expect(meal.items[0]!.calories).toBeLessThan(650);
  });

  it('removes toast logged as toasted bread, and reads "skip" as remove', () => {
    const rows = [row('Egg', 2, 'large'), row('Toasted white bread', 1, 'slice'), row('Salsa', 2, 'tbsp')];
    expect(resolveRemoval('remove the toast', rows)).toEqual({ kind: 'remove', indexes: [1] });
    expect(resolveRemoval('skip the salsa', rows)).toEqual({ kind: 'remove', indexes: [2] });
    expect(removalTarget('skip the salsa and add guac')).toBeNull();
  });

  it('keeps one dish whole', () => {
    expect(splitFoods('hot and sour soup and rice', /\s+and\s+/i)).toEqual(['hot and sour soup', 'rice']);
    expect(splitFoods('bean and cheese burrito', /\s+and\s+/i)).toEqual(['bean and cheese burrito']);
    expect(splitFoods('rice and cheese', /\s+and\s+/i)).toEqual(['rice', 'cheese']);
  });

  it('makes no food out of chat or an amount', () => {
    expect(findMissingFoods('finally ate something, bowl of soup, chicken noodle', ['Chicken Noodle Soup'])).toEqual([]);
    expect(findMissingFoods('finished the mac and cheese, maybe 1/2 cup', ['Macaroni and cheese'])).toEqual([]);
  });

  it('looks a food up again when its row cannot be scaled to the new amount', () => {
    expect(restatedAmount('23 of them', [row('Almonds', 28, 'g')])).toEqual({ index: 0, food: '23 Almonds' });
    expect(restatedAmount('2 of those', [row('Almonds', 28, 'g')])).toBeNull();
    const meal = [row('Hummus', 1, 'serving'), row('Raw carrots', 1, 'cup')];
    expect(restatedAmount('1/4 cup hummus', meal)).toEqual({ index: 0, food: '1/4 cup hummus' });
    expect(restatedAmount('1/4 cup carrots', meal)).toBeNull();
    expect(restatedAmount('1/4 cup guacamole', meal)).toBeNull();
  });

  it('replaces the food a follow-up describes, and keeps it when the follow-up adds another', () => {
    const muffin = [row('Muffin', 1, 'piece')];
    const both = [...muffin, row('Starbucks Banana Nut Muffin', 1, 'piece')];
    expect(describedRow('banana nut from starbucks', muffin, both)).toBe(0);
    expect(describedRow('add a banana nut one from starbucks', muffin, both)).toBeNull();
    expect(describedRow('banana nut muffin from starbucks', muffin, both)).toBeNull();
  });

  it('puts the stated calories on the food from the message before', async () => {
    expect(foodThenCalories('it had 850 calories', 'burrito')).toBe('burrito, 850 calories');
    expect(foodThenCalories('it had 850 calories', 'how much protein do i need?')).toBeNull();
    const first = await runMealAssistant({ message: 'sandwich', state: buildQaState() });
    expect(first.meal.items).toHaveLength(0);
    const { meal } = await runMealAssistant({ message: 'it had 850 calories', state: first.next_state });
    expect(meal.items).toMatchObject([{ calories: 850, confidence_label: 'Estimated' }]);
  });

  it('logs the drink beside a dish once', async () => {
    const { meal } = await runMealAssistant({ message: 'a baked potato with a can of coke', state: buildQaState() });
    expect(meal.items.map((item) => item.food_name)).toEqual(['Baked potato', 'Coca-Cola']);
  });

  it('gives 23 almonds the calories of 23 almonds', async () => {
    const first = await runMealAssistant({ message: '28g almonds', state: buildQaState() });
    const { meal } = await runMealAssistant({ message: '23 of them', state: first.next_state });
    expect(meal.items).toHaveLength(1);
    expect(meal.items[0]!.calories).toBeGreaterThan(120);
    expect(meal.items[0]!.calories).toBeLessThan(210);
  });
});
