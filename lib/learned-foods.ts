import type { ParsedFoodItem } from '@/lib/ai/types';
import { customFoodPrefix } from '@/lib/custom-foods';
import { hasDatabaseConnectionString } from '@/lib/current-user';
import { learnedFoodMatchKey, learnedFoodsFromMealEdit, learnedFoodSourceName, type LearnedFood } from '@/lib/nutrition/learnedFoods';
import { log } from '@/lib/observability/log';
import { prisma } from '@/lib/prisma';
import { loggedOrder } from '@/lib/meal-rows';

// Corrected foods are stored as hidden (non-favorite) reusable meals with one item, the same way custom
// foods are. That keeps them inside the account export, account deletion and guest-to-account move with
// no new table. The marker below keeps them out of the favorites and custom food lists.
export const learnedFoodPrefix = 'Learned food:';
const maxLearnedFoods = 60;

function rawTextForKey(matchKey: string) {
  return `${learnedFoodPrefix} ${matchKey}`;
}

type LearnedFoodRecord = {
  rawText: string | null;
  updatedAt: Date;
  items: Array<{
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
  }>;
};

export function learnedFoodFromRecord(record: LearnedFoodRecord): LearnedFood | null {
  const item = record.items[0];
  const matchKey = record.rawText?.trim().slice(learnedFoodPrefix.length).trim();
  if (!item || !matchKey) return null;
  return {
    matchKey,
    foodName: item.foodName,
    quantity: item.quantity,
    unit: item.unit,
    calories: item.calories,
    protein: item.protein,
    carbs: item.carbs,
    fat: item.fat,
    fiber: item.fiber,
    sugar: item.sugar,
    sodium: item.sodium,
    updatedAt: record.updatedAt.toISOString(),
  };
}

/** "Mom's lasagna", added by hand with its label. Chat didn't know it and asked what it was. */
export function ownFoodFromRecord(record: LearnedFoodRecord): LearnedFood | null {
  const item = record.items[0];
  const food = item && learnedFoodFromRecord({ ...record, rawText: `${learnedFoodPrefix} ${learnedFoodMatchKey(item.foodName)}` });
  return food ? { ...food, own: true } : null;
}

export async function getLearnedFoods(userId: string | null | undefined): Promise<LearnedFood[]> {
  if (!userId || !hasDatabaseConnectionString()) return [];
  try {
    const records = await prisma.reusableMeal.findMany({
      where: { userId, isFavorite: false, rawText: { startsWith: learnedFoodPrefix } },
      include: { items: loggedOrder },
      orderBy: { updatedAt: 'desc' },
      take: maxLearnedFoods,
    });
    const added = await prisma.reusableMeal.findMany({
      where: { userId, rawText: { startsWith: customFoodPrefix } },
      include: { items: loggedOrder },
      orderBy: { updatedAt: 'desc' },
      take: maxLearnedFoods,
    });
    return [...records.map(learnedFoodFromRecord), ...added.map(ownFoodFromRecord)].filter((food): food is LearnedFood => Boolean(food));
  } catch (error) {
    // Logging still works from the databases if remembered foods can't load.
    log.warn('learned_foods.load_failed', { error: error instanceof Error ? error.name : 'unknown' });
    return [];
  }
}

/**
 * Remembers the foods a person corrected in a meal edit. Runs after the edit is saved and never fails
 * the edit: a missed memory only means the next log uses the normal lookup.
 */
export async function rememberFoodCorrections(args: {
  userId: string;
  mealType: 'BREAKFAST' | 'LUNCH' | 'DINNER' | 'SNACK';
  before: ParsedFoodItem[];
  after: ParsedFoodItem[];
}) {
  const learned = learnedFoodsFromMealEdit(args.before, args.after);
  if (!learned.length) return [];

  try {
    for (const food of learned) await saveLearnedFood(args.userId, args.mealType, food, 'Saved from your correction');
    log.info('learned_foods.saved', { count: learned.length });
    return learned;
  } catch (error) {
    log.warn('learned_foods.save_failed', { error: error instanceof Error ? error.name : 'unknown' });
    return [];
  }
}

/**
 * Remembers the food a person picked when the app asked which one they meant ("I'm not sure that's the
 * right quarter pounder"). The caller has already checked it is a plausible database record of the same
 * kind of food. Never throws: a missed memory only means the next log asks again.
 */
export async function rememberFoodChoice(args: { userId: string; mealType: 'BREAKFAST' | 'LUNCH' | 'DINNER' | 'SNACK'; food: LearnedFood }) {
  try {
    await saveLearnedFood(args.userId, args.mealType, args.food, 'Saved from your answer');
    log.info('learned_foods.choice_saved', { count: 1 });
    return true;
  } catch (error) {
    log.warn('learned_foods.save_failed', { error: error instanceof Error ? error.name : 'unknown' });
    return false;
  }
}

async function saveLearnedFood(userId: string, mealType: 'BREAKFAST' | 'LUNCH' | 'DINNER' | 'SNACK', food: LearnedFood, notes: string) {
  const rawText = rawTextForKey(food.matchKey);
  const item = {
    foodName: food.foodName,
    quantity: food.quantity,
    unit: food.unit,
    calories: food.calories,
    protein: food.protein,
    carbs: food.carbs,
    fat: food.fat,
    fiber: food.fiber,
    sugar: food.sugar,
    sodium: food.sodium,
    notes,
    isTrusted: true,
    sourceType: 'GENERIC_REFERENCE' as const,
    sourceName: learnedFoodSourceName,
  };
  const existing = await prisma.reusableMeal.findFirst({
    where: { userId, isFavorite: false, rawText },
    select: { id: true },
  });
  if (existing) {
    await prisma.reusableMeal.update({
      where: { id: existing.id },
      data: { title: food.foodName, items: { deleteMany: {}, create: [item] } },
    });
    return;
  }
  await prisma.reusableMeal.create({
    data: { userId, title: food.foodName, rawText, mealType, confidenceScore: 1, isFavorite: false, items: { create: [item] } },
  });
}
