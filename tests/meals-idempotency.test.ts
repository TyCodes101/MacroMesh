import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';

import type { ParsedFoodItem } from '@/lib/ai/types';
import { DuplicateMealSaveError, saveConfirmedMeal } from '@/lib/meals';

const mocks = vi.hoisted(() => {
  const tx = {
    mealDraft: { findFirst: vi.fn(), deleteMany: vi.fn() },
    meal: {
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    reusableMeal: {
      updateMany: vi.fn(),
    },
  };
  return {
    tx,
    prisma: {
      $connect: vi.fn(),
      $transaction: vi.fn(async (callback: (txArg: typeof tx) => Promise<unknown>) => callback(tx)),
      meal: {
        findFirst: vi.fn(),
      },
    },
    getCurrentUserWithProfile: vi.fn(),
    getPersistableCatalogFoodIds: vi.fn(),
    upsertDailyLogForDate: vi.fn(),
  };
});

vi.mock('@/lib/prisma', () => ({ prisma: mocks.prisma }));
vi.mock('@/lib/current-user', () => ({ getCurrentUserWithProfile: mocks.getCurrentUserWithProfile }));
vi.mock('@/lib/catalog-persistence', () => ({ getPersistableCatalogFoodIds: mocks.getPersistableCatalogFoodIds }));
vi.mock('@/lib/dashboard', () => ({ upsertDailyLogForDate: mocks.upsertDailyLogForDate }));

function foodItem(overrides?: Partial<ParsedFoodItem>): ParsedFoodItem {
  return {
    food_name: 'McDouble',
    quantity: 1,
    unit: 'burger',
    calories: 390,
    protein: 22,
    carbs: 33,
    fat: 19,
    fiber: 2,
    sugar: 7,
    sodium: 850,
    notes: 'Official item.',
    is_trusted: true,
    source_type: 'OFFICIAL_RESTAURANT',
    source_name: "McDonald's official nutrition",
    confidence_label: 'Verified',
    matched_query: "McDonald's McDouble",
    original_user_text: 'McDouble no cheese',
    provider_used: 'local-verified-catalog',
    used_ai_fallback: false,
    catalog_food_id: null,
    ...overrides,
  };
}

const payload = {
  meal_type: 'lunch' as const,
  confidence_score: 0.95,
  raw_text: 'McDouble no cheese',
  pending_meal_id: 'pending-abc',
  pending_meal_version: 2,
  idempotency_key: 'pending-abc:v2',
  items: [foodItem()],
};

function uniqueIdempotencyConstraintError() {
  return new Prisma.PrismaClientKnownRequestError('Unique constraint failed on the fields: (`userId`,`idempotencyKey`)', {
    code: 'P2002',
    clientVersion: 'unit-test',
    meta: { target: ['userId', 'idempotencyKey'] },
  });
}

describe('saveConfirmedMeal idempotency', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getCurrentUserWithProfile.mockResolvedValue({ id: 'user-1' });
    mocks.getPersistableCatalogFoodIds.mockResolvedValue(new Set());
    mocks.tx.meal.findFirst.mockResolvedValue(null);
    mocks.tx.meal.create.mockResolvedValue({
      id: 'meal-new',
      totalCalories: 390,
      mealType: 'LUNCH',
      items: [{ id: 'item-1', foodName: 'McDouble', quantity: 1, unit: 'burger', calories: 390 }],
    });
  });

  it('consumes the owned draft on save and returns the same meal on retry', async () => {
    const draftId = 'opaque';
    const steps = [{ code: 'route', value: 'catalog' }];
    mocks.tx.mealDraft.findFirst.mockResolvedValueOnce({
      draftId, version: 2, payload: { items: payload.items, mealType: 'lunch', trails: [steps], question: null },
    });
    const meal = await saveConfirmedMeal({ ...payload, draftId });
    expect(mocks.tx.meal.create.mock.calls[0][0].data.decisions.create.snapshot).toMatchObject({ version: 2, items: [{ steps }] });
    expect(mocks.tx.mealDraft.deleteMany).toHaveBeenCalledWith({ where: { ownerId: 'user-1', draftId, version: 2 } });
    mocks.tx.meal.findFirst.mockResolvedValueOnce(meal);
    expect(await saveConfirmedMeal({ ...payload, draftId })).toEqual(meal);
    expect(mocks.tx.meal.update).not.toHaveBeenCalled();
    expect(mocks.tx.meal.create).toHaveBeenCalledOnce();
  });

  it('applies an edit made after a save whose reply was lost', async () => {
    const saved = { id: 'meal-1', mealType: 'LUNCH', date: new Date('2026-06-02'), items: [{ foodName: 'McDouble', quantity: 1, unit: 'burger', calories: 390 }] };
    mocks.tx.meal.findFirst.mockResolvedValueOnce(saved);
    mocks.prisma.meal.findFirst.mockResolvedValueOnce(saved);
    mocks.tx.meal.update.mockResolvedValueOnce({ id: 'meal-1', totalCalories: 780, items: [{}] });
    const meal = await saveConfirmedMeal({ ...payload, draftId: 'opaque', items: [foodItem({ quantity: 2, calories: 780 })] });
    expect(meal).toMatchObject({ id: 'meal-1', totalCalories: 780 });
    expect(mocks.tx.meal.create).not.toHaveBeenCalled();
    expect(mocks.tx.meal.update.mock.calls[0][0]).toMatchObject({ where: { id: 'meal-1' }, data: { totalCalories: 780 } });
  });

  it('rejects a duplicate idempotency key before creating another meal', async () => {
    mocks.tx.meal.findFirst.mockResolvedValueOnce({ id: 'meal-existing' });

    const promise = saveConfirmedMeal(payload);

    await expect(promise).rejects.toBeInstanceOf(DuplicateMealSaveError);
    await expect(promise).rejects.toMatchObject({ existingMealId: 'meal-existing' });
    expect(mocks.tx.meal.create).not.toHaveBeenCalled();
  });

  it('persists pending meal metadata on first save', async () => {
    await expect(saveConfirmedMeal(payload)).resolves.toMatchObject({ id: 'meal-new' });

    expect(mocks.tx.meal.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        pendingMealId: 'pending-abc',
        pendingMealVersion: 2,
        idempotencyKey: 'pending-abc:v2',
      }),
    }));
  });

  it('persists modifier truthfulness and structured candidate provenance in item notes', async () => {
    await saveConfirmedMeal({
      ...payload,
      items: [foodItem({
        requested_modifiers: ['no cheese', 'no ketchup'],
        modifier_resolution: 'unresolved',
        review_status: 'required',
        providerCandidateId: 'catalog:mcdouble',
        confidence_label: 'Needs Review',
        is_trusted: false,
      })],
    });

    const createCall = mocks.tx.meal.create.mock.calls.at(-1)?.[0];
    const storedNotes = createCall?.data?.items?.create?.[0]?.notes;
    expect(storedNotes).toContain('candidate=catalog:mcdouble');
    expect(storedNotes).toContain('modifiers=no cheese;no ketchup');
    expect(storedNotes).toContain('modifierResolution=unresolved');
    expect(storedNotes).toContain('reviewStatus=required');
  });

  it('maps a concurrent idempotency race to the existing saved meal', async () => {
    mocks.tx.meal.create.mockRejectedValueOnce(uniqueIdempotencyConstraintError());
    mocks.prisma.meal.findFirst.mockResolvedValueOnce({ id: 'meal-existing-race' });

    const promise = saveConfirmedMeal(payload);

    await expect(promise).rejects.toBeInstanceOf(DuplicateMealSaveError);
    await expect(promise).rejects.toMatchObject({ existingMealId: 'meal-existing-race' });
    expect(mocks.prisma.meal.findFirst).toHaveBeenCalledWith({
      where: {
        userId: 'user-1',
        idempotencyKey: 'pending-abc:v2',
      },
      select: { id: true },
    });
    expect(mocks.upsertDailyLogForDate).not.toHaveBeenCalled();
  });
});
