import { expect, it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { offline, chat, search } from './utils/zeroWrongOffline.mjs';
import { referenceRangeMiss } from '@/lib/nutrition/trust/referenceRanges';
import catalog from '@/data/nutrition-catalog.json';
import menu from '@/data/menu-portions.json';
import portions from '@/data/portion-references.json';
import snacks from '@/data/snack-variants.json';
import pizza from '@/data/dominos-us.json';
import restaurants from '@/data/restaurant-ingest/sources.json';
import sr from '@/data/sr-index.json';

const key = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
function audit() {
  const rows = [];
  function check(id, name, n, grams, receipt) {
    const { calories, protein, carbs, fat } = n;
    const issues = [];
    if (!receipt) issues.push('receipt');
    if (!(grams > 0)) issues.push('grams');
    if (
      ![calories, protein, carbs, fat].every(Number.isFinite) ||
      Math.abs(4 * (protein + carbs) + 9 * fat - calories) > calories * 0.15
    )
      issues.push('macros');
    if (referenceRangeMiss({ food_name: name, calories, normalizedGrams: grams }, name)) issues.push('range');
    rows.push({ id, name, issues });
  }
  for (const f of catalog.foods) {
    const source = catalog.sources.find((s) => s.id === f.sourceId);
    check('catalog/' + f.id, f.canonicalName, f, f.servingGrams, source?.citation);
  }
  for (const [id, f] of Object.entries(menu))
    check('menu/' + id, f.name, f, Number(f.basis?.match(/(\d+(?:\.\d+)?)\s*g\b/i)?.[1]), f.url);
  for (const [i, f] of portions.entries())
    check('portion/' + i, f.name, f.per100g, Math.max(...Object.values(f.grams ?? {})), f.fdcId);
  for (const [id, f] of Object.entries(pizza.rows))
    for (const [kind, n] of Object.entries(f)) {
      if (!Array.isArray(n)) continue;
      const [grams, calories, protein, carbs, fat] = n;
      check('pizza/' + id + '/' + kind, id, { calories, protein, carbs, fat }, grams, pizza.guide);
    }
  for (const s of restaurants.sources) rows.push({ id: 'restaurant/' + s.id, issues: s.url ? [] : ['receipt'] });
  for (const [i, f] of snacks.families.entries())
    rows.push({ id: 'vocabulary/' + i, issues: f.choices?.length ? [] : ['choices'] });
  return rows;
}
const mode = process.env.MM_DIFF;
it('checks local reference evidence', async () => {
  const rows = audit();
  expect(rows.length).toBeGreaterThan(catalog.foods.length);
  if (!mode) return;
  offline();
  const records = new Map();
  function add(name, src, kcal) {
    if (!records.has(key(name))) records.set(key(name), new Map());
    records.get(key(name)).set(src, kcal);
  }
  for (const f of catalog.foods)
    if (f.servingGrams > 0) add(f.canonicalName, 'catalog/' + f.id, (f.calories * 100) / f.servingGrams);
  for (const f of [...sr, ...portions]) add(f.name, 'usda/' + f.fdcId, f.per100g.calories);
  for (const [name, values] of records) {
    const text = '100 g ' + name;
    for (const [path, answer] of [
      ['search', await search(text)],
      ['chat', (await chat([{ text }]))[0]],
    ]) {
      const a = answer.items[0];
      if (a && key(a.food_name) === name && (a.normalizedGrams === 100 || (a.quantity === 100 && a.unit === 'g')))
        values.set(path, a.calories);
    }
    const entries = [...values];
    for (let i = 0; i < entries.length; i++)
      for (const [source, kcal] of entries.slice(i + 1)) {
        const [other, energy] = entries[i];
        rows.push({
          id: name + '/' + other + '/' + source,
          energy,
          kcal,
          issues: Math.max(kcal, energy) > 1.25 * Math.min(kcal, energy) ? ['spread'] : [],
        });
      }
  }
  writeFileSync('tmp/hunt-' + mode + '.jsonl', rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
}, 1800000);
