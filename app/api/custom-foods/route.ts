import { finalizeStoredFoods } from '@/lib/nutrition/trust/finalize';
import { NextResponse } from 'next/server';
import { guardRoute } from '@/lib/rate-limit/route';
import { boundedJson, bodyErrorResponse } from '@/lib/rate-limit/body';
import { limits } from '@/lib/rate-limit/config';
import { z } from 'zod';

import { createCustomFood, getCustomFoods } from '@/lib/custom-foods';
import { customFoodToSearchResult } from '@/lib/food-search';
import { isDatabaseWriteError, logWriteFailure, sessionEndedResponse } from '@/lib/persistence';

const customFoodSchema = z.object({
  name: z.string().trim().min(1).max(80),
  brand: z.string().trim().max(80).nullable().optional(),
  barcode: z.string().trim().max(32).nullable().optional(),
  servingQuantity: z.number().positive().max(10_000),
  servingUnit: z.string().trim().min(1).max(32),
  calories: z.number().nonnegative().max(10_000),
  protein: z.number().nonnegative().max(1_000),
  carbs: z.number().nonnegative().max(1_000),
  fat: z.number().nonnegative().max(1_000),
  fiber: z.number().nonnegative().max(1_000).nullable().optional(),
  sugar: z.number().nonnegative().max(1_000).nullable().optional(),
  sodium: z.number().nonnegative().max(100_000).nullable().optional(),
});

export async function GET() {
  try {
    const customFoods = await getCustomFoods();
    return NextResponse.json(finalizeStoredFoods({ customFoods: customFoods.map(customFoodToSearchResult) }));
  } catch (error) {
    logWriteFailure('custom-food.route.get', error);
    return NextResponse.json({ error: "We couldn't load your foods right now. Please try again." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const limited = await guardRoute(request, 'write');
  if (limited) return limited;
  try {
    const payload = customFoodSchema.parse(await boundedJson(request, limits.writeBody));
    const customFood = await createCustomFood(payload);
    return NextResponse.json(finalizeStoredFoods({ customFood: customFoodToSearchResult(customFood) }));
  } catch (error) {
    const bodyError = bodyErrorResponse(error);
    if (bodyError) return bodyError;
    const ended = sessionEndedResponse(error);
    if (ended) return ended;
    logWriteFailure('custom-food.route.post', error);

    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: 'Enter a valid custom food before saving.' }, { status: 400 });
    }

    if (isDatabaseWriteError(error)) {
      return NextResponse.json({ error: "We couldn't save that custom food right now. Please try again." }, { status: 500 });
    }

    return NextResponse.json({ error: "We couldn't save that custom food right now. Please try again." }, { status: 500 });
  }
}
