import { z } from 'zod';

import type { ParsedFoodItem } from '@/lib/ai/types';

export const MENU_SCAN_LIMITS = {
  /** Base64 JPEG from the app. iOS downsizes to ~1600px, which lands well under this. */
  maxImageBase64Chars: 3_000_000,
  maxBodyBytes: 3_200_000,
  maxDishes: 40,
  maxDishNameChars: 80,
  maxDescriptionChars: 160,
  /** A single menu dish above this is almost certainly a misread (or a family platter). */
  maxDishKcal: 3_000,
} as const;

export const menuScanRequestSchema = z.object({
  imageBase64: z.string().min(100).max(MENU_SCAN_LIMITS.maxImageBase64Chars),
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/heic', 'image/webp']).default('image/jpeg'),
  /** Optional hint the user typed, such as "Olive Garden". Never required. */
  restaurantHint: z.string().trim().max(60).optional(),
});

const confidenceSchema = z.enum(['low', 'medium', 'high']);
export type DishConfidence = z.infer<typeof confidenceSchema>;

// Keys are kcal/proteinG/carbsG/fatG on purpose: other model guards in this repo
// reject raw "calories"/"protein" keys, and keeping one vocabulary avoids surprises.
const modelNumber = z.preprocess((value) => (typeof value === 'string' && value.trim() ? Number(value) : value), z.number());

const modelDishSchema = z.object({
  name: z.string(),
  description: z.string().nullable().optional(),
  section: z.string().nullable().optional(),
  estimate: z
    .object({
      kcal: modelNumber,
      proteinG: modelNumber,
      carbsG: modelNumber,
      fatG: modelNumber,
      portion: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
  confidence: confidenceSchema.catch('low'),
});

export const modelMenuSchema = z.object({
  isMenu: z.boolean(),
  restaurant: z.string().nullable().optional(),
  dishes: z.array(z.unknown()).default([]),
});

export type ModelDish = z.infer<typeof modelDishSchema>;
export { modelDishSchema };

export type MacroBudget = { calories: number; protein: number; carbs: number; fat: number };

export type MenuDish = {
  id: string;
  name: string;
  description: string | null;
  section: string | null;
  /** Midpoint used for logging and ranking. Rounded so it never looks more exact than it is. */
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  /** Shown to the user as "about 600–800 cal" for estimates. Equal to calories for official data. */
  caloriesLow: number;
  caloriesHigh: number;
  source: 'official' | 'estimate';
  sourceLabel: string;
  confidence: DishConfidence;
  confidenceLabel: 'Verified' | 'Estimated';
  portion: string | null;
  /** Ready for the existing meal review flow. */
  reviewItem: ParsedFoodItem;
};

export type FitLabel = 'great' | 'good' | 'tight' | 'over' | 'unknown';

export type RankedDish = MenuDish & {
  rank: number;
  score: number;
  fit: FitLabel;
  fitLabel: string;
  reason: string;
};

export type MenuScanResponse = {
  restaurant: string | null;
  matchedChain: string | null;
  remaining: MacroBudget | null;
  dishes: RankedDish[];
  notice: string;
};
