import type { Prisma } from '@prisma/client';
import { finalizeForStorage } from '@/lib/nutrition/trust/finalize';
import { savedCatalogId } from '@/lib/nutrition/scaling';
import { buildStoredItemNotes, currentTrace, savedEvidence } from '@/lib/mealTrace';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { getPersistableCatalogFoodIds } from '@/lib/catalog-persistence';
import { getCurrentUserWithProfile, hasDatabaseConnectionString } from '@/lib/current-user';
import { logConnectionReady, logWriteFailure, logWriteStart, logWriteSuccess, NoCurrentUserError, SavedFoodNotFoundError } from '@/lib/persistence';
import { prisma } from '@/lib/prisma';
import { formatMealTitleForDisplay, isFixtureMealRecord } from '@/lib/meal-display';
import { summarizeStoredItems } from '@/lib/trust';
import type { SaveMealPayload } from '@/lib/meals';
import { loggedOrder } from '@/lib/meal-rows';

type MealTypeValue = 'breakfast' | 'lunch' | 'dinner' | 'snack';
type StoredMealType = Uppercase<MealTypeValue>;

type TemplateInput = {
  meal_type: MealTypeValue;
  confidence_score: number;
  raw_text?: string | null;
  servings?: number;
  items: ParsedFoodItem[];
};

type StoredMealItemLike = {
  foodName: string;
  quantity: number;
  unit: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
  sugar: number;
  sodium: number;
  notes?: string | null;
  nutritionSourceType?: ParsedFoodItem['source_type'] | null;
  nutritionSourceName?: string | null;
  catalogFoodId?: string | null;
};

type StoredReusableMealItemLike = {
  foodName: string;
  quantity: number;
  unit: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
  sugar: number;
  sodium: number;
  notes?: string | null;
  isTrusted?: boolean;
  sourceType?: ParsedFoodItem['source_type'] | null;
  sourceName?: string | null;
  catalogFoodId?: string | null;
};

type ReusableMealSummaryRecord = {
  id: string;
  title: string;
  mealType: string;
  rawText?: string | null;
  lastUsedAt?: Date | null;
  updatedAt?: Date | null;
  confidenceScore?: number | null;
  items: StoredReusableMealItemLike[];
};

export type LoggerDraft = {
  /** The calendar day of the saved meal being edited. */
  day?: string;
  title: string;
  rawText: string;
  mealType: MealTypeValue;
  confidenceScore: number;
  items: ParsedFoodItem[];
  sourceReusableMealId: string | null;
  editingMealId: string | null;
};

export type FavoriteMealSummary = {
  id: string;
  title: string;
  rawText: string | null;
  mealType: MealTypeValue;
  lastUsedAt: string | null;
  totalCalories: number;
  totalProtein: number;
  itemCount: number;
  trustedCount: number;
  confidenceScore?: number | null;
  items?: ParsedFoodItem[];
};

function titleFromMeal(rawText: string | null | undefined, mealType: MealTypeValue) {
  const trimmed = rawText?.trim();
  if (trimmed) return trimmed;
  return `${mealType[0]?.toUpperCase() ?? ''}${mealType.slice(1)} meal`;
}

function toStoredMealType(mealType: MealTypeValue): StoredMealType {
  return mealType.toUpperCase() as StoredMealType;
}

function toDraftMealType(mealType: string): MealTypeValue {
  return mealType.toLowerCase() as MealTypeValue;
}

function isCustomFoodReusableMeal(record: { rawText?: string | null }) {
  return record.rawText?.trim().startsWith('Custom food:') ?? false;
}

function isReusableMealItemLike(item: StoredMealItemLike | StoredReusableMealItemLike): item is StoredReusableMealItemLike {
  return 'sourceType' in item || 'sourceName' in item || 'isTrusted' in item;
}

function toParsedFoodItem(item: StoredMealItemLike | StoredReusableMealItemLike): ParsedFoodItem {
  const sourceType = isReusableMealItemLike(item) ? item.sourceType : item.nutritionSourceType;
  const sourceName = isReusableMealItemLike(item) ? item.sourceName : item.nutritionSourceName;
  const isTrusted = isReusableMealItemLike(item) ? item.isTrusted : sourceType !== 'AI_ESTIMATE';

  const parsed: ParsedFoodItem = {
    food_name: item.foodName,
    quantity: item.quantity,
    unit: item.unit,
    calories: item.calories,
    protein: item.protein,
    carbs: item.carbs,
    fat: item.fat,
    fiber: item.fiber,
    sugar: item.sugar,
    sodium: item.sodium,
    notes: item.notes ?? null,
    is_trusted: Boolean(isTrusted),
    ...(currentTrace(item.notes) ? savedEvidence(item.notes, sourceType, isTrusted) : {}),
    source_type: sourceType ?? null,
    source_name: sourceName ?? null,
    catalog_food_id: item.catalogFoodId ?? null,
  };
  return parsed.catalog_food_id ? parsed : { ...parsed, catalog_food_id: savedCatalogId(parsed) };
}

export function buildReusableMealTemplateInput(payload: TemplateInput) {
  const servings = payload.servings ?? 1;
  return {
    title: titleFromMeal(payload.raw_text, payload.meal_type),
    mealType: toStoredMealType(payload.meal_type),
    rawText: payload.raw_text?.trim() ?? null,
    confidenceScore: payload.confidence_score,
    items: payload.items.map(finalizeForStorage).map((item) => ({
      foodName: item.food_name,
      quantity: item.quantity / servings,
      unit: item.unit,
      calories: item.calories / servings,
      protein: item.protein / servings,
      carbs: item.carbs / servings,
      fat: item.fat / servings,
      fiber: item.fiber / servings,
      sugar: item.sugar / servings,
      sodium: item.sodium / servings,
      notes: buildStoredItemNotes(item),
      isTrusted: Boolean(item.is_trusted),
      sourceType: item.source_type ?? null,
      sourceName: item.source_name ?? null,
      catalogFoodId: item.catalog_food_id ?? null,
    })),
  };
}

export function buildLoggerDraftFromMealRecord(record: {
  id: string;
  mealType: string;
  rawText?: string | null;
  confidenceScore?: number | null;
  items: StoredMealItemLike[];
}): LoggerDraft {
  const mealType = toDraftMealType(record.mealType);

  return {
    title: titleFromMeal(record.rawText, mealType),
    rawText: record.rawText?.trim() || titleFromMeal(record.rawText, mealType),
    mealType,
    confidenceScore: record.confidenceScore ?? 0.82,
    items: record.items.map(toParsedFoodItem),
    sourceReusableMealId: null,
    editingMealId: null,
  };
}

export function buildLoggerDraftFromReusableMealRecord(record: {
  id: string;
  title: string;
  mealType: string;
  rawText?: string | null;
  confidenceScore?: number | null;
  items: StoredReusableMealItemLike[];
}): LoggerDraft {
  const mealType = toDraftMealType(record.mealType);

  return {
    title: record.title,
    rawText: record.rawText?.trim() || record.title,
    mealType,
    confidenceScore: record.confidenceScore ?? 0.82,
    items: record.items.map(toParsedFoodItem),
    sourceReusableMealId: record.id,
    editingMealId: null,
  };
}

export function buildRepeatMealPayloadFromReusableMealRecord(record: {
  id: string;
  title: string;
  mealType: string;
  rawText?: string | null;
  confidenceScore?: number | null;
  items: StoredReusableMealItemLike[];
}): SaveMealPayload {
  const draft = buildLoggerDraftFromReusableMealRecord(record);

  return {
    meal_type: draft.mealType,
    confidence_score: draft.confidenceScore,
    raw_text: draft.rawText,
    source_reusable_meal_id: record.id,
    items: draft.items,
  };
}

export function buildRecentMealSummaries(records: Array<{
  id: string;
  mealType: string;
  rawText?: string | null;
  confidenceScore?: number | null;
  date?: Date | null;
  createdAt?: Date | null;
  totalCalories: number;
  totalProtein: number;
  items: StoredMealItemLike[];
}>): FavoriteMealSummary[] {
  return records
    .filter((meal) => !isFixtureMealRecord({ rawText: meal.rawText, items: meal.items }))
    .map((meal) => ({
      id: meal.id,
      title: formatMealTitleForDisplay(meal.rawText, meal.items.map((item) => ({ food_name: item.foodName, quantity: item.quantity, unit: item.unit }))),
      rawText: meal.rawText ?? null,
      mealType: toDraftMealType(meal.mealType),
      lastUsedAt: meal.createdAt?.toISOString() ?? meal.date?.toISOString() ?? null,
      totalCalories: Math.round(meal.totalCalories),
      totalProtein: Math.round(meal.totalProtein),
      itemCount: meal.items.length,
      trustedCount: summarizeStoredItems(meal.items).trustedCount,
      confidenceScore: meal.confidenceScore,
      items: meal.items.map(toParsedFoodItem),
    }));
}

export function buildReusableMealSummaryFromRecord(favorite: ReusableMealSummaryRecord): FavoriteMealSummary {
  return {
    id: favorite.id,
    title: formatMealTitleForDisplay(
      favorite.title || favorite.rawText,
      favorite.items.map((item) => ({ food_name: item.foodName, quantity: item.quantity, unit: item.unit })),
    ),
    rawText: favorite.rawText ?? null,
    mealType: toDraftMealType(favorite.mealType),
    lastUsedAt: favorite.lastUsedAt?.toISOString() ?? favorite.updatedAt?.toISOString() ?? null,
    totalCalories: Math.round(favorite.items.reduce((sum, item) => sum + item.calories, 0)),
    totalProtein: Math.round(favorite.items.reduce((sum, item) => sum + item.protein, 0)),
    itemCount: favorite.items.length,
    trustedCount: favorite.items.filter((item) => item.isTrusted && item.sourceType !== 'AI_ESTIMATE').length,
    confidenceScore: favorite.confidenceScore,
    items: favorite.items.map(toParsedFoodItem),
  };
}

export async function getLoggerDraft(options: { mealId?: string | null; reusableMealId?: string | null; editMealId?: string | null }) {
  if (!hasDatabaseConnectionString()) {
    return null;
  }

  const user = await getCurrentUserWithProfile();
  if (!user) {
    return null;
  }

  if (options.reusableMealId) {
    const reusableMeal = await prisma.reusableMeal.findFirst({
      where: {
        id: options.reusableMealId,
        userId: user.id,
      },
      include: { items: loggedOrder },
    });

    if (reusableMeal) {
      return buildLoggerDraftFromReusableMealRecord(reusableMeal);
    }
  }

  if (options.editMealId) {
    const meal = await prisma.meal.findFirst({
      where: {
        id: options.editMealId,
        userId: user.id,
      },
      include: { items: loggedOrder },
    });

    if (meal) {
      return {
        ...buildLoggerDraftFromMealRecord(meal),
        editingMealId: meal.id,
        day: meal.date.toISOString().slice(0, 10),
      };
    }
  }

  if (options.mealId) {
    const meal = await prisma.meal.findFirst({
      where: {
        id: options.mealId,
        userId: user.id,
      },
      include: { items: loggedOrder },
    });

    if (meal) {
      return buildLoggerDraftFromMealRecord(meal);
    }
  }

  return null;
}

const doubleTapMs = 15_000;

/** A double tap or a retried request saved the same meal twice. The first copy stays and the second one goes. */
async function firstOfTwoTaps(created: Prisma.ReusableMealGetPayload<{ include: { items: true } }>) {
  const sameFoods = (items: typeof created.items) => items.length === created.items.length
    && items.every((item, index) => item.foodName === created.items[index]!.foodName && item.quantity === created.items[index]!.quantity
      && item.unit === created.items[index]!.unit && item.calories === created.items[index]!.calories);
  try {
    const recent = await prisma.reusableMeal.findMany({
      where: {
        userId: created.userId, isFavorite: true, title: created.title, rawText: created.rawText, mealType: created.mealType,
        createdAt: { gte: new Date(created.createdAt.getTime() - doubleTapMs), lte: created.createdAt }, id: { not: created.id },
      },
      include: { items: loggedOrder },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const first = recent.find((meal) => (meal.createdAt < created.createdAt || meal.id < created.id) && sameFoods(meal.items));
    if (!first) return null;
    await prisma.reusableMeal.deleteMany({ where: { id: created.id, userId: created.userId } });
    return first;
  } catch {
    // The favorite is saved either way. A spare copy is easy to remove by hand.
    return null;
  }
}

export async function createFavoriteMealTemplate(payload: TemplateInput & { reusable_meal_id?: string | null }) {
  const user = await getCurrentUserWithProfile();
  if (!user) {
    throw new NoCurrentUserError();
  }

  const template = buildReusableMealTemplateInput(payload);
  const persistableCatalogFoodIds = await getPersistableCatalogFoodIds(template.items.map((item) => item.catalogFoodId ?? null));
  const persistableItems = template.items.map((item) => ({
    ...item,
    catalogFoodId: item.catalogFoodId && persistableCatalogFoodIds.has(item.catalogFoodId) ? item.catalogFoodId : null,
  }));

  logWriteStart('favorite.save', {
    userId: user.id,
    mealType: template.mealType,
    itemCount: persistableItems.length,
    existingFavoriteId: payload.reusable_meal_id ?? null,
  });

  try {
    await prisma.$connect();
    logConnectionReady('favorite.save', {
      userId: user.id,
      mealType: template.mealType,
    });

    if (payload.reusable_meal_id) {
      const existing = await prisma.reusableMeal.findFirst({
        where: {
          id: payload.reusable_meal_id,
          userId: user.id,
        },
        select: { id: true },
      });

      if (!existing) {
        throw new SavedFoodNotFoundError('Favorite meal not found.');
      }

      const updatedFavorite = await prisma.reusableMeal.update({
        where: { id: existing.id },
        data: {
          title: template.title,
          rawText: template.rawText,
          mealType: template.mealType,
          confidenceScore: template.confidenceScore,
          isFavorite: true,
          items: {
            deleteMany: {},
            create: persistableItems,
          },
        },
        include: { items: loggedOrder },
      });

      logWriteSuccess('favorite.save', {
        userId: user.id,
        favoriteId: updatedFavorite.id,
        updated: true,
      });

      return updatedFavorite;
    }

    const createdFavorite = await prisma.reusableMeal.create({
      data: {
        userId: user.id,
        title: template.title,
        rawText: template.rawText,
        mealType: template.mealType,
        confidenceScore: template.confidenceScore,
        isFavorite: true,
        items: {
          create: persistableItems,
        },
      },
      include: { items: loggedOrder },
    });

    logWriteSuccess('favorite.save', {
      userId: user.id,
      favoriteId: createdFavorite.id,
      updated: false,
    });

    return await firstOfTwoTaps(createdFavorite) ?? createdFavorite;
  } catch (error) {
    logWriteFailure('favorite.save', error, {
      userId: user.id,
      existingFavoriteId: payload.reusable_meal_id ?? null,
      itemCount: template.items.length,
    });
    throw error;
  }
}

export async function removeFavoriteMealTemplate(reusableMealId: string) {
  const user = await getCurrentUserWithProfile();
  if (!user) {
    throw new NoCurrentUserError();
  }

  logWriteStart('favorite.delete', {
    userId: user.id,
    reusableMealId,
  });

  try {
    await prisma.$connect();
    logConnectionReady('favorite.delete', {
      userId: user.id,
    });

    const favorite = await prisma.reusableMeal.findFirst({
      where: {
        id: reusableMealId,
        userId: user.id,
      },
      select: { id: true },
    });

    if (!favorite) {
      throw new SavedFoodNotFoundError('Favorite meal not found.');
    }

    // deleteMany, so a second tap that lands between the read and this write is not an error.
    await prisma.reusableMeal.deleteMany({
      where: { id: favorite.id, userId: user.id },
    });

    logWriteSuccess('favorite.delete', {
      userId: user.id,
      reusableMealId,
    });
  } catch (error) {
    logWriteFailure('favorite.delete', error, {
      userId: user.id,
      reusableMealId,
    });
    throw error;
  }
}

/** Pass the signed-in user when the caller already has them, to save a second lookup. */
export async function getFavoriteMeals(knownUser?: { id: string } | null): Promise<FavoriteMealSummary[]> {
  if (!hasDatabaseConnectionString()) {
    return [];
  }

  const user = knownUser ?? await getCurrentUserWithProfile();
  if (!user) {
    return [];
  }

  const favorites = await prisma.reusableMeal.findMany({
    where: {
      userId: user.id,
      isFavorite: true,
      // Custom foods share this table. Filtered after the limit, eight of them hid every real favorite.
      OR: [{ rawText: null }, { rawText: { not: { startsWith: 'Custom food:' } } }],
    },
    include: { items: loggedOrder },
    orderBy: [{ lastUsedAt: { sort: 'desc', nulls: 'last' } }, { updatedAt: 'desc' }],
    take: 8,
  });

  return favorites
    .filter((favorite) => !isCustomFoodReusableMeal(favorite))
    .filter((favorite) => !isFixtureMealRecord({ rawText: `${favorite.title} ${favorite.rawText ?? ''}`, items: favorite.items }))
    .map(buildReusableMealSummaryFromRecord);
}

export async function getRecentMeals(knownUser?: { id: string } | null): Promise<FavoriteMealSummary[]> {
  if (!hasDatabaseConnectionString()) {
    return [];
  }

  const user = knownUser ?? await getCurrentUserWithProfile();
  if (!user) {
    return [];
  }

  const meals = await prisma.meal.findMany({
    where: { userId: user.id },
    include: { items: loggedOrder },
    orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    take: 12,
  });

  return buildRecentMealSummaries(meals).slice(0, 8);
}

export async function getReusableMealLibrary() {
  const [favoriteMeals, recentMeals] = await Promise.all([getFavoriteMeals(), getRecentMeals()]);
  return { favoriteMeals, recentMeals };
}

export async function repeatReusableMeal(reusableMealId: string) {
  if (!hasDatabaseConnectionString()) {
    throw new Error('Favorites need a live backend before they can be repeated.');
  }

  const user = await getCurrentUserWithProfile();
  if (!user) {
    throw new NoCurrentUserError();
  }

  const reusableMeal = await prisma.reusableMeal.findFirst({
    where: {
      id: reusableMealId,
      userId: user.id,
    },
    include: { items: loggedOrder },
  });

  if (!reusableMeal) {
    throw new SavedFoodNotFoundError('Favorite meal not found.');
  }

  return buildReusableMealSummaryFromRecord(reusableMeal);
}
