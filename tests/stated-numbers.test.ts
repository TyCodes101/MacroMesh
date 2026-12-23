import { expect, it } from 'vitest';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { foodWithItsNumbers } from '@/lib/ai/userCalories';
import { buildQaState } from '@/tests/utils/assistantQaHarness';

it.each([
  ['protein bar 210 calories', 'protein bar', 210],
  ['a protein bar, 210 calories', 'a protein bar', 210],
  ['I had a protein bar that was 210 calories and 20g protein', 'a protein bar', 210],
  ['210 calorie protein bar', 'protein bar', 210],
  ['a 450 calorie sandwich', 'a sandwich', 450],
  ['2 eggs (140 cal)', '2 eggs', 140],
])('reads the food and its calories from "%s"', (message, food, calories) => {
  expect(foodWithItsNumbers(message)).toMatchObject({ food, calories });
});

it.each([
  '100 calorie pack of almonds', '2 eggs and toast 300 calories', 'how many calories in 2 eggs? 140 calories', '300 calories', 'i have 400 calories left',
  '200 cal bagel, 90 cal cream cheese', '4 cookies 60 calories each', 'coke zero 0 calories',
])('leaves "%s" to the assistant', (message) => {
  expect(foodWithItsNumbers(message)).toBeNull();
});

it.each([
  ['protein bar, 210 calories, 24g protein', 210, 24],
  ['homemade cookie 150 calories', 150, null],
  ['chicken bowl 650 cal 45g protein', 650, 45],
])('uses the numbers in "%s"', async (message, calories, protein) => {
  const { meal, next_state } = await runMealAssistant({ message, state: buildQaState() });
  expect(meal.items).toHaveLength(1);
  expect(meal.items[0]).toMatchObject({ calories, confidence_label: 'Estimated', ...(protein ? { protein } : {}) });
  expect(meal.items[0]!.food_name).not.toMatch(/\d/);
  expect(next_state.currentMealItems[0]!.calories).toBe(calories);
});
