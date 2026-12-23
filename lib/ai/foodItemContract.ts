import { z } from 'zod';

import { parsedFoodItemSchema } from '@/lib/ai/types';
import { normalizeNutritionVerificationLabel, nutritionVerificationLabels } from '@/lib/nutrition/verification';
import { limits } from '@/lib/rate-limit/config';

export const mealTypes = ['breakfast', 'lunch', 'dinner', 'snack'] as const;

const grams = z.number().nonnegative().max(100_000);

/**
 * A reviewed food item as the save, edit and favorite routes accept it. It is the parse contract
 * with only these deliberate differences, so every field the parser or the apps produce survives a
 * save or an edit:
 * - quantity must be above 0 (a saved food has an amount) and, like the nutrients, small enough that
 *   one broken number can't wreck a day's totals (100 kg in grams, a whole sheet cake in calories);
 * - fiber, sugar and sodium must be present (the parser defaults them to 0, the apps always send them);
 * - the trust label is normalized, so older app builds that send "verified" or "needs_review" still save;
 * - `alternates` is dropped (it's a review-time hint, never stored).
 */
export const savedFoodItemSchema = parsedFoodItemSchema.omit({ alternates: true }).extend({
  food_name: parsedFoodItemSchema.shape.food_name.refine((name) => name.trim().length > 0),
  quantity: z.number().positive().max(100_000),
  calories: z.number().nonnegative().max(100_000),
  protein: grams,
  carbs: grams,
  fat: grams,
  fiber: grams,
  sugar: grams,
  sodium: z.number().nonnegative().max(1_000_000),
  confidence_label: z
    .preprocess((value) => (value == null ? value : normalizeNutritionVerificationLabel(value)), z.enum(nutritionVerificationLabels).nullable())
    .optional(),
});

export const savedMealItemsSchema = z.array(savedFoodItemSchema).min(1).max(limits.mealItems);

export type SavedFoodItem = z.infer<typeof savedFoodItemSchema>;
