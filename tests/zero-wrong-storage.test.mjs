import { it, expect, vi } from 'vitest';
import { appendFileSync, readFileSync, existsSync } from 'node:fs';
import { getCatalogFoods, scaleCatalogFood } from '@/lib/nutrition/catalog';
import { learnedFoodsFromMealEdit } from '@/lib/nutrition/learnedFoods';
import { wrongFoodOracle } from '@/lib/nutrition/trust/wrongFoodOracle';
import { GET as history, POST as save } from '@/app/api/meals/route';
import { PATCH as edit } from '@/app/api/meals/[mealId]/route';
import { POST as favorite } from '@/app/api/reusable-meals/route';
import { POST as copy } from '@/app/api/meals/copy-yesterday/route';
import { POST as repeat } from '@/app/api/reusable-meals/[reusableMealId]/repeat/route';
import { finalizeFoodItem } from '@/lib/nutrition/trust/finalize';
import { POST as custom } from '@/app/api/custom-foods/route';

const store = vi.hoisted(() => {
  const stamp = new Date('2026-12-18T12:00:00Z');
  function record({ data }) {
    return {
      ...data,
      id: 'fixture',
      createdAt: stamp,
      updatedAt: stamp,
      items: data.items.create.map((item, index) => ({
        ...item,
        id: String(index),
        createdAt: stamp,
        updatedAt: stamp,
      })),
    };
  }
  let meal, template;
  const write = async (arg) => (meal = record(arg));
  const db = {
    stored: () => meal,
    favorite: () => template,
    $transaction: (fn) => fn(db),
    $connect: async () => {},
    meal: {
      create: write,
      update: write,
      findFirst: async ({ where }) => (where.id ? meal : null),
      findMany: async () => (meal ? [meal] : []),
    },
    dailyLog: { upsert: async () => ({}) },
    reusableMeal: { create: async (arg) => (template = record(arg)), findFirst: async ({ where }) => where.id ? template : null, findMany: async () => [] },
    catalogFood: { findMany: async ({ where }) => where.id.in.map((id) => ({ id })) },
    appEvent: { createMany: async () => ({ count: 0 }) },
  };
  return db;
});
vi.mock('@/lib/prisma', () => ({ prisma: store }));
vi.mock('@/lib/current-user', () => ({
  hasDatabaseConnectionString: () => true,
  getCurrentUserWithProfile: async () => ({ id: 'test', profile: { dailyCalorieGoal: 2200, proteinGoal: 160 } }),
}));
vi.mock('@/lib/rate-limit/route', () => ({ guardRoute: async () => null, aiLogIdentity: () => null }));
function view(items) {
  return items.map((a) => ({
    name: a.food_name,
    label: a.confidence_label,
    kcal: a.calories,
    quantity: a.quantity,
    unit: a.unit,
    protein: a.protein,
    carbs: a.carbs,
    fat: a.fat,
    source: a.source_type,
    receipt: a.catalog_food_id ?? null,
  }));
}
async function body(res) {
  if (!res.ok) throw Error('Unexpected status ' + res.status);
  return res.json();
}
function request(payload, method = 'POST') {
  return new Request('http://localhost/api/meals', {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
}
async function probe(f, amount) {
  const first = scaleCatalogFood(f, amount, 'g');
  const second = scaleCatalogFood(f, amount / 2, 'g');
  const data = {
    meal_type: 'lunch',
    raw_text: amount + ' g ' + f.canonicalName,
    confidence_score: 0.9,
    date: '2026-12-18',
    items: [first],
  };
  const saved = await body(await save(request(data)));
  const revision = { ...data, items: [second] };
  const updated = await body(
    await edit(request(revision, 'PATCH'), { params: Promise.resolve({ mealId: saved.meal.id }) }),
  );
  const latest = (await body(await history(new Request('http://localhost/api/meals')))).meals[0];
  const reuse = (await body(await favorite(request(revision)))).favoriteMeal;
  const entry = (
    await body(
      await custom(
        request({
          name: f.canonicalName,
          servingUnit: 'g',
          servingQuantity: amount,
          calories: first.calories,
          protein: first.protein,
          carbs: first.carbs,
          fat: first.fat,
        }),
      ),
    )
  ).customFood;
  const portion = learnedFoodsFromMealEdit([first], [second]);
  const trial = { said: data.raw_text, expected: [], items: [] };
  const outcomes = {
    save: { reviewed: view([first]), saved: view(saved.meal.items) },
    history: { reviewed: view([second]), saved: view(latest.items) },
    today: { saved: [{ kcal: latest.totalCalories }], displayed: [{ kcal: updated.dashboard.totals.calories }] },
    learned: { portionOnly: true, learned: portion[0] },
    reuse: { reviewed: view([second]), saved: view(reuse.items) },
    customSummary: {
      saved: [{ name: f.canonicalName, kcal: first.calories }],
      displayed: [{ name: entry.name, kcal: entry.calories }],
    },
    custom: {
      reviewed: [{ name: f.canonicalName, kcal: first.calories }],
      saved: [{ name: entry.items[0].food_name, kcal: entry.items[0].calories }],
    },
  };
  return Object.entries(outcomes).flatMap(([route, fields]) =>
    wrongFoodOracle({ ...trial, ...fields }).map((v) => ({ route, ...v })),
  );
}
const mode = process.env.MM_STORAGE;
it('tracks save, edit, repeat, learning and daily totals with synthetic storage', async () => {
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubGlobal('fetch', async () => {
    throw Error('offline');
  });
  vi.spyOn(console, 'info').mockImplementation(() => {});
  const foods = getCatalogFoods().filter((f) => f.servingGrams > 0 && f.calories > 0);
  const log = 'tmp/hunt-' + mode + '.jsonl';
  const start = mode && existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').length : 0;
  for (let i = start; i < (mode ? Number(process.env.MM_COUNT ?? 20000) : 1); i++) {
    const f = foods[i % foods.length],
      amount = 10 + Math.floor(i / foods.length);
    const results = [];
    for (const disabled of ['0', '1']) {
      vi.stubEnv('AI_DISABLED', disabled);
      results.push(await probe(f, amount));
    }
    if (mode) appendFileSync(log, JSON.stringify({ id: i, food: f.id, amount, results }) + '\n');
    else expect(results[0]).toEqual(results[1]);
  }
}, 86400000);


it.each(['history', 'favorite', 'copy-yesterday', 'repeat'])('preserves a reviewed label through %s', async path => {
  vi.stubEnv('OPENAI_API_KEY', '');
  const food = getCatalogFoods().find(f => f.calories > 0 && f.servingGrams > 0);
  const item = scaleCatalogFood(food, food.servingQuantity, food.servingUnit);
  const reviewed = finalizeFoodItem({ ...item, calories: item.calories + 90 });
  expect(reviewed.confidence_label).toBe('Needs Review');
  const payload = { meal_type: 'lunch', confidence_score: 0.8, raw_text: food.canonicalName, items: [reviewed] };
  const saved = await body(await save(request(payload)));
  expect(view(saved.meal.items)).toEqual(view([reviewed]));
  expect(store.stored().items[0].notes).toContain('confidence=Needs Review');
  if (path === 'favorite' || path === 'repeat') {
    const result = await body(await favorite(request(payload)));
    expect(store.favorite().items[0].notes).toContain('confidence=Needs Review');
    expect(view(result.favoriteMeal.items)).toEqual(view([reviewed]));
    if (path === 'repeat') {
      const repeated = await body(await repeat(request({}), { params: Promise.resolve({ reusableMealId: 'fixture' }) }));
      expect(view(repeated.review.items)).toEqual(view([reviewed]));
    }
  }
  if (path === 'copy-yesterday') {
    const today = vi.spyOn(store.meal, 'findMany').mockResolvedValueOnce([]);
    try {
      expect((await body(await copy(request({})))).copied).toBe(true);
      expect(store.stored().items[0].notes).toContain('confidence=Needs Review');
    } finally {
      today.mockRestore();
    }
  }
  const latest = (await body(await history(new Request('http://localhost/api/meals')))).meals[0];
  expect(view(latest.items)).toEqual(view([reviewed]));
});
