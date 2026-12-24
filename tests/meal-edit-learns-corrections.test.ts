import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ParsedFoodItem } from '@/lib/ai/types';
import { getLearnedFoods } from '@/lib/learned-foods';
import { updateSavedMeal } from '@/lib/meals';

const mocks = vi.hoisted(() => {
  const tx = {
    meal: { update: vi.fn() },
    reusableMeal: { updateMany: vi.fn() },
  };
  return {
    tx,
    prisma: {
      $connect: vi.fn(),
      $transaction: vi.fn(async (callback: (txArg: typeof tx) => Promise<unknown>) => callback(tx)),
      meal: { findFirst: vi.fn() },
      reusableMeal: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
    },
    getCurrentUserWithProfile: vi.fn(),
    getPersistableCatalogFoodIds: vi.fn(),
    upsertDailyLogForDate: vi.fn(),
  };
});

vi.mock('@/lib/prisma', () => ({ prisma: mocks.prisma }));
vi.mock('@/lib/current-user', () => ({
  getCurrentUserWithProfile: mocks.getCurrentUserWithProfile,
  hasDatabaseConnectionString: () => true,
}));
vi.mock('@/lib/catalog-persistence', () => ({ getPersistableCatalogFoodIds: mocks.getPersistableCatalogFoodIds }));
vi.mock('@/lib/dashboard', () => ({ upsertDailyLogForDate: mocks.upsertDailyLogForDate }));

function food(name: string, calories: number, overrides: Partial<ParsedFoodItem> = {}): ParsedFoodItem {
  return {
    food_name: name,
    quantity: 1,
    unit: 'serving',
    calories,
    protein: 10,
    carbs: 40,
    fat: 5,
    fiber: 0,
    sugar: 0,
    sodium: 0,
    ...overrides,
  };
}

const mealDate = new Date('2026-12-04T00:00:00.000Z');

function storedMeal(items: Array<{ foodName: string; calories: number }>) {
  return {
    id: 'meal-1',
    date: mealDate,
    items: items.map((item) => ({ ...item, quantity: 1, unit: 'serving', protein: 10, carbs: 40, fat: 5 })),
  };
}

describe('editing a saved meal remembers corrected foods', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCurrentUserWithProfile.mockResolvedValue({ id: 'user-1', profile: null });
    mocks.getPersistableCatalogFoodIds.mockResolvedValue(new Set());
    mocks.tx.meal.update.mockImplementation(async ({ data }) => ({ id: 'meal-1', date: mealDate, totalCalories: 0, items: data.items.create }));
    mocks.prisma.reusableMeal.findFirst.mockResolvedValue(null);
  });

  it('saves a calorie correction as a hidden learned food', async () => {
    mocks.prisma.meal.findFirst.mockResolvedValue(storedMeal([{ foodName: 'Smoothie', calories: 250 }]));

    await updateSavedMeal('meal-1', {
      meal_type: 'breakfast',
      confidence_score: 0.9,
      date: mealDate.toISOString(),
      items: [food('Smoothie', 380, { protein: 30 })],
    });

    expect(mocks.tx.meal.update.mock.calls[0][0].data.decisions.create).toMatchObject({
      action: 'edit', snapshot: { version: 1, items: [{ food: 'Smoothie', calories: 380 }] },
    });
    expect(mocks.prisma.reusableMeal.create).toHaveBeenCalledTimes(1);
    const { data } = mocks.prisma.reusableMeal.create.mock.calls[0][0];
    expect(data).toMatchObject({ userId: 'user-1', rawText: 'Learned food: smoothie', isFavorite: false });
    expect(data.items.create[0]).toMatchObject({ foodName: 'Smoothie', calories: 380, protein: 30, sourceName: 'Your saved version' });
  });

  it('updates the existing learned food instead of adding another', async () => {
    mocks.prisma.meal.findFirst.mockResolvedValue(storedMeal([{ foodName: 'Smoothie', calories: 250 }]));
    mocks.prisma.reusableMeal.findFirst.mockResolvedValue({ id: 'learned-1' });

    await updateSavedMeal('meal-1', {
      meal_type: 'breakfast',
      confidence_score: 0.9,
      date: mealDate.toISOString(),
      items: [food('Smoothie', 410)],
    });

    expect(mocks.prisma.reusableMeal.create).not.toHaveBeenCalled();
    expect(mocks.prisma.reusableMeal.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'learned-1' } }));
  });

  it('does not remember a portion-only edit', async () => {
    mocks.prisma.meal.findFirst.mockResolvedValue(storedMeal([{ foodName: 'Eggs', calories: 144 }]));

    await updateSavedMeal('meal-1', {
      meal_type: 'breakfast',
      confidence_score: 0.9,
      date: mealDate.toISOString(),
      items: [food('Eggs', 288, { quantity: 2 })],
    });

    expect(mocks.prisma.reusableMeal.create).not.toHaveBeenCalled();
    expect(mocks.prisma.reusableMeal.update).not.toHaveBeenCalled();
  });

  it('keeps the edit when remembering fails', async () => {
    mocks.prisma.meal.findFirst.mockResolvedValue(storedMeal([{ foodName: 'Smoothie', calories: 250 }]));
    mocks.prisma.reusableMeal.create.mockRejectedValue(new Error('write failed'));

    const meal = await updateSavedMeal('meal-1', {
      meal_type: 'breakfast',
      confidence_score: 0.9,
      date: mealDate.toISOString(),
      items: [food('Smoothie', 380)],
    });

    expect(meal.id).toBe('meal-1');
  });

  it('loads learned foods back for logging', async () => {
    mocks.prisma.reusableMeal.findMany.mockResolvedValueOnce([{
      rawText: 'Learned food: smoothie',
      updatedAt: mealDate,
      items: [{ foodName: 'Smoothie', quantity: 1, unit: 'serving', calories: 380, protein: 30, carbs: 40, fat: 5, fiber: 0, sugar: 0, sodium: 0 }],
    }]).mockResolvedValueOnce([{
      rawText: 'Custom food: lasagna',
      updatedAt: mealDate,
      items: [{ foodName: "Mom's lasagna", quantity: 1, unit: 'piece', calories: 420, protein: 28, carbs: 38, fat: 18, fiber: 0, sugar: 0, sodium: 0 }],
    }]);

    const learned = await getLearnedFoods('user-1');
    expect(learned).toEqual([expect.objectContaining({ matchKey: 'smoothie', calories: 380 }), expect.objectContaining({ foodName: "Mom's lasagna", calories: 420, own: true })]);
    expect(mocks.prisma.reusableMeal.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'user-1', isFavorite: false, rawText: { startsWith: 'Learned food:' } },
    }));
  });
});
