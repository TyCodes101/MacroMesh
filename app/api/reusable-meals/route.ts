import { finalizeStoredFoods } from '@/lib/nutrition/trust/finalize';
import { NextResponse } from 'next/server';
import { guardRoute } from '@/lib/rate-limit/route';
import { boundedJson, bodyErrorResponse } from '@/lib/rate-limit/body';
import { limits } from '@/lib/rate-limit/config';
import { z } from 'zod';
import { mealTypes, savedMealItemsSchema } from '@/lib/ai/foodItemContract';

import { getPersistenceErrorMessage, isDatabaseWriteError, logWriteFailure, SavedFoodNotFoundError, sessionEndedResponse } from '@/lib/persistence';
import { buildReusableMealSummaryFromRecord, createFavoriteMealTemplate, getReusableMealLibrary } from '@/lib/reusable-meals';

const requestSchema = z.object({
  reusable_meal_id: z.string().nullable().optional(),
  meal_type: z.enum(mealTypes),
  confidence_score: z.number().min(0).max(1),
  raw_text: z.string().nullable().optional(),
  servings: z.number().int().min(1).max(100).optional(),
  items: savedMealItemsSchema,
});

export async function GET() {
  try {
    return NextResponse.json(finalizeStoredFoods(await getReusableMealLibrary()));
  } catch (error) {
    logWriteFailure('favorite.route.get', error);
    return NextResponse.json({ error: "We couldn't load your saved meals right now. Please try again." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const limited = await guardRoute(request, 'write');
  if (limited) return limited;
  try {
    const body = await boundedJson(request, limits.writeBody);
    const payload = requestSchema.parse(body);
    const favoriteMeal = buildReusableMealSummaryFromRecord(await createFavoriteMealTemplate(payload));

    return NextResponse.json(finalizeStoredFoods({ favoriteMeal }));
  } catch (error) {
    const bodyError = bodyErrorResponse(error);
    if (bodyError) return bodyError;
    if (error instanceof SavedFoodNotFoundError) return NextResponse.json({ error: error.message }, { status: 404 });
    const ended = sessionEndedResponse(error);
    if (ended) return ended;
    logWriteFailure('favorite.route', error);

    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: getPersistenceErrorMessage('favorite') }, { status: 400 });
    }

    if (isDatabaseWriteError(error)) {
      return NextResponse.json({ error: getPersistenceErrorMessage('favorite') }, { status: 500 });
    }

    return NextResponse.json({ error: getPersistenceErrorMessage('favorite') }, { status: 500 });
  }
}
