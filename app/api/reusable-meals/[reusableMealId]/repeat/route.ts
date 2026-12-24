import { finalizeReview, hasSavedDecision } from '@/lib/nutrition/trust/finalize';
import { NextResponse } from 'next/server';
import { withAiConsent } from '@/lib/ai/runtimeConfig';

import { getCustomFoods } from '@/lib/custom-foods';
import { revalidateFoodIntelligenceItems } from '@/lib/food-intelligence/engine';
import { isDatabaseWriteError, logWriteFailure, SavedFoodNotFoundError, sessionEndedResponse } from '@/lib/persistence';
import { repeatReusableMeal } from '@/lib/reusable-meals';
import { guardRoute } from '@/lib/rate-limit/route';

type RouteContext = { params: Promise<{ reusableMealId: string }> };

export async function POST(request: Request, context: RouteContext) {
  return withAiConsent(request, () => handlePost(request, context));
}

async function handlePost(request: Request, context: RouteContext) {
  const limited = await guardRoute(request, 'write');
  if (limited) return limited;
  const { reusableMealId } = await context.params;

  try {
    const reusableMeal = await repeatReusableMeal(reusableMealId);
    // Only DB-owned favorites carry an authoritative saved decision. Legacy
    // rows without a checked trace still need a fresh resolution.
    const items = reusableMeal.items ?? [];
    if (items.length && items.every(hasSavedDecision)) {
      return NextResponse.json({ saved: false, review: {
        origin: 'favorite', mealType: reusableMeal.mealType, items, confidenceScore: reusableMeal.confidenceScore,
        needsReview: items.some(item => !item.is_trusted || item.review_status === 'required'),
        unresolvedItems: items.filter(item => item.review_status === 'required').map(item => item.food_name),
      } });
    }
    const aiLimited = await guardRoute(request, 'ai', Math.max(1, 2 * (reusableMeal.items?.length ?? 0)));
    const review = await revalidateFoodIntelligenceItems({
      origin: 'favorite',
      mealType: reusableMeal.mealType,
      items: reusableMeal.items ?? [],
      customFoods: await getCustomFoods(),
      favoriteMeals: [reusableMeal],
      recentMeals: [],
    }, aiLimited ? { search: { ai: { resolveQuery: () => null, rankCandidates: () => null } } } : undefined);

    return NextResponse.json({ review: finalizeReview(review), saved: false });
  } catch (error) {
    if (error instanceof SavedFoodNotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    const ended = sessionEndedResponse(error);
    if (ended) return ended;
    logWriteFailure('favorite.route.repeat', error, { reusableMealId });

    if (isDatabaseWriteError(error)) {
      return NextResponse.json({ error: "We couldn't repeat that meal right now. Please try again." }, { status: 500 });
    }

    return NextResponse.json({ error: "We couldn't repeat that meal right now. Please try again." }, { status: 500 });
  }
}
