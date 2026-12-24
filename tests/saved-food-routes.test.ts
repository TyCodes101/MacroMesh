import { Prisma } from '@prisma/client';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  reusableMeal: { findFirst: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() },
  meal: { findMany: vi.fn() },
  transaction: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({ prisma: { $connect: vi.fn(), $transaction: mocks.transaction, reusableMeal: mocks.reusableMeal, meal: mocks.meal } }));
vi.mock('@/lib/current-user', () => ({
  getCurrentUserWithProfile: async () => ({ id: 'user-1', profile: {} }),
  hasDatabaseConnectionString: () => true,
}));

import { DELETE as deleteCustomFood } from '@/app/api/custom-foods/[customFoodId]/route';
import { POST as copyYesterday } from '@/app/api/meals/copy-yesterday/route';
import { POST as repeatFavorite } from '@/app/api/reusable-meals/[reusableMealId]/repeat/route';
import { DELETE as deleteFavorite } from '@/app/api/reusable-meals/[reusableMealId]/route';
import { GET as savedMeals } from '@/app/api/reusable-meals/route';
import { boundedJson } from '@/lib/rate-limit/body';
import { getFavoriteMeals } from '@/lib/reusable-meals';

const request = (method = 'POST') => new Request('http://localhost/api', { method });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.reusableMeal.findFirst.mockResolvedValue(null);
  mocks.reusableMeal.findMany.mockResolvedValue([]);
});

it('answers 404 for a favorite or custom food that is already gone', async () => {
  const favorite = { params: Promise.resolve({ reusableMealId: 'gone' }) };
  expect((await deleteFavorite(request('DELETE'), favorite)).status).toBe(404);
  expect((await repeatFavorite(request(), favorite)).status).toBe(404);
  expect((await deleteCustomFood(request('DELETE'), { params: Promise.resolve({ customFoodId: 'gone' }) })).status).toBe(404);
});

it('leaves custom foods out before the limit, so they cannot crowd out favorites', async () => {
  await getFavoriteMeals();
  expect(mocks.reusableMeal.findMany.mock.calls[0][0]).toMatchObject({
    where: { OR: [{ rawText: null }, { rawText: { not: { startsWith: 'Custom food:' } } }] },
    orderBy: [{ lastUsedAt: { sort: 'desc', nulls: 'last' } }, { updatedAt: 'desc' }],
  });
});

it('reports a failed read of saved meals instead of an empty list', async () => {
  mocks.reusableMeal.findMany.mockRejectedValueOnce(new Error('database down'));
  mocks.meal.findMany.mockResolvedValue([]);
  expect((await savedMeals()).status).toBe(503);
});

it('treats a second copy-yesterday tap as already copied', async () => {
  const meal = { id: 'meal-1', mealType: 'LUNCH', rawText: 'eggs', notes: null, items: [] };
  mocks.meal.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([meal]);
  const create = vi.fn().mockRejectedValue(new Prisma.PrismaClientKnownRequestError('duplicate', { code: 'P2002', clientVersion: 'test' }));
  mocks.transaction.mockImplementationOnce((run: (tx: unknown) => Promise<unknown>) => run({ meal: { create } }));
  const response = await copyYesterday(request());
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ copied: false, reason: 'alreadyHasMeals' });
  expect(create.mock.calls[0][0].data.idempotencyKey).toMatch(/^copy-yesterday:\d{4}-\d{2}-\d{2}:meal-1$/);
});

it('keeps one copied line on a meal that is copied day after day', async () => {
  const meal = { id: 'meal-1', mealType: 'LUNCH', rawText: 'eggs', notes: 'mine\n\nCopied from yesterday.\n\nCopied from yesterday.', items: [] };
  mocks.meal.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([meal]);
  const create = vi.fn().mockRejectedValue(new Prisma.PrismaClientKnownRequestError('duplicate', { code: 'P2002', clientVersion: 'test' }));
  mocks.transaction.mockImplementationOnce((run: (tx: unknown) => Promise<unknown>) => run({ meal: { create } }));
  await copyYesterday(request());
  expect(create.mock.calls[0][0].data.notes).toBe('mine\n\nCopied from yesterday.');
});

it('drops NUL characters anywhere in a request body', async () => {
  const body = JSON.stringify({ name: 'Ka\u0000le', items: [{ notes: '\u0000' }], count: 2 });
  expect(await boundedJson(new Request('http://localhost', { method: 'POST', body }), 1000))
    .toEqual({ name: 'Kale', items: [{ notes: '' }], count: 2 });
});
