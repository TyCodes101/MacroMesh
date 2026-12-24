import { finalizeReview } from '@/lib/nutrition/trust/finalize';
import { NextResponse } from 'next/server';
import { withAiConsent } from '@/lib/ai/runtimeConfig';
import { z } from 'zod';

import { parsedFoodItemSchema } from '@/lib/ai/types';
import { getCustomFoods } from '@/lib/custom-foods';
import { revalidateFoodIntelligenceItems } from '@/lib/food-intelligence/engine';
import { apiFailure } from '@/lib/observability/log';
import { getReusableMealLibrary } from '@/lib/reusable-meals';
import { bodyErrorResponse, boundedJson, capFoodMatchText } from '@/lib/rate-limit/body';
import { limits } from '@/lib/rate-limit/config';
import { guardRoute } from '@/lib/rate-limit/route';

const requestSchema = z.object({
  origin: z.enum(['favorite', 'history', 'suggestion']),
  mealType: z.enum(['breakfast', 'lunch', 'dinner', 'snack']),
  items: z.array(parsedFoodItemSchema).min(1).max(20),
});

export async function POST(request: Request) {
  return withAiConsent(request, () => handlePost(request));
}

async function handlePost(request: Request) {
  try {
    const body = await boundedJson(request, limits.assistantBody);
    capFoodMatchText(body);
    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'That saved meal could not be prepared for review.' }, { status: 400 });
    }
    const limited = await guardRoute(request, 'ai', 2 * parsed.data.items.length);
    if (limited) return limited;
    const [customFoods, reusableMeals] = await Promise.all([
      getCustomFoods(),
      getReusableMealLibrary(),
    ]);
    return NextResponse.json(finalizeReview(await revalidateFoodIntelligenceItems({
      ...parsed.data,
      customFoods,
      favoriteMeals: reusableMeals.favoriteMeals,
      recentMeals: reusableMeals.recentMeals,
    })));
  } catch (error) {
    const invalid = bodyErrorResponse(error);
    if (invalid) return invalid;
    return apiFailure('/api/food-intelligence/revalidate');
  }
}
