import { it, vi, expect } from 'vitest';
import { offline } from './utils/zeroWrongOffline.mjs';
import { getCatalogFoods, scaleCatalogFood } from '@/lib/nutrition/catalog';
import { wrongFoodOracle } from '@/lib/nutrition/trust/wrongFoodOracle';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { POST } from '@/app/api/food-intelligence/revalidate/route';

const mode = process.env.MM_REVALIDATE;
it('revalidates prior reviews without a provider', async () => {
  offline();
  const foods = getCatalogFoods().filter((f) => f.servingGrams > 0 && f.calories > 0);
  const log = 'tmp/hunt-' + mode + '.jsonl';
  const start = mode && existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').length : 0;
  for (let i = start; i < (mode ? 20000 : 1); i++) {
    const f = foods[i % foods.length],
      amount = 10 + Math.floor(i / foods.length);
    const first = scaleCatalogFood(f, amount, 'g');
    const results = [];
    for (const disabled of ['0', '1']) {
      vi.stubEnv('AI_DISABLED', disabled);
      const response = await POST(
        new Request('http://localhost/api/food-intelligence/revalidate', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ items: [first], origin: i % 2 ? 'favorite' : 'history', mealType: 'lunch' }),
        }),
      );
      if (!response.ok) throw Error('Revalidation status ' + response.status);
      const body = await response.json();
      const flags = wrongFoodOracle({
        said: amount + ' g ' + f.canonicalName,
        expected: [
          { name: f.canonicalName, aliases: f.aliases, grams: amount, kcal: first.calories, tolerance: 0.15 },
        ],
        items: body.items.map((a) => ({
          name: a.food_name,
          label: a.confidence_label,
          quantity: a.quantity,
          unit: a.unit,
          grams: a.normalizedGrams,
          kcal: a.calories,
        })),
      });
      results.push(flags.map((v) => ({ ...v, route: 'revalidate' })));
    }
    if (mode) appendFileSync(log, JSON.stringify({ id: i, food: f.id, amount, results }) + '\n');
    else expect(results[0]).toEqual(results[1]);
  }
}, 86400000);
