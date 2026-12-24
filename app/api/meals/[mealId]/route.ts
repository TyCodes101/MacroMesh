import { finalizeStoredFoods } from '@/lib/nutrition/trust/finalize';
import { NextResponse } from 'next/server';
import { guardRoute } from '@/lib/rate-limit/route';
import { boundedJson, bodyErrorResponse } from '@/lib/rate-limit/body';
import { limits } from '@/lib/rate-limit/config';
import { z } from 'zod';
import { mealTypes, savedMealItemsSchema } from '@/lib/ai/foodItemContract';

import { isValidLogDateInput } from '@/lib/date';

import { getDashboardData } from '@/lib/dashboard';
import { mapMealForNative } from '@/lib/native-meals';
import { deleteSavedMeal, MealNotFoundError, NoCurrentUserError, updateSavedMeal } from '@/lib/meals';
import { getPersistenceErrorMessage, isDatabaseWriteError, logWriteFailure } from '@/lib/persistence';

const patchSchema = z.object({
  meal_type: z.enum(mealTypes),
  confidence_score: z.number().min(0).max(1),
  raw_text: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  date: z.string().refine(isValidLogDateInput).optional(),
  source_reusable_meal_id: z.string().nullable().optional(),
  items: savedMealItemsSchema,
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

    // The iPhone app shows this meal and edits it again, so it needs the same shape as GET. A raw row reads as "Food item".
    return NextResponse.json(finalizeStoredFoods({ meal: mapMealForNative(meal), dashboard }));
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

    return NextResponse.json(finalizeStoredFoods({ deleted, dashboard }));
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
