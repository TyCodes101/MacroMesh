import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ user: null as null | { id: string; profile: object }, reusableMeals: vi.fn(async () => []) }));
vi.mock('@/lib/prisma', () => ({ prisma: { $connect: vi.fn(), reusableMeal: { findMany: mocks.reusableMeals } } }));
vi.mock('@/lib/current-user', () => ({ getCurrentUserWithProfile: async () => mocks.user, hasDatabaseConnectionString: () => true }));

import { POST as addCustomFood } from '@/app/api/custom-foods/route';
import { POST as resetHistory } from '@/app/api/profile/reset/route';
import { POST as addFavorite } from '@/app/api/reusable-meals/route';
import { exportNativeAccountData } from '@/lib/account-lifecycle';
import { savedFoodItemSchema } from '@/lib/ai/foodItemContract';
import { boundedJson } from '@/lib/rate-limit/body';
import { getFavoriteMeals } from '@/lib/reusable-meals';

const post = (body: object) => new Request('http://localhost/api', { method: 'POST', body: JSON.stringify(body) });
const egg = { food_name: 'Egg', quantity: 1, unit: 'egg', calories: 70, protein: 6, carbs: 0, fat: 5, fiber: 0, sugar: 0, sodium: 0 };

beforeEach(() => { mocks.user = null; });

it('asks for a new session instead of failing when the session ended', async () => {
  const replies = [
    await addCustomFood(post({ name: 'Bar', servingQuantity: 1, servingUnit: 'bar', calories: 1, protein: 0, carbs: 0, fat: 0 })),
    await addFavorite(post({ meal_type: 'lunch', confidence_score: 0.8, items: [egg] })),
    await resetHistory(post({})),
  ];
  for (const reply of replies) {
    expect(reply.status).toBe(401);
    expect(await reply.json()).toMatchObject({ code: 'SESSION_REQUIRED' });
  }
});

it('drops half of a cut-off emoji but keeps whole ones', async () => {
  expect(await boundedJson(post({ name: 'Pizza \ud83c', note: 'Pizza 🍕' }), 1000)).toEqual({ name: 'Pizza ', note: 'Pizza 🍕' });
});

it('rejects a food whose name is only spaces', () => {
  expect(savedFoodItemSchema.safeParse({ ...egg, food_name: '   ' }).success).toBe(false);
  expect(savedFoodItemSchema.safeParse(egg).success).toBe(true);
});

it('reads foods in the order they were logged', async () => {
  mocks.user = { id: 'user-1', profile: {} };
  await getFavoriteMeals();
  expect(mocks.reusableMeals).toHaveBeenCalledWith(expect.objectContaining({
    include: { items: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
  }));
});

it('exports day totals that match the meals, not the stored daily row', async () => {
  const day = new Date('2026-12-20T00:00:00Z');
  const none = { findMany: async () => [] };
  const meal = { id: 'm', date: day, items: [], totalCalories: 300.5, totalProtein: 10, totalCarbs: 20, totalFat: 5, totalFiber: 1, totalSugar: 2, totalSodium: 3 };
  const client = {
    user: { findUnique: async () => ({ id: 'user-1', profile: null }) },
    meal: { findMany: async () => [meal, { ...meal, id: 'n' }, { ...meal, id: 'o', date: new Date('2026-12-21T00:00:00Z') }] },
    dailyLog: { findMany: async () => [{ id: 'd', date: day, calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0 }] },
    reusableMeal: none, weightEntry: none, userAuthProvider: none, nativeSession: none,
  };
  const data = await exportNativeAccountData({ accountUserId: 'user-1', client: client as never });
  expect(data!.dailyLogs[0]).toMatchObject({ calories: 601, protein: 20, sodium: 6 });
});
