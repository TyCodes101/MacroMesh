import { finalizeForStorage } from '@/lib/nutrition/trust/finalize';
import { MealType, Prisma } from '@prisma/client';

import { draftPayload } from '@/lib/mealDraft';
import { mealDecision } from '@/lib/mealDecision';
import { buildStoredItemNotes } from '@/lib/mealTrace';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { getPersistableCatalogFoodIds } from '@/lib/catalog-persistence';
import { getCurrentUserWithProfile } from '@/lib/current-user';
import { upsertDailyLogForDate } from '@/lib/dashboard';
import { startOfDayUtc } from '@/lib/date';
import { rememberFoodCorrections } from '@/lib/learned-foods';
import { mealCorrectionEvents } from '@/lib/nutrition/trust/feedback';
import { log } from '@/lib/observability/log';
import { getRequestToday } from '@/lib/request-day';
import { nonnegativeNutritionValue, sanitizeNumber, sumNutrition } from '@/lib/nutrition';
import { logConnectionReady, logWriteFailure, logWriteStart, logWriteSuccess } from '@/lib/persistence';
import { prisma } from '@/lib/prisma';

export type SaveMealPayload = {
  draftId?: string;
  meal_type: 'breakfast' | 'lunch' | 'dinner' | 'snack';
  confidence_score: number;
  raw_text?: string | null;
  notes?: string | null;
  date?: string;
  source_reusable_meal_id?: string | null;
  pending_meal_id?: string | null;
  pending_meal_version?: number | null;
  idempotency_key?: string | null;
  items: ParsedFoodItem[];
};

/** No guest or account session: it expired, was revoked, or its data was deleted. Answered as 401 so apps re-bootstrap. */
export class NoCurrentUserError extends Error {
  constructor() {
    super('No user found. Complete onboarding first.');
    this.name = 'NoCurrentUserError';
  }
}

export class DuplicateMealSaveError extends Error {
  constructor(readonly existingMealId: string) {
    super('Meal was already saved for this pending review.');
    this.name = 'DuplicateMealSaveError';
  }
}

/** Postgres text can't hold U+0000; a pasted or model-produced NUL used to fail the whole save with a 500. */
function stripNul<T extends string | null | undefined>(value: T): T {
  return (typeof value === 'string' ? value.replace(/\u0000/g, '') : value) as T;
}

type ComparableItem = { foodName: string; quantity: number; unit: string; calories: number };

/** The same reviewed foods, in any order. Rounding to 3 places ignores float noise from the round trip. */
function sameFoods(saved: ComparableItem[] | undefined, sent: ComparableItem[]) {
  const key = (item: ComparableItem) => [item.foodName, item.quantity.toFixed(3), item.unit, item.calories.toFixed(3)].join('|');
  if (!saved || saved.length !== sent.length) return false;
  const left = saved.map(key).sort();
  const right = sent.map(key).sort();
  return left.every((value, index) => value === right[index]);
}

function toMealType(value: SaveMealPayload['meal_type']) {
  return value.toUpperCase() as MealType;
}

function normalizeIdempotencyKey(value: string | null | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

async function normalizeMealPayload(payload: SaveMealPayload) {
  // Every save path (logger, assistant, edits) files the meal under the caller's own calendar day.
  const date = startOfDayUtc(payload.date ?? await getRequestToday());
  const mealType = toMealType(payload.meal_type);
  const persistableCatalogFoodIds = await getPersistableCatalogFoodIds(payload.items.map((item) => item.catalog_food_id ?? null));
  const normalizedItems = payload.items.map(finalizeForStorage).map((item) => ({
    foodName: stripNul(item.food_name),
    quantity: sanitizeNumber(item.quantity || 1),
    unit: stripNul(item.unit) || 'serving',
    calories: nonnegativeNutritionValue(item.calories),
    protein: nonnegativeNutritionValue(item.protein),
    carbs: nonnegativeNutritionValue(item.carbs),
    fat: nonnegativeNutritionValue(item.fat),
    fiber: nonnegativeNutritionValue(item.fiber),
    sugar: nonnegativeNutritionValue(item.sugar),
    sodium: nonnegativeNutritionValue(item.sodium),
    mealType,
    date,
    confidenceScore: sanitizeNumber(payload.confidence_score),
    notes: stripNul(buildStoredItemNotes(item)),
    nutritionSourceType: item.source_type ?? null,
    nutritionSourceName: stripNul(item.source_name) ?? null,
    catalogFoodId: item.catalog_food_id && persistableCatalogFoodIds.has(item.catalog_food_id) ? item.catalog_food_id : null,
  }));

  return {
    date,
    mealType,
    normalizedItems,
    totals: sumNutrition(normalizedItems),
  };
}

export async function saveConfirmedMeal(payload: SaveMealPayload) {
  const user = await getCurrentUserWithProfile();

  if (!user) {
    throw new NoCurrentUserError();
  }

  if (!payload.items.length) {
    throw new Error('Meal must include at least one item.');
  }

  const { date, mealType, normalizedItems, totals } = await normalizeMealPayload(payload);
  const idempotencyKey = normalizeIdempotencyKey(payload.idempotency_key);

  logWriteStart('meal.save', {
    userId: user.id,
    mealType,
    itemCount: normalizedItems.length,
    sourceReusableMealId: payload.source_reusable_meal_id ?? null,
    pendingMealId: payload.pending_meal_id ?? null,
    idempotencyKey,
  });

  // The phone keeps one key per review. If a save lands but its reply is lost, the person can fix a portion and tap
  // Save again under that key. Returning the first version would silently drop the fix, so it becomes an edit.
  const resolveRepeat = async (existing: Prisma.MealGetPayload<{ include: { items: true } }>) =>
    existing.mealType === mealType && sameFoods(existing.items, normalizedItems)
      ? existing
      : updateSavedMeal(existing.id, payload);

  let repeated: Prisma.MealGetPayload<{ include: { items: true } }> | null = null;

  try {
    await prisma.$connect();
    logConnectionReady('meal.save', {
      userId: user.id,
      mealType,
    });

    const meal = await prisma.$transaction(async (tx) => {
      if (idempotencyKey) {
        const where = { userId: user.id, idempotencyKey };
        if (payload.draftId) {
          repeated = await tx.meal.findFirst({ where, include: { items: true } });
          if (repeated) return repeated;
        } else {
          const existing = await tx.meal.findFirst({ where, select: { id: true } });
          if (existing) throw new DuplicateMealSaveError(existing.id);
        }
      }

      const draft = payload.draftId ? await tx.mealDraft.findFirst({
        where: { ownerId: user.id, draftId: payload.draftId, expiresAt: { gt: new Date() } },
      }) : null;
      const parsed = draftPayload.safeParse(draft?.payload);
      const trails = parsed.success ? payload.items.map((item, i) => {
        const original = parsed.data.items[i];
        return original?.food_name === item.food_name && original.quantity === item.quantity && original.unit === item.unit
          && original.calories === item.calories ? parsed.data.trails[i] ?? [] : [];
      }) : undefined;
      if (draft) await tx.mealDraft.deleteMany({ where: { ownerId: user.id, draftId: draft.draftId, version: draft.version } });
      const createdMeal = await tx.meal.create({
        data: {
          userId: user.id,
          mealType,
          date,
          rawText: stripNul(payload.raw_text) ?? null,
          notes: stripNul(payload.notes) ?? null,
          pendingMealId: payload.pending_meal_id?.trim() || null,
          pendingMealVersion: typeof payload.pending_meal_version === 'number' ? payload.pending_meal_version : null,
          idempotencyKey,
          confidenceScore: sanitizeNumber(payload.confidence_score),
          totalCalories: totals.calories,
          totalProtein: totals.protein,
          totalCarbs: totals.carbs,
          totalFat: totals.fat,
          totalFiber: totals.fiber,
          totalSugar: totals.sugar,
          totalSodium: totals.sodium,
          decisions: { create: mealDecision('save', payload.items, trails) },
          items: {
            create: normalizedItems,
          },
        },
        include: { items: true },
      });

      await upsertDailyLogForDate(user.id, date, tx);

      if (payload.source_reusable_meal_id) {
        await tx.reusableMeal.updateMany({
          where: {
            id: payload.source_reusable_meal_id,
            userId: user.id,
          },
          data: {
            lastUsedAt: new Date(),
          },
        });
      }

      return createdMeal;
    });
    if (repeated) return await resolveRepeat(meal);

    logWriteSuccess('meal.save', {
      userId: user.id,
      mealId: meal.id,
      totalCalories: meal.totalCalories,
      itemCount: meal.items.length,
    });

    return meal;
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002' && idempotencyKey) {
      const where = { userId: user.id, idempotencyKey };
      if (payload.draftId) {
        const existing = await prisma.meal.findFirst({ where, include: { items: true } });
        if (existing) return resolveRepeat(existing);
      } else {
        const existing = await prisma.meal.findFirst({ where, select: { id: true } });
        if (existing) throw new DuplicateMealSaveError(existing.id);
      }
    }

    logWriteFailure('meal.save', error, {
      userId: user.id,
      mealType,
      itemCount: normalizedItems.length,
      pendingMealId: payload.pending_meal_id ?? null,
      idempotencyKey,
    });
    throw error;
  }
}

/** The meal doesn't exist or belongs to someone else. Both answer the same way so ids can't be probed. */
export class MealNotFoundError extends Error {
  constructor() {
    super('Meal not found.');
    this.name = 'MealNotFoundError';
  }
}

/** Another request (a retry, a second tap, another device) removed the meal between our read and our write. */
function isRecordGoneError(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025';
}

export async function updateSavedMeal(mealId: string, payload: SaveMealPayload) {
  const user = await getCurrentUserWithProfile();

  if (!user) {
    throw new NoCurrentUserError();
  }

  if (!payload.items.length) {
    throw new Error('Meal must include at least one item.');
  }

  const existingMeal = await prisma.meal.findFirst({
    where: {
      id: mealId,
      userId: user.id,
    },
    select: {
      id: true,
      date: true,
      items: {
        select: {
          foodName: true, quantity: true, unit: true, calories: true, protein: true, carbs: true, fat: true,
          nutritionSourceType: true, nutritionSourceName: true,
        },
        orderBy: { createdAt: 'asc' },
      },
    },
  });

  if (!existingMeal) {
    throw new MealNotFoundError();
  }

  const { date, mealType, normalizedItems, totals } = await normalizeMealPayload({
    ...payload,
    date: payload.date ?? existingMeal.date.toISOString(),
  });

  logWriteStart('meal.update', {
    userId: user.id,
    mealId,
    mealType,
    itemCount: normalizedItems.length,
  });

  try {
    await prisma.$connect();
    logConnectionReady('meal.update', {
      userId: user.id,
      mealId,
    });

    const meal = await prisma.$transaction(async (tx) => {
      const updatedMeal = await tx.meal.update({
        where: { id: existingMeal.id },
        data: {
          mealType,
          date,
          rawText: stripNul(payload.raw_text) ?? null,
          notes: stripNul(payload.notes) ?? null,
          confidenceScore: sanitizeNumber(payload.confidence_score),
          totalCalories: totals.calories,
          totalProtein: totals.protein,
          totalCarbs: totals.carbs,
          totalFat: totals.fat,
          totalFiber: totals.fiber,
          totalSugar: totals.sugar,
          totalSodium: totals.sodium,
          decisions: { create: mealDecision('edit', payload.items) },
          items: {
            deleteMany: {},
            create: normalizedItems,
          },
        },
        include: { items: true },
      });

      await upsertDailyLogForDate(user.id, existingMeal.date, tx);

      if (existingMeal.date.getTime() !== date.getTime()) {
        await upsertDailyLogForDate(user.id, date, tx);
      }

      if (payload.source_reusable_meal_id) {
        await tx.reusableMeal.updateMany({
          where: {
            id: payload.source_reusable_meal_id,
            userId: user.id,
          },
          data: {
            lastUsedAt: new Date(),
          },
        });
      }

      return updatedMeal;
    });

    logWriteSuccess('meal.update', {
      userId: user.id,
      mealId: meal.id,
      itemCount: meal.items.length,
      totalCalories: meal.totalCalories,
    });

    // An edit that changes what a food is gets remembered, so the next log of it comes back right.
    await rememberFoodCorrections({
      userId: user.id,
      mealType,
      before: (existingMeal.items ?? []).map((item) => ({
        food_name: item.foodName,
        quantity: item.quantity,
        unit: item.unit,
        calories: item.calories,
        protein: item.protein,
        carbs: item.carbs,
        fat: item.fat,
        fiber: 0,
        sugar: 0,
        sodium: 0,
      })),
      after: payload.items,
    });
    await recordMealCorrections(existingMeal.items ?? [], payload.items);

    return meal;
  } catch (error) {
    if (isRecordGoneError(error)) throw new MealNotFoundError();
    logWriteFailure('meal.update', error, {
      userId: user.id,
      mealId,
      itemCount: normalizedItems.length,
    });
    throw error;
  }
}

export async function deleteSavedMeal(mealId: string) {
  const user = await getCurrentUserWithProfile();

  if (!user) {
    throw new NoCurrentUserError();
  }

  const existingMeal = await prisma.meal.findFirst({
    where: {
      id: mealId,
      userId: user.id,
    },
    select: {
      id: true,
      date: true,
      rawText: true,
    },
  });

  if (!existingMeal) {
    throw new MealNotFoundError();
  }

  logWriteStart('meal.delete', {
    userId: user.id,
    mealId,
  });

  try {
    await prisma.$connect();
    logConnectionReady('meal.delete', {
      userId: user.id,
      mealId,
    });

    await prisma.$transaction(async (tx) => {
      await tx.meal.delete({
        where: { id: existingMeal.id },
      });

      await upsertDailyLogForDate(user.id, existingMeal.date, tx);
    });

    logWriteSuccess('meal.delete', {
      userId: user.id,
      mealId,
    });

    return {
      id: existingMeal.id,
      rawText: existingMeal.rawText,
      date: existingMeal.date,
    };
  } catch (error) {
    if (isRecordGoneError(error)) throw new MealNotFoundError();
    logWriteFailure('meal.delete', error, {
      userId: user.id,
      mealId,
    });
    throw error;
  }
}

/**
 * Web and iOS edits both land here, so the server records what changed for the weekly accuracy
 * digest: normalized food names and calories to the nearest 10, not linked to the person.
 */
async function recordMealCorrections(
  before: Array<{ foodName: string; calories: number; nutritionSourceType?: ParsedFoodItem['source_type']; nutritionSourceName?: string | null }>,
  after: ParsedFoodItem[],
) {
  try {
    const events = mealCorrectionEvents(
      before.map((item) => ({ food_name: item.foodName, calories: item.calories, source_type: item.nutritionSourceType, source_name: item.nutritionSourceName })),
      after.map((item) => ({ food_name: item.food_name, calories: item.calories, source_type: item.source_type, source_name: item.source_name })),
    ).slice(0, 25);
    if (!events.length) return;
    const occurredAt = new Date();
    await prisma.appEvent.createMany({
      data: events.map((props) => ({ installId: 'server', name: 'meal_corrected', platform: 'server', occurredAt, props })),
    });
  } catch {
    log.warn('meal_corrected.record_failed');
  }
}
