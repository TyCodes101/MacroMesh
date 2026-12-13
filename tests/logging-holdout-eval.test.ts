import { appendFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import type { MealAssistantState } from '@/lib/ai/mealAssistantSchema';
import { gradeMeal } from './fixtures/simulated-users.mjs';

// These former holdouts exposed real failures. Keep their original grading ranges
// as regression coverage and exclude them from future unseen accuracy claims.
const regressionCases = [
  { text: 'half an avocado', items: [['avocado', 100, 140]] },
  { text: 'one cup chicken noodle soup and a side salad', items: [['soup', 100, 300], ['salad', 30, 200]] },
  { text: 'tofu stir fry with mixed vegetables', items: [['tofu', 80, 250], ['vegetables', 30, 180]] },
  { text: 'a bowl of oatmeal with sliced strawberries', items: [['oatmeal|oats', 120, 250], ['strawberr', 20, 100]] },
  { text: 'two slices of turkey on rye with mustard', items: [['turkey', 40, 170], ['rye|bread', 130, 260], ['mustard', 0, 40]] },
  { text: '3/4 cup cooked quinoa and a boiled egg', items: [['quinoa', 140, 230], ['egg', 60, 95]] },
  { text: 'small handful of blueberries and 12 almonds', items: [['blueberr', 20, 80], ['almond', 60, 120]] },
  { text: 'a latte with oat milk and one banana', items: [['latte|coffee', 70, 250], ['banana', 80, 135]] },
  { text: 'one and a half cups of cooked rice with broccoli', items: [['rice', 280, 340], ['broccoli', 20, 80]] },
  { text: 'a protein shake, brand unknown', items: [['protein shake|shake', 100, 350]], clarify: true },
] as const;

describe('offline meal logging regression sample', () => {
  it.each(regressionCases.map((meal, index) => ({ meal, id: index + 1 })))('meal-$id [1 turn]', async ({ meal, id }) => {
    const state: MealAssistantState = {
      currentMealItems: [], pendingClarification: null, lastAssistantQuestion: null,
      userCorrections: [], saved: false, mealType: 'lunch', userName: null,
      currentMealText: null, confidenceScore: 0.82, sourceReusableMealId: null,
      editingMealId: null,
    };
    const response = await runMealAssistant({ message: meal.text, state });
    const result = gradeMeal(meal, response);
    if (process.env.MM_AGENT_METRICS) {
      appendFileSync(process.env.MM_AGENT_METRICS, JSON.stringify({
        id: 'meal-' + id, category: 'holdout',
        outcome: result.issues.some((issue: { code: string }) => issue.code.endsWith('_CONFIDENT')) ? 'confidently_wrong' : result.outcome,
        turns: [{ kind: 'clarify' in meal ? 'vague' : 'log', asked: response.should_ask_clarification, saved: response.next_state.saved }],
      }) + '\n');
    }
    expect.soft(response.should_save_meal, meal.text).toBe(false);
    expect.soft(result.issues, meal.text).toEqual([]);
  });
});
