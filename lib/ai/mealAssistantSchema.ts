import { z } from 'zod';

import { assistantMemorySchema } from '@/lib/assistant-memory';
import { parsedFoodItemSchema } from '@/lib/ai/types';

export const mealAssistantIntentSchema = z.enum([
  'greeting',
  'new_food_item',
  'add_to_current_meal',
  'correction',
  'quantity_change',
  'remove_item',
  'clarification_answer',
  'clarification_meta_question',
  'save_meal',
  'meal_feedback',
  'complaint_repair',
  'nutrition_question',
  'start_new_meal',
  'repeat_meal',
  'nutrition_guidance',
  'macro_question',
  'recommendation_request',
  'meal_review',
  'edit_command',
  'delete_command',
  'comparison_question',
  'goal_question',
  'casual_message',
  'unknown',
]);

export const mealAssistantActionSchema = z.enum([
  'add_food',
  'update_item_quantity',
  'update_item_name',
  'remove_item',
  'answer_question',
  'recommend_food',
  'casual_reply',
  'complaint_repair',
  'save_meal',
  'unclear',
]);

export const mealAssistantItemActionSchema = z.enum(['add', 'update', 'remove', 'replace']);

export const mealAssistantItemSchema = z.object({
  name: z.string().min(1),
  brand: z.string().nullable(),
  quantity: z.number().positive(),
  unit: z.string().nullable(),
  modifiers: z.array(z.string()).default([]),
  action: mealAssistantItemActionSchema,
  // A USDA-style name for one more database search before an estimate is logged.
  databaseName: z.string().nullable().optional(),
  // The parser's own estimate for the portion the person described. Used to scale weight-based records and to
  // catch database records that are the wrong food or portion; never shown as source-backed nutrition.
  estimate: z.object({
    grams: z.number().nonnegative().nullable(),
    calories: z.number().nonnegative(),
    protein: z.number().nonnegative(),
    carbs: z.number().nonnegative(),
    fat: z.number().nonnegative(),
  }).nullable().optional(),
});

export const mealAssistantCorrectionSchema = z.object({
  target: z.string().min(1),
  change: z.string().min(1),
});

export const mealAssistantOperationSchema = z.object({
  action: mealAssistantActionSchema,
  target_item: z.string().nullable().optional(),
  target_item_id: z.string().nullable().optional(),
  target_item_index: z.number().int().nonnegative().nullable().optional(),
  items: z.array(mealAssistantItemSchema).default([]),
  should_lookup_nutrition: z.boolean().optional(),
  should_save_meal: z.boolean().optional(),
});

export const mealAssistantTranscriptMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  text: z.string().min(1),
});

export const mealAssistantModelOutputSchema = z.object({
  intent: mealAssistantIntentSchema,
  action: mealAssistantActionSchema.optional(),
  operations: z.array(mealAssistantOperationSchema).optional(),
  assistant_reply: z.string().min(1),
  contains_food_to_log: z.boolean().optional(),
  contains_quantity_update: z.boolean().optional(),
  target_item: z.string().nullable().optional(),
  target_item_id: z.string().nullable().optional(),
  target_item_index: z.number().int().nonnegative().nullable().optional(),
  should_mutate_pending_meal: z.boolean().optional(),
  assistant_reply_goal: z.string().nullable().optional(),
  items: z.array(mealAssistantItemSchema).default([]),
  corrections: z.array(mealAssistantCorrectionSchema).default([]),
  should_lookup_nutrition: z.boolean(),
  should_save_meal: z.boolean(),
  should_ask_clarification: z.boolean(),
  clarification_question: z.string().nullable(),
  confidence: z.enum(['high', 'medium', 'low']),
});

export const mealAssistantMealTypeSchema = z.enum(['breakfast', 'lunch', 'dinner', 'snack']);

export const nutritionTotalsSchema = z.object({
  calories: z.number().nonnegative(),
  protein: z.number().nonnegative(),
  carbs: z.number().nonnegative(),
  fat: z.number().nonnegative(),
  fiber: z.number().nonnegative(),
  sugar: z.number().nonnegative(),
  sodium: z.number().nonnegative(),
});

export const pendingMealStatusSchema = z.enum(['none', 'resolving', 'readyForReview', 'saving', 'saved', 'failed', 'discarded', 'stale']);

export const pendingClarificationDetailsSchema = z.object({
  itemId: z.string().nullable().optional(),
  itemIdentity: z.object({
    brand: z.string().nullable().optional(),
    canonicalName: z.string().nullable().optional(),
  }).optional(),
  knownFields: z.record(z.string(), z.string()).default({}),
  missingFields: z.array(z.string()).default([]),
  question: z.string().min(1),
  turnCount: z.number().int().nonnegative().default(0),
  lastQuestionFingerprint: z.string().nullable().default(null),
});

export const pendingMealSchema = z.object({
  id: z.string().min(1),
  version: z.number().int().nonnegative().default(1),
  status: pendingMealStatusSchema,
  mealType: mealAssistantMealTypeSchema,
  displayTitle: z.string().min(1),
  rawText: z.string().nullable().default(null),
  items: z.array(parsedFoodItemSchema).default([]),
  totals: nutritionTotalsSchema,
  confidenceScore: z.number().min(0).max(1).default(0.82),
  createdAt: z.string().nullable().default(null),
  updatedAt: z.string().nullable().default(null),
  expiresAt: z.string().nullable().optional(),
  savedMealId: z.string().nullable().optional(),
  idempotencyKey: z.string().nullable().optional(),
});

export const mealAssistantStateSchema = z.object({
  draftId: z.string().max(64).optional(),
  draftVersion: z.number().int().positive().optional(),
  supportsDrafts: z.boolean().optional(),
  draftItemsEdited: z.boolean().optional(),
  currentMealItems: z.array(parsedFoodItemSchema).default([]),
  pendingMeal: pendingMealSchema.nullable().default(null),
  pendingClarification: z.string().nullable().default(null),
  pendingClarificationDetails: pendingClarificationDetailsSchema.nullable().optional(),
  lastAssistantQuestion: z.string().nullable().default(null),
  userCorrections: z.array(z.string()).default([]),
  saved: z.boolean().default(false),
  mealType: mealAssistantMealTypeSchema.default('snack'),
  userName: z.string().nullable().default(null),
  currentMealText: z.string().nullable().default(null),
  confidenceScore: z.number().min(0).max(1).default(0.82),
  sourceReusableMealId: z.string().nullable().optional(),
  editingMealId: z.string().nullable().optional(),
  lastAssistantReply: z.string().nullable().optional(),
  activeTopic: z.enum(['meal', 'nutrition', 'recommendation', 'casual', 'clarification', 'review', 'off_topic']).nullable().optional(),
  activeMode: z.enum(['casual_conversation', 'logging_mode', 'meal_building', 'nutrition_coaching', 'macro_discussion', 'recommendation_mode', 'correction_mode', 'review_save']).nullable().optional(),
  activeQuestion: z.string().nullable().optional(),
  previousIntent: mealAssistantIntentSchema.nullable().optional(),
  previousUserMessage: z.string().nullable().optional(),
  countFocus: z.object({
    mealId: z.string(), version: z.number().int().positive(), index: z.number().int().nonnegative(), name: z.string(),
  }).optional(),
});

export const mealAssistantMemoryMealSchema = z.object({
  id: z.string(),
  title: z.string(),
  rawText: z.string().nullable().default(null),
  mealType: mealAssistantMealTypeSchema,
  totalCalories: z.number().nonnegative().default(0),
  confidenceScore: z.number().min(0).max(1).default(0.82),
  sourceReusableMealId: z.string().nullable().optional(),
  date: z.string().nullable().optional(),
  createdAt: z.string().nullable().optional(),
  lastUsedAt: z.string().nullable().optional(),
  items: z.array(parsedFoodItemSchema).default([]),
});

export const mealAssistantContextSchema = z.object({
  favoriteMeals: z.array(mealAssistantMemoryMealSchema).default([]),
  recentMeals: z.array(mealAssistantMemoryMealSchema).default([]),
  assistantMemory: assistantMemorySchema.optional(),
  nutritionPreferences: z.string().nullable().default(null),
  proteinGoal: z.number().nullable().optional(),
  dailyCalorieGoal: z.number().nullable().optional(),
  todayProtein: z.number().nullable().optional(),
  todayCarbs: z.number().nullable().optional(),
  todayFat: z.number().nullable().optional(),
  todayCalories: z.number().nullable().optional(),
  remainingProtein: z.number().nullable().optional(),
  remainingCarbs: z.number().nullable().optional(),
  remainingFat: z.number().nullable().optional(),
  remainingCalories: z.number().nullable().optional(),
  todayMealCount: z.number().nullable().optional(),
  /** The person's IANA time zone. The server sets it from the request, never from the body. */
  timeZone: z.string().nullable().optional(),
});

export const mealAssistantRequestSchema = z.object({
  message: z.string().min(1),
  state: mealAssistantStateSchema,
  context: mealAssistantContextSchema.optional(),
  conversationHistory: z.array(mealAssistantTranscriptMessageSchema).default([]).optional(),
});

export const mealAssistantResponseSchema = mealAssistantModelOutputSchema.extend({
  meal: z.object({
    items: z.array(parsedFoodItemSchema),
    totals: nutritionTotalsSchema,
    confidence_score: z.number().min(0).max(1),
  }),
  next_state: mealAssistantStateSchema,
});

export type MealAssistantIntent = z.infer<typeof mealAssistantIntentSchema>;
export type MealAssistantAction = z.infer<typeof mealAssistantActionSchema>;
export type MealAssistantItemAction = z.infer<typeof mealAssistantItemActionSchema>;
export type MealAssistantItem = z.infer<typeof mealAssistantItemSchema>;
export type MealAssistantCorrection = z.infer<typeof mealAssistantCorrectionSchema>;
export type MealAssistantOperation = z.infer<typeof mealAssistantOperationSchema>;
export type MealAssistantTranscriptMessage = z.infer<typeof mealAssistantTranscriptMessageSchema>;
export type MealAssistantModelOutput = z.infer<typeof mealAssistantModelOutputSchema>;
export type PendingMealStatus = z.infer<typeof pendingMealStatusSchema>;
export type PendingClarificationDetails = z.infer<typeof pendingClarificationDetailsSchema>;
export type PendingMeal = z.infer<typeof pendingMealSchema>;
type ParsedMealAssistantState = z.infer<typeof mealAssistantStateSchema>;
export type MealAssistantState = Omit<ParsedMealAssistantState, 'pendingMeal'> & {
  pendingMeal?: PendingMeal | null;
};
export type MealAssistantMemoryMeal = z.infer<typeof mealAssistantMemoryMealSchema>;
export type MealAssistantContext = z.infer<typeof mealAssistantContextSchema>;
type ParsedMealAssistantRequest = z.infer<typeof mealAssistantRequestSchema>;
type ParsedMealAssistantResponse = z.infer<typeof mealAssistantResponseSchema>;
export type MealAssistantRequest = Omit<ParsedMealAssistantRequest, 'state'> & {
  state: MealAssistantState;
};
export type MealAssistantResponse = Omit<ParsedMealAssistantResponse, 'next_state'> & {
  next_state: MealAssistantState;
};
