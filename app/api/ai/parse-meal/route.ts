import { householdPortions } from '@/lib/nutrition/householdPortions';
import { exactWeight } from '@/lib/nutrition/exactWeight';
import { makeCatalogMealResponse } from '@/lib/nutrition/catalog';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { buildBarcodeMissResponse, parseMealText } from '@/lib/ai/openai';
import { parsedFoodItemSchema } from '@/lib/ai/types';
import { finalizeMealResponse } from '@/lib/nutrition/trust/finalize';
import { applyHotfixesToMeal } from '@/lib/nutrition/trust/hotfixes';
import { loadFoodHotfixes } from '@/lib/nutrition/trust/hotfixStore';
import { getCustomFoodsByBarcode } from '@/lib/custom-foods';
import { foodIntelligenceResultToMealResponse, lookupBarcodeFoodIntelligence } from '@/lib/food-intelligence/engine';
import { getCurrentUserWithProfile } from '@/lib/current-user';
import { bodyErrorResponse, boundedJson, capFoodMatchText } from '@/lib/rate-limit/body';
import { aiLogIdentity, guardRoute } from '@/lib/rate-limit/route';
import { limits } from '@/lib/rate-limit/config';
import { apiFailure } from '@/lib/observability/log';

const requestSchema = z.object({
  text: z.string().min(3),
  mealType: z.enum(['breakfast', 'lunch', 'dinner', 'snack']).optional(),
  barcode: z.string().min(8).max(14).optional(),
  nutritionLabel: z
    .object({
      name: z.string().nullable().optional(),
      servingQuantity: z.number().nonnegative().nullable().optional(),
      servingUnit: z.string().nullable().optional(),
      calories: z.number().nonnegative(),
      protein: z.number().nonnegative().nullable().optional(),
      carbs: z.number().nonnegative().nullable().optional(),
      fat: z.number().nonnegative().nullable().optional(),
      fiber: z.number().nonnegative().nullable().optional(),
      sugar: z.number().nonnegative().nullable().optional(),
      sodium: z.number().nonnegative().nullable().optional(),
    })
    .optional(),
  conversation: z
    .object({
      mode: z.enum(['new', 'clarification', 'correction']).optional(),
      previousMealText: z.string().nullable().optional(),
      correctionText: z.string().nullable().optional(),
      currentItems: z.array(parsedFoodItemSchema).optional(),
    })
    .optional(),
});

export async function POST(request: Request) {
  const consentDenied = request.headers.get('x-macromesh-ai-consent') !== 'granted';
  try {
    const body = await boundedJson(request, limits.assistantBody);
    capFoodMatchText(body);
    const { text, mealType, barcode, nutritionLabel, conversation } = requestSchema.parse(body);
    // A barcode or label still works without AI consent, but only from structured sources: an unknown
    // package must not fall through to an AI guess for someone who said no.
    if (consentDenied && !barcode && !nutritionLabel) {
      return NextResponse.json({
        code: 'AI_CONSENT_REQUIRED',
        message: 'Turn on AI meal logging in Profile, or log with food search or Quick Add.',
      });
    }
    const limited = await guardRoute(request, 'ai', 5);
    if (limited && !barcode && !nutritionLabel) return limited;
    if (barcode && !nutritionLabel) {
      // The same lookup the iPhone's scanner uses, including foods the person saved for this barcode.
      const { result } = await lookupBarcodeFoodIntelligence(barcode, { customFoods: await getCustomFoodsByBarcode(barcode), mealType });
      if (!result) return NextResponse.json(buildBarcodeMissResponse(barcode, mealType));
      // The digits identify the product. They are not a food name to compare it with.
      return NextResponse.json(applyHotfixesToMeal(
        finalizeMealResponse(foodIntelligenceResultToMealResponse(result, mealType ?? 'snack')), await loadFoodHotfixes(), barcode));
    }
    const user = await getCurrentUserWithProfile();
    const fresh = !barcode && !nutritionLabel && !conversation?.currentItems?.length
      && (!conversation?.mode || conversation.mode === 'new');
    const weighed = fresh && exactWeight(text);
    const direct = fresh && (weighed ? [weighed] : householdPortions(text));
    const parsed = direct ? makeCatalogMealResponse(mealType ?? 'snack', direct, 0.95) : await parseMealText(Array.from(text).slice(0, 1000).join(''), mealType, {
      barcode,
      nutritionLabel,
      userPreferences: user?.profile?.aiPreferenceNotes ?? null,
      userHash: aiLogIdentity(user?.id),
      allowAI: !limited && !consentDenied,
      conversation,
    });
    return NextResponse.json(parsed && 'items' in parsed && Array.isArray(parsed.items)
      ? applyHotfixesToMeal(finalizeMealResponse(parsed, text), await loadFoodHotfixes(), text)
      : parsed);
  } catch (error) {
    const invalid = bodyErrorResponse(error);
    if (invalid) return invalid;
    if (error instanceof z.ZodError) return NextResponse.json({ error: 'That meal request was incomplete.' }, { status: 400 });
    return apiFailure('/api/ai/parse-meal');
  }
}
