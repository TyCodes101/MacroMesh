import { finalizeReview } from '@/lib/nutrition/trust/finalize';
import { NextResponse } from 'next/server';

import { getCustomFoods } from '@/lib/custom-foods';
import { revalidateFoodIntelligenceItems } from '@/lib/food-intelligence/engine';
import { isDatabaseWriteError, logWriteFailure } from '@/lib/persistence';
import { repeatReusableMeal } from '@/lib/reusable-meals';
import { guardRoute } from '@/lib/rate-limit/route';

export async function POST(request: Request, context: { params: Promise<{ reusableMealId: string }> }) {
  const limited = await guardRoute(request, 'write');
  if (limited) return limited;
  const { reusableMealId } = await context.params;

  try {
    const reusableMeal = await repeatReusableMeal(reusableMealId);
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
    logWriteFailure('favorite.route.repeat', error, { reusableMealId });

    if (isDatabaseWriteError(error)) {
      return NextResponse.json({ error: "We couldn't repeat that meal right now. Please try again." }, { status: 500 });
    }

    return NextResponse.json({ error: "We couldn't repeat that meal right now. Please try again." }, { status: 500 });
  }
}
