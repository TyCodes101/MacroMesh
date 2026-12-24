import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createFavoriteMealTemplate } from '@/lib/reusable-meals';

type Saved = { id: string; userId: string; createdAt: Date; title: string; rawText: string; mealType: string; items: Array<{ foodName: string; quantity: number; unit: string; calories: number }> };

/** Keeps favorites in memory and filters them the way the database query does. */
const db = vi.hoisted(() => ({ rows: [] as unknown[], now: 0 }));

vi.mock('@/lib/current-user', () => ({ getCurrentUserWithProfile: async () => ({ id: 'user-1' }), hasDatabaseConnectionString: () => true }));
vi.mock('@/lib/prisma', () => {
  const rows = () => db.rows as Saved[];
  return {
    prisma: {
      $connect: async () => undefined,
      reusableMeal: {
        create: async ({ data }: { data: Omit<Saved, 'items'> & { items: { create: Saved['items'] } } }) => {
          const row = { ...data, id: `fav-${rows().length + 1}-${db.now}`, createdAt: new Date(db.now), items: data.items.create };
          rows().push(row);
          return row;
        },
        findMany: async ({ where }: { where: { userId: string; title: string; createdAt: { gte: Date; lte: Date }; id: { not: string } } }) => rows()
          .filter((row) => row.userId === where.userId && row.title === where.title && row.createdAt >= where.createdAt.gte && row.createdAt <= where.createdAt.lte && row.id !== where.id.not),
        deleteMany: async ({ where }: { where: { id: string; userId: string } }) => { db.rows = rows().filter((row) => row.id !== where.id || row.userId !== where.userId); },
      },
    },
  };
});

const food = (calories: number) => ({ food_name: 'Oatmeal', quantity: 1, unit: 'cup', calories, protein: 5, carbs: 27, fat: 3, fiber: 4, sugar: 1, sodium: 0, notes: '', is_trusted: false, source_type: 'GENERIC_REFERENCE' as const });
const save = (calories = 150) => createFavoriteMealTemplate({ meal_type: 'breakfast', confidence_score: 0.9, raw_text: 'Oatmeal', items: [food(calories)] } as never);

describe('saving a favorite twice', () => {
  beforeEach(() => { db.rows = []; db.now = Date.UTC(2026, 11, 24); });

  it('keeps one after a double tap and answers with the one it kept', async () => {
    const first = await save();
    db.now += 400;
    expect((await save()).id).toBe(first.id);
    expect(db.rows).toHaveLength(1);
  });

  it('keeps both when the food changed', async () => {
    await save();
    db.now += 400;
    await save(300);
    expect(db.rows).toHaveLength(2);
  });

  it('keeps both when they were saved a minute apart', async () => {
    await save();
    db.now += 60_000;
    await save();
    expect(db.rows).toHaveLength(2);
  });
});
