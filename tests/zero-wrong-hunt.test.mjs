import { it, expect, vi } from 'vitest';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { offline, chat, search, lookup } from './utils/zeroWrongOffline.mjs';
import { wrongFoodOracle } from '@/lib/nutrition/trust/wrongFoodOracle';
import { rungOf } from '@/lib/nutrition/trust/sourceLadder';
import { foods, pool, sample, scaledPanel } from './utils/zeroWrongMatrix.mjs';
import baseline from './fixtures/zero-wrong-baseline.json';

function asRow(a) {
  return {
    name: a.food_name,
    record: a.catalog_food_id ?? a.sourceId ?? undefined,
    label: a.confidence_label,
    notes: a.notes,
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
if (mode === 'gate') {
  it('rejects new critical chat errors in the seeded matrix', async () => {
    offline();
    const critical = [];
    for (let i = 0; i < 2000; i++) {
      const trial = sample((i * 7919) % 20000);
      const [answer] = await chat([trial]);
      const flags = grade('chat', trial, answer).flags.filter(([, level]) => level === 'critical');
      if (flags.length) critical.push({ text: trial.text, flags });
    }
    expect(critical).toEqual(baseline);
  }, 60000);
} else if (!mode)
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
            expected: main.expected.map((a) => ({ ...a, kcal: a.kcal / 2, grams: a.grams / 2, panel: a.panel && scaledPanel(a.panel, 0.5) })),
          });
        const answer = await chat(turns);
        const rows = answer.map((a, j) => grade(j ? 'edit' : 'chat', turns[j], a));
        rows.push(grade('parse', main, await parse(main.text)), grade('search', main, await search(main.text)));
        const f = foods[i % foods.length];
        const single = {
          text: f.canonicalName,
          expected: [{ name: f.canonicalName, kcal: f.calories, panel: scaledPanel(f, 1), tolerance: 0.05 }],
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
