import { expect, it, vi } from 'vitest';
import { getCachedFoodByBarcode } from '@/lib/nutrition/source-cache';

const { findMany } = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock('@/lib/current-user', () => ({ hasDatabaseConnectionString: () => true }));
vi.mock('@/lib/prisma', () => ({ prisma: { cachedNutritionFood: { findMany } } }));

it('rejects stale or conflicting legacy evidence without reviving an older product', async () => {
  const barcode = '012345678905';
  const fresh = { barcode, updatedAt: new Date(), name: 'Fruit bar', servingUnit: 'bar', servingQuantity: 1,
    protein: 1, carbs: 24, fat: 0, calories: 100, fiber: 2, sugar: 10, sodium: 5 };
  for (const invalid of [{ updatedAt: new Date(0) }, { barcode: '123456789012' }, { calories: 9000 }]) {
    findMany.mockResolvedValueOnce([{ ...fresh, ...invalid }, fresh]);
    expect(await getCachedFoodByBarcode(barcode)).toBeNull();
  }
  findMany.mockResolvedValueOnce([fresh]);
  expect(await getCachedFoodByBarcode(barcode)).toEqual(fresh);
});
