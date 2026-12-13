import { NextResponse } from 'next/server';
import { guardRoute } from '@/lib/rate-limit/route';
import { boundedJson, bodyErrorResponse } from '@/lib/rate-limit/body';
import { limits } from '@/lib/rate-limit/config';
import { z } from 'zod';
import { foodMatchTypes } from '@/lib/ai/types';

import { isValidLogDateInput } from '@/lib/date';

import { getDashboardData } from '@/lib/dashboard';
import { deleteSavedMeal, MealNotFoundError, NoCurrentUserError, updateSavedMeal } from '@/lib/meals';
import { normalizeNutritionVerificationLabel, nutritionVerificationLabels } from '@/lib/nutrition/verification';
import { getPersistenceErrorMessage, isDatabaseWriteError, logWriteFailure } from '@/lib/persistence';

const parsedItemSchema = z.object({
  food_name: z.string().min(1),
  quantity: z.number().positive(),
  unit: z.string().min(1),
  calories: z.number().nonnegative(),
  protein: z.number().nonnegative(),
  carbs: z.number().nonnegative(),
  fat: z.number().nonnegative(),
  fiber: z.number().nonnegative(),
  sugar: z.number().nonnegative(),
  sodium: z.number().nonnegative(),
  notes: z.string().nullable().optional(),
  is_trusted: z.boolean().optional(),
  source_type: z.enum(['OFFICIAL_RESTAURANT', 'GENERIC_REFERENCE', 'AI_ESTIMATE']).nullable().optional(),
  source_name: z.string().nullable().optional(),
  confidence_label: z.preprocess((value) => (value == null ? value : normalizeNutritionVerificationLabel(value)), z.enum(nutritionVerificationLabels).nullable()).optional(),
  match_type: z.enum(foodMatchTypes).nullable().optional(),
  matched_query: z.string().nullable().optional(),
  original_user_text: z.string().nullable().optional(),
  provider_used: z.string().nullable().optional(),
  used_ai_fallback: z.boolean().nullable().optional(),
  catalog_food_id: z.string().nullable().optional(),
});

const patchSchema = z.object({
  meal_type: z.enum(['breakfast', 'lunch', 'dinner', 'snack']),
  confidence_score: z.number().min(0).max(1),
  raw_text: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  date: z.string().refine(isValidLogDateInput).optional(),
  source_reusable_meal_id: z.string().nullable().optional(),
  items: z.array(parsedItemSchema).min(1).max(limits.mealItems),
});

export async function PATCH(request: Request, context: { params: Promise<{ mealId: string }> }) {
  const limited = await guardRoute(request, 'write');
  if (limited) return limited;
  const { mealId } = await context.params;

  try {
    const body = await boundedJson(request, limits.writeBody);
    const payload = patchSchema.parse(body);
    const meal = await updateSavedMeal(mealId, payload);
    const dashboard = await getDashboardData(payload.date ?? meal.date);

    return NextResponse.json({ meal, dashboard });
  } catch (error) {
    const bodyError = bodyErrorResponse(error);
    if (bodyError) return bodyError;
    logWriteFailure('meal.route.patch', error, { mealId });

    if (error instanceof NoCurrentUserError) {
      return NextResponse.json({ error: 'Your session ended. Reopen the app to keep logging.', code: 'SESSION_REQUIRED' }, { status: 401 });
    }

    if (error instanceof MealNotFoundError) {
      return NextResponse.json({ error: 'That meal is no longer in your history. Pull to refresh.', code: 'MEAL_NOT_FOUND' }, { status: 404 });
    }

    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: getPersistenceErrorMessage('meal') }, { status: 400 });
    }

    if (isDatabaseWriteError(error)) {
      return NextResponse.json({ error: getPersistenceErrorMessage('meal') }, { status: 500 });
    }

    return NextResponse.json({ error: getPersistenceErrorMessage('meal') }, { status: 500 });
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ mealId: string }> }) {
  const limited = await guardRoute(request, 'write');
  if (limited) return limited;
  const { mealId } = await context.params;

  try {
    const deleted = await deleteSavedMeal(mealId);
    const dashboard = await getDashboardData(deleted.date);

    return NextResponse.json({ deleted, dashboard });
  } catch (error) {
    logWriteFailure('meal.route.delete', error, { mealId });

    if (error instanceof NoCurrentUserError) {
      return NextResponse.json({ error: 'Your session ended. Reopen the app to keep logging.', code: 'SESSION_REQUIRED' }, { status: 401 });
    }

    if (error instanceof MealNotFoundError) {
      return NextResponse.json({ error: 'That meal is no longer in your history. Pull to refresh.', code: 'MEAL_NOT_FOUND' }, { status: 404 });
    }

    if (isDatabaseWriteError(error)) {
      return NextResponse.json({ error: 'We couldn’t delete that meal right now. Please try again.' }, { status: 500 });
    }

    return NextResponse.json({ error: 'We couldn’t delete that meal right now. Please try again.' }, { status: 500 });
  }
}
