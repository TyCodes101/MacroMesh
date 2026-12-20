import type { Prisma } from '@prisma/client';
import { afterEach, expect, it, vi } from 'vitest';

import { GET as loadDashboard } from '@/app/api/dashboard/route';
import { POST as sendAssistantMessage } from '@/app/api/meal-assistant/route';
import { DELETE as deleteMeal, PATCH as editMeal } from '@/app/api/meals/[mealId]/route';
import { GET as loadMealHistory, POST as saveMeal } from '@/app/api/meals/route';
import { buildInitialAssistantState } from '@/components/meal-logger/logger-helpers';
import type { MealAssistantResponse, MealAssistantState } from '@/lib/ai/mealAssistantSchema';
import type { mapMealForNative } from '@/lib/native-meals';
import { getLoggerDraft } from '@/lib/reusable-meals';
import { resolveQaNutrition } from './utils/assistantQaHarness';

type StoredMeal = Prisma.MealGetPayload<{ include: { items: true } }>;
type MealWrite = Pick<StoredMeal, 'mealType' | 'date' | 'rawText' | 'notes' | 'confidenceScore'
  | 'totalCalories' | 'totalProtein' | 'totalCarbs' | 'totalFat' | 'totalFiber' | 'totalSugar' | 'totalSodium'>
  & { items: { create: Omit<StoredMeal['items'][number], 'id' | 'mealId' | 'createdAt' | 'updatedAt'>[] } };

const db = vi.hoisted(() => ({
  $connect: vi.fn(),
  $transaction: vi.fn(),
  actor: { demo: false },
  meal: { create: vi.fn(), update: vi.fn(), delete: vi.fn(), findFirst: vi.fn(), findMany: vi.fn() },
  dailyLog: { upsert: vi.fn() },
  reusableMeal: { findMany: vi.fn(() => []), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
  catalogFood: { findMany: vi.fn(() => []) },
}));

vi.mock('@/lib/prisma', () => ({ prisma: db }));
vi.mock('@/lib/current-user', () => ({
  hasDatabaseConnectionString: () => true,
  getCurrentUserWithProfile: async () => ({
    id: 'flow-user',
    name: 'Test user',
    demo: db.actor.demo,
    email: db.actor.demo ? null : 'flow-user@example.test',
    profile: { dailyCalorieGoal: 2200, proteinGoal: 160 },
  }),
}));
vi.mock('@/lib/rate-limit/route', () => ({ guardRoute: async () => null, aiLogIdentity: () => 'flow-user' }));
vi.mock('@/lib/ai/runMealAssistant', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/runMealAssistant')>();
  return {
    ...actual,
    runMealAssistant: (...[input, dependencies]: Parameters<typeof actual.runMealAssistant>) =>
      actual.runMealAssistant(input, { ...dependencies, resolveItemNutrition: resolveQaNutrition }),
  };
});

const day = '2026-12-12';
const timestamp = new Date(`${day}T12:00:00Z`);
const foodDescription = '2 rice cakes with peanut butter and blueberries';

afterEach(() => vi.unstubAllEnvs());

function jsonRequest(path: string, method: 'POST' | 'PATCH', body: object) {
  return new Request(`https://app.test${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function assistantTurn(message: string, state: MealAssistantState): Promise<MealAssistantResponse> {
  const response = await sendAssistantMessage(jsonRequest('/api/meal-assistant', 'POST', { message, state }));
  expect(response.status).toBe(200);
  return response.json();
}

function mockMealPersistence() {
  const meals = new Map<string, StoredMeal>();

  function writeMeal(base: Pick<StoredMeal, 'id' | 'userId' | 'idempotencyKey' | 'pendingMealId' | 'pendingMealVersion'>, data: MealWrite) {
    const { items, ...fields } = data;
    const meal = {
      ...fields,
      ...base,
      createdAt: timestamp,
      updatedAt: timestamp,
      items: items.create.map((item, index) => ({
        ...item,
        id: `${base.id}-item-${index}`,
        mealId: base.id,
        createdAt: timestamp,
        updatedAt: timestamp,
      })),
    };
    meals.set(meal.id, meal);
    return meal;
  }

  db.$transaction.mockImplementation((callback: (transaction: typeof db) => unknown) => callback(db));
  db.meal.create.mockImplementation(({ data }: { data: MealWrite & Pick<StoredMeal, 'userId' | 'idempotencyKey' | 'pendingMealId' | 'pendingMealVersion'> }) =>
    writeMeal({ id: `meal-${meals.size + 1}`, userId: data.userId, idempotencyKey: data.idempotencyKey,
      pendingMealId: data.pendingMealId, pendingMealVersion: data.pendingMealVersion }, data));
  db.meal.update.mockImplementation(({ where, data }: { where: { id: string }; data: MealWrite }) => {
    const meal = meals.get(where.id);
    if (!meal) throw new Error('No matching meal in test storage');
    const { id, userId, idempotencyKey, pendingMealId, pendingMealVersion } = meal;
    return writeMeal({ id, userId, idempotencyKey, pendingMealId, pendingMealVersion }, data);
  });
  db.meal.findFirst.mockImplementation(({ where }: { where: Partial<Pick<StoredMeal, 'id' | 'userId' | 'idempotencyKey'>> }) =>
    [...meals.values()].find((meal) =>
      meal.userId === where.userId
      && (where.id === undefined || meal.id === where.id)
      && (where.idempotencyKey === undefined || meal.idempotencyKey === where.idempotencyKey)) ?? null);
  db.meal.findMany.mockImplementation(({ where }: { where: { userId: string; date?: { gte: Date; lt: Date } } }) =>
    [...meals.values()].filter((meal) =>
      meal.userId === where.userId && (!where.date || (meal.date >= where.date.gte && meal.date < where.date.lt))));
  db.meal.delete.mockImplementation(({ where }: { where: { id: string } }) => {
    if (!meals.delete(where.id)) throw new Error('No matching meal in test storage');
  });
}

it.each([false, true])('reviews, saves, retries, edits and deletes a three-food meal (guest: %s)', async demo => {
  vi.clearAllMocks();
  db.actor.demo = demo;
  vi.stubEnv('OPENAI_API_KEY', '');
  mockMealPersistence();

  const review = await assistantTurn(foodDescription, buildInitialAssistantState({ mealType: 'snack' }));
  expect(review.next_state.saved).toBe(false);
  expect(review.meal.items).toEqual(expect.arrayContaining([
    expect.objectContaining({ food_name: expect.stringMatching(/^rice cakes?$/i), quantity: 2 }),
    expect.objectContaining({ food_name: expect.stringMatching(/peanut butter/i) }),
    expect.objectContaining({ food_name: expect.stringMatching(/blueberries/i) }),
  ]));
  expect(db.meal.create).not.toHaveBeenCalled();

  const payload = {
    meal_type: 'snack',
    confidence_score: review.meal.confidence_score,
    raw_text: foodDescription,
    date: day,
    items: review.meal.items,
    idempotency_key: 'topped-rice-cakes',
  };
  const saved = await saveMeal(jsonRequest('/api/meals', 'POST', payload));
  expect(saved.status).toBe(200);
  const { meal: original } = await saved.json() as { meal: ReturnType<typeof mapMealForNative> };
  const retry = await saveMeal(jsonRequest('/api/meals', 'POST', payload));
  expect(retry.status).toBe(409);
  expect(await retry.json()).toMatchObject({ duplicate: true, mealId: original.id });
  expect(db.meal.create).toHaveBeenCalledOnce();
  const originalCake = original.items.find((item) => /^rice cakes?$/i.test(item.food_name));
  if (!originalCake) throw new Error('The original meal did not save the rice cakes');
  const originalToppings = original.items.filter((item) => /peanut butter|blueberries/i.test(item.food_name));
  expect(originalToppings).toHaveLength(2);

  const draft = await getLoggerDraft({ editMealId: original.id });
  expect(draft?.editingMealId).toBe(original.id);
  const correction = await assistantTurn('actually it was one rice cake', buildInitialAssistantState({ initialDraft: draft, mealType: 'snack' }));
  expect(correction.next_state.editingMealId).toBe(original.id);
  expect(correction.meal.items.find((item) => /^rice cakes?$/i.test(item.food_name))).toMatchObject({ quantity: 1 });
  expect(db.meal.update).not.toHaveBeenCalled();

  const edited = await editMeal(jsonRequest(`/api/meals/${original.id}`, 'PATCH', {
    meal_type: 'snack',
    confidence_score: correction.meal.confidence_score,
    raw_text: foodDescription,
    items: correction.meal.items,
  }), { params: Promise.resolve({ mealId: original.id }) });
  expect(edited.status).toBe(200);
  const expectedTotals = {
    calories: Math.round(originalToppings.reduce((sum, item) => sum + item.calories, originalCake.calories / 2)),
    protein: Math.round(originalToppings.reduce((sum, item) => sum + item.protein, originalCake.protein / 2)),
    carbs: Math.round(originalToppings.reduce((sum, item) => sum + item.carbs, originalCake.carbs / 2)),
    fat: Math.round(originalToppings.reduce((sum, item) => sum + item.fat, originalCake.fat / 2)),
  };
  expect(await edited.json()).toMatchObject({
    meal: { id: original.id },
    dashboard: { mealCount: 1, totals: expectedTotals, recentMeals: [{ id: original.id }] },
  });

  const history = await loadMealHistory(new Request('https://app.test/api/meals'));
  expect(history.status).toBe(200);
  const { meals } = await history.json() as { meals: ReturnType<typeof mapMealForNative>[] };
  expect(meals).toHaveLength(1);
  expect(meals[0]).toMatchObject({ id: original.id, totalCalories: expectedTotals.calories, itemCount: 3 });
  expect(meals[0].items).toEqual(expect.arrayContaining(originalToppings));
  expect(meals[0].items.find((item) => /^rice cakes?$/i.test(item.food_name))).toMatchObject({
    quantity: 1,
    unit: 'cake',
    calories: originalCake.calories / 2,
    protein: originalCake.protein / 2,
    carbs: originalCake.carbs / 2,
    fat: originalCake.fat / 2,
    source_type: originalCake.source_type,
    source_name: originalCake.source_name,
    confidence_label: originalCake.confidence_label,
  });
  expect(db.meal.create).toHaveBeenCalledTimes(1);
  expect(db.meal.update).toHaveBeenCalledTimes(1);
  const savedSnapshot = db.meal.create.mock.calls[0][0].data.decisions.create;
  const editedSnapshot = db.meal.update.mock.calls[0][0].data.decisions.create;
  expect(savedSnapshot.action).toBe('save');
  expect(editedSnapshot.action).toBe('edit');
  expect(savedSnapshot.snapshot.items).toContainEqual(expect.objectContaining({ food: originalCake.food_name, quantity: 2 }));
  expect(editedSnapshot.snapshot.items).toContainEqual(expect.objectContaining({ food: originalCake.food_name, quantity: 1 }));
  expect(db.reusableMeal.create).not.toHaveBeenCalled();
  expect(db.reusableMeal.update).not.toHaveBeenCalled();

  const dashboard = await loadDashboard(new Request(`https://app.test/api/dashboard?date=${day}`));
  expect(dashboard.status).toBe(200);
  expect(await dashboard.json()).toMatchObject({ mealCount: 1, totals: expectedTotals });
  const removed = await deleteMeal(new Request(`https://app.test/api/meals/${original.id}`, { method: 'DELETE' }),
    { params: Promise.resolve({ mealId: original.id }) });
  expect(removed.status).toBe(200);
  expect(await removed.json()).toMatchObject({ dashboard: { mealCount: 0, totals: { calories: 0 } } });
  expect(db.meal.delete).toHaveBeenCalledOnce();
});
