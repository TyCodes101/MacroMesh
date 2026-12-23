import type { ParsedFoodItem } from '@/lib/ai/types';
import { normalizeParsedMealResponse } from '@/lib/ai/normalize';
import type { MealTypeValue } from '@/lib/ai/orchestrate';
import {
  resolveFoodIntelligenceItem,
  type FoodIntelligenceDependencies,
  type FoodIntelligenceUserData,
} from '@/lib/food-intelligence/engine';
import { lookupNutrition } from '@/lib/nutrition/nutritionLookup';
import type { NutritionLabelInput } from '@/lib/nutrition/types';
import type { FoodPipelineTrace } from '@/lib/ai/foodPipelineTrace';
import { resolveBarcodeNutrition } from '@/lib/nutrition/barcodeResolver';
import { createFoodSearchDiagnostics } from '@/lib/food-search';
import { log } from '@/lib/observability/log';
import { cachedFoodSearchAi } from '@/lib/ai/cachedFoodSearchAi';

export type { NutritionLabelInput } from '@/lib/nutrition/types';

export type NutritionResolverInput = {
  text: string;
  mealType: MealTypeValue;
  nutritionLabel?: NutritionLabelInput | null;
  barcode?: string | null;
  trace?: FoodPipelineTrace;
  foodIntelligenceUserData?: FoodIntelligenceUserData;
  foodIntelligenceDependencies?: FoodIntelligenceDependencies;
  /** The chat's AI already split the meal and named this food, so the search doesn't ask AI to reword or rank it. */
  alreadyRead?: boolean;
};

const noSearchAi = { resolveQuery: async () => null, rankCandidates: async () => null };

function normalizeLookupText(text: string) {
  return text
    .toLowerCase()
    .replace(/additional detail:.*/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildMealResponse(mealType: MealTypeValue, items: ParsedFoodItem[], confidenceScore: number) {
  return normalizeParsedMealResponse({
    needs_clarification: false,
    clarifying_question: null,
    meal_type: mealType,
    confidence_score: confidenceScore,
    items,
  });
}

function extractBarcode(text: string) {
  const match = text.match(/\b\d{8,14}\b/);
  return match?.[0] ?? null;
}

export async function resolveNutritionEstimate({
  text,
  mealType,
  nutritionLabel = null,
  barcode = null,
  trace,
  foodIntelligenceUserData,
  foodIntelligenceDependencies,
  alreadyRead = false,
}: NutritionResolverInput) {
  // A typed label is the answer, whatever the product is called ("Popcorn with butter").
  if (nutritionLabel) {
    return trace
      ? lookupNutrition({ text, mealType, nutritionLabel, barcode }, { trace })
      : lookupNutrition({ text, mealType, nutritionLabel, barcode });
  }

  // If the user includes add-ons/modifiers ("with butter", "with ranch", etc.), avoid returning a
  // single-item deterministic estimate that can silently drop the modifier. Let the LLM parse
  // the components and then hydrate each one.
  const normalizedText = normalizeLookupText(text);
  if (/\bwith\b/.test(normalizedText) && /\b(butter|oil|cream|ranch|jelly|peanut butter|dressing|sauce|salsa|mayo)\b/.test(normalizedText)) {
    return null;
  }

  const detectedBarcode = barcode || extractBarcode(text);
  if (detectedBarcode) {
    const providerResult = await resolveBarcodeNutrition(detectedBarcode, mealType);
    if (providerResult.found && providerResult.result) {
      return buildMealResponse(
        mealType,
        providerResult.result.items,
        providerResult.result.confidenceScore,
      );
    }

  }

  const diagnostics = foodIntelligenceDependencies?.search?.diagnostics ?? createFoodSearchDiagnostics('');
  const startedAt = Date.now();
  const answer = await resolveFoodIntelligenceItem({
    query: text,
    mealType,
    origin: 'chat',
    ...foodIntelligenceUserData,
  }, {
    ...foodIntelligenceDependencies,
    search: {
      ai: alreadyRead ? noSearchAi : cachedFoodSearchAi,
      bundledAnswerIsEnough: true,
      ...foodIntelligenceDependencies?.search,
      trace,
      diagnostics,
    },
  });
  // Which database a slow reply waited on. Names no food.
  const waits = diagnostics.providers.filter(provider => provider.durationMs >= 50);
  if (waits.length) {
    log.info('food.lookup', {
      elapsedMs: Date.now() - startedAt,
      providers: waits.map(({ provider, durationMs, queryCount, outcome, reason }) => `${provider} ${durationMs}ms x${queryCount} ${reason ?? outcome}`).join(', '),
    });
  }
  return answer;
}
