import { it, expect, vi } from 'vitest';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { offline, chat, search, lookup } from './utils/zeroWrongOffline.mjs';
import { wrongFoodOracle } from '@/lib/nutrition/trust/wrongFoodOracle';
import { rungOf } from '@/lib/nutrition/trust/sourceLadder';
import { getCatalogFoods } from '@/lib/nutrition/catalog';
import sr from '@/data/sr-index.json';

const foods = getCatalogFoods().filter((f) => f.servingGrams > 0 && f.calories > 0);
const pool = [
  ...foods.map((f) => ({
    name: f.canonicalName,
    aliases: f.aliases,
    grams: f.servingGrams,
    kcal: f.calories,
    record: f.id,
  })),
  ...sr.map((f) => ({ name: f.name, aliases: f.aliases, grams: 100, kcal: f.per100g.calories })),
];
const units = [
  ['g', 1],
  ['oz', 28.3495],
  ['kg', 1000],
  ['lb', 453.592],
];
function sample(i) {
  const f = pool[(i * 313 + 37) % pool.length];
  const [unit, weight] = units[Math.floor(i / pool.length) % 4];
  const n = [0.5, 1, 1.5, 2, 3, 4, 1.25][Math.floor(i / (4 * pool.length)) % 7];
  const qty = +((n * f.grams) / weight).toFixed(3);
  const name = i % 17 === 0 ? f.name.replace(/([a-z])([a-z])([a-z])/i, '$1$3$2') : f.name;
  const text =
    ['', 'i ate ', 'log ', 'lunch: ', 'had '][i % 5] +
    qty +
    (i % 3 ? ' ' : '') +
    unit +
    ' ' +
    name +
    ['', ' pls', ' lol', ' 🥣'][i % 4];
  return {
    text,
    expected: [
      {
        name: f.name,
        aliases: f.aliases,
        grams: qty * weight,
        kcal: (f.kcal * qty * weight) / f.grams,
        tolerance: 0.15,
      },
    ],
  };
}
function asRow(a) {
  return {
    name: a.food_name,
    label: a.confidence_label,
    quantity: a.quantity,
    unit: a.unit,
    grams: a.normalizedGrams,
    kcal: a.calories,
    protein: a.protein,
    carbs: a.carbs,
    fat: a.fat,
    source: rungOf(a),
  };
}
async function parse(text, nutritionLabel) {
  const { POST } = await import('@/app/api/ai/parse-meal/route');
  const res = await POST(
    new Request('http://localhost/api/ai/parse-meal', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, nutritionLabel }),
    }),
  );
  if (!res.ok) throw Error('parse ' + res.status);
  const body = await res.json();
  return { items: body.items ?? [], asked: !!body.needs_clarification };
}
function grade(route, trial, output) {
  const items = output.items.map(asRow);
  const flags = wrongFoodOracle({
    said: trial.text,
    expected: trial.expected,
    items,
    question: output.asked ? 'clarify' : undefined,
  });
  return {
    route,
    asked: output.asked,
    flags: flags.map((f) => [f.class, f.severity]),
    items: flags.length ? items.map((a) => [a.name, a.kcal, a.label]) : undefined,
  };
}

const mode = process.env.MM_HUNT;
if (!mode)
  it('reproduces the seeded input matrix', () => {
    expect(pool.length).toBeGreaterThan(600);
    expect(new Set(Array.from({ length: 20000 }, (_, i) => sample(i).text)).size).toBe(20000);
  });
else
  it('audits offline input routes', async () => {
    offline();
    const count = Number(process.env.MM_COUNT ?? 20000);
    const log = 'tmp/hunt-' + mode + '.jsonl';
    const done = existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').length : 0;
    const stride = Number(process.env.MM_STRIDE ?? 1);
    for (let i = done * stride + Number(process.env.MM_OFFSET ?? 0); i < count; i += stride) {
      const main = sample(i),
        results = [];
      for (const disabled of [false, true]) {
        vi.stubEnv('AI_DISABLED', disabled ? '1' : '0');
        const turns = [main];
        if (i < 3000)
          turns.push({
            text: 'actually half the meal',
            expected: main.expected.map((a) => ({ ...a, kcal: a.kcal / 2, grams: a.grams / 2 })),
          });
        const answer = await chat(turns);
        const rows = answer.map((a, j) => grade(j ? 'edit' : 'chat', turns[j], a));
        rows.push(grade('parse', main, await parse(main.text)), grade('search', main, await search(main.text)));
        const f = foods[i % foods.length];
        const single = {
          text: f.canonicalName,
          expected: [{ name: f.canonicalName, kcal: f.calories, tolerance: 0.05 }],
        };
        const { calories, protein, carbs, fat, servingQuantity, servingUnit } = f;
        rows.push(
          grade(
            'label',
            single,
            await parse(single.text, {
              name: single.text,
              calories,
              protein,
              carbs,
              fat,
              servingQuantity,
              servingUnit,
            }),
          ),
        );
        for (const route of ['menu', 'barcode'])
          rows.push(
            grade(
              route,
              single,
              await lookup({
                route,
                record: f.id,
                turns: [{ text: route === 'barcode' ? String(200000000000 + i) : single.text }],
              }),
            ),
          );
        results.push(rows);
      }
      appendFileSync(log, JSON.stringify({ id: i, text: main.text, results }) + '\n');
    }
  }, 86400000);
