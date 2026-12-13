import { NextResponse } from 'next/server';
import { guardRoute } from '@/lib/rate-limit/route';
import { limits } from '@/lib/rate-limit/config';
import { startTiming } from '@/lib/observability/timing';
import { z } from 'zod';
import { foodMatchTypes } from '@/lib/ai/types';

import { isValidLogDateInput } from '@/lib/date';

import { getDashboardData } from '@/lib/dashboard';
import { ApiRequestParseError, parseJsonRequest } from '@/lib/api-request';
import { getCurrentUserWithProfile, hasDatabaseConnectionString } from '@/lib/current-user';
import { DuplicateMealSaveError, NoCurrentUserError, saveConfirmedMeal } from '@/lib/meals';
import {
  buildMealHistoryWhere,
  MealHistoryCursorError,
  mealHistoryOrderBy,
  parseMealHistoryPageRequest,
  splitMealHistoryPage,
} from '@/lib/meal-history-page';
import { mapMealForNative } from '@/lib/native-meals';
import { normalizeNutritionVerificationLabel, nutritionVerificationLabels } from '@/lib/nutrition/verification';
import { prisma } from '@/lib/prisma';
import { getRequestToday } from '@/lib/request-day';
import { createPersistenceTraceId, getPersistenceErrorMessage, isDatabaseWriteError, logWriteFailure } from '@/lib/persistence';

const nutritionValuesSchema = z.object({
  calories: z.number().nonnegative(),
  protein: z.number().nonnegative(),
  carbs: z.number().nonnegative(),
  fat: z.number().nonnegative(),
  fiber: z.number().nonnegative(),
  sugar: z.number().nonnegative(),
  sodium: z.number().nonnegative(),
});

const nutritionBasisSchema = z.object({
  type: z.enum(['per_100g', 'per_serving', 'per_unit', 'as_provided']),
  provider_quantity: z.number().positive(),
  provider_unit: z.string().min(1),
  provider_weight_grams: z.number().positive().nullable().optional(),
  scale_factor: z.number().positive(),
  base_nutrition: nutritionValuesSchema,
});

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
  userQuantity: z.number().nonnegative().nullable().optional(),
  userUnit: z.string().nullable().optional(),
  userTextSpan: z.string().nullable().optional(),
  normalizedGrams: z.number().nonnegative().nullable().optional(),
  normalizedOunces: z.number().nonnegative().nullable().optional(),
  sourceId: z.string().nullable().optional(),
  providerCandidateId: z.string().nullable().optional(),
  confidence: z.number().min(0).max(1).nullable().optional(),
  requested_modifiers: z.array(z.string()).optional(),
  modifier_resolution: z.enum(['official_component', 'deterministic_database', 'estimated', 'unresolved']).nullable().optional(),
  review_status: z.enum(['none', 'recommended', 'required']).nullable().optional(),
  nutrition_basis: nutritionBasisSchema.nullable().optional(),
});

const requestSchema = z.object({
  meal_type: z.enum(['breakfast', 'lunch', 'dinner', 'snack']),
  confidence_score: z.number().min(0).max(1),
  raw_text: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  date: z.string().refine(isValidLogDateInput).optional(),
  source_reusable_meal_id: z.string().nullable().optional(),
  pending_meal_id: z.string().nullable().optional(),
  pending_meal_version: z.number().int().nonnegative().nullable().optional(),
  idempotency_key: z.string().nullable().optional(),
  items: z.array(parsedItemSchema).min(1).max(limits.mealItems),
});

export async function GET(request: Request) {
  const timing = startTiming('/api/meals');
  const traceId = createPersistenceTraceId('meal-history');
  let userId: string | null = null;

  try {
    let page;
    try {
      page = parseMealHistoryPageRequest(request.url);
    } catch (error) {
      if (error instanceof MealHistoryCursorError) {
        return NextResponse.json({ error: 'Pull to refresh your meal history.', code: 'MEAL_HISTORY_CURSOR_INVALID' }, { status: 400 });
      }
      throw error;
    }

    const user = await getCurrentUserWithProfile();
    userId = user?.id ?? null;

    if (!user) {
      return NextResponse.json({ meals: [], nextCursor: null });
    }

    if (!hasDatabaseConnectionString()) {
      return NextResponse.json({ meals: [], nextCursor: null });
    }

    const rows = await timing.data(() => prisma.meal.findMany({
      where: buildMealHistoryWhere(user.id, page.cursor),
      include: { items: true },
      orderBy: mealHistoryOrderBy,
      take: page.limit + 1,
    }));
    const { meals, nextCursor } = splitMealHistoryPage(rows, page.limit);

    return NextResponse.json({ meals: meals.map(mapMealForNative), nextCursor });
  } catch (error) {
    logWriteFailure('meal.route.get', error, {
      traceId,
      stage: 'meal.history.load',
      userId,
    });
    return NextResponse.json({
      error: 'We couldn’t load your saved meals right now. Please try again.',
      code: 'MEAL_HISTORY_LOAD_FAILED',
      traceId,
    }, { status: 500 });
  } finally {
    timing.finish();
  }
}

export async function POST(request: Request) {
  const limited = await guardRoute(request, 'write');
  if (limited) return limited;
  const traceId = createPersistenceTraceId('meal-save');
  let payload: z.infer<typeof requestSchema> | null = null;

  try {
    payload = await parseJsonRequest(request, requestSchema, getPersistenceErrorMessage('meal'), limits.writeBody);
    payload = { ...payload, date: payload.date ?? await getRequestToday() };
    if (!hasDatabaseConnectionString()) {
      const dashboard = await getDashboardData(payload.date);
      return NextResponse.json({
        meal: {
          id: `local-${Date.now()}`,
          mealType: payload.meal_type.toUpperCase(),
          rawText: payload.raw_text ?? null,
          confidenceScore: payload.confidence_score,
          items: payload.items,
        },
        dashboard,
        localOnly: true,
      });
    }

    const meal = await saveConfirmedMeal(payload);
    const dashboard = await getDashboardData(payload.date);

    return NextResponse.json({ meal: mapMealForNative(meal), dashboard });
  } catch (error) {
    if (error instanceof ApiRequestParseError) {
      // A rejected save used to leave no trace in the logs. Record which fields failed, never their values.
      if (error.details instanceof z.ZodError) {
        console.warn('[db] meal.save.invalid', {
          traceId,
          fields: [...new Set(error.details.issues.map((issue) => issue.path.map(String).map((part) => (/^\d+$/.test(part) ? '#' : part)).join('.')))].slice(0, 10),
        });
      }
      return NextResponse.json({ error: error.message }, { status: error.status });
    }

    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: getPersistenceErrorMessage('meal') }, { status: 400 });
    }

    if (error instanceof NoCurrentUserError) {
      return NextResponse.json({ error: 'Your session ended. Reopen the app to keep logging.', code: 'SESSION_REQUIRED' }, { status: 401 });
    }

    if (error instanceof DuplicateMealSaveError) {
      return NextResponse.json({
        error: 'That meal was already saved.',
        duplicate: true,
        mealId: error.existingMealId,
      }, { status: 409 });
    }

    logWriteFailure('meal.route', error, {
      traceId,
      stage: 'meal.save',
      pendingMealId: payload?.pending_meal_id ?? null,
      pendingMealVersion: payload?.pending_meal_version ?? null,
      idempotencyKey: payload?.idempotency_key ?? null,
      itemCount: payload?.items.length ?? null,
      mealType: payload?.meal_type ?? null,
    });

    if (isDatabaseWriteError(error)) {
      return NextResponse.json({
        error: getPersistenceErrorMessage('meal'),
        code: 'MEAL_SAVE_FAILED',
        traceId,
      }, { status: 500 });
    }

    return NextResponse.json({
      error: getPersistenceErrorMessage('meal'),
      code: 'MEAL_SAVE_FAILED',
      traceId,
    }, { status: 500 });
  }
}
