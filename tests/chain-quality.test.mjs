import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const path = 'tests/fixtures/chain-quality-baseline.json';
const baseline = read(path);
const ledger = read('data/chain-receipts.json');
const catalog = read('data/nutrition-catalog.json');
const pizzas = read('data/dominos-us.json');

it('uses every published menu value at the stated serving', () => {
  for (const food of catalog.foods) {
    const receipt = ledger[food.id];
    if (!receipt) continue;
    for (const key of ['calories', 'protein', 'carbs', 'fat']) {
      const value = receipt.published[key];
      if (value != null) expect.soft(food[key], food.id + ' ' + key).toBe(value);
    }
  }
});

it('keeps US chain sources, serving sizes and macro agreement within the shrinking baseline', () => {
  const failures = [];
  function check(id, calories, protein, carbs, fat) {
    expect([calories, protein, carbs, fat].every(n => Number.isFinite(n) && n >= 0), id).toBe(true);
    const energy = 4 * protein + 4 * carbs + 9 * fat;
    if (Math.abs(calories - energy) > 0.10 * energy) failures.push(id + ':energy');
  }

  const chains = new Set(catalog.sources.filter(s => s.sourceType === 'OFFICIAL_RESTAURANT').map(s => s.id));
  const foods = catalog.foods.filter(f => chains.has(f.sourceId) || f.sourceId.endsWith('_official'));
  expect(Object.keys(ledger).sort()).toEqual(foods.map(f => f.id).sort());
  for (const food of foods) {
    const { id, servingQuantity, servingUnit } = food;
    const { checked, url, basis, published } = ledger[id];
    expect(url).toMatch(/^https:\/\/[^/]+\/.+/);
    expect(checked).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(servingQuantity).toBeGreaterThan(0);
    expect(servingUnit.trim()).not.toBe('');
    expect(basis).toBe(servingQuantity + ' ' + servingUnit);
    if (!Number.isFinite(published.calories)) failures.push(id + ':receipt');
    else if (['protein', 'carbs', 'fat'].some(key => !Number.isFinite(published[key]))) failures.push(id + ':partial');
    for (const key of ['calories', 'protein', 'carbs', 'fat']) {
      if (published[key] == null) continue;
      const tolerance = key === 'calories' ? 0.05 * published[key] : 2;
      expect(Math.abs(food[key] - published[key]), id + ' ' + key).toBeLessThanOrEqual(tolerance);
    }
    check(id, food.calories, food.protein, food.carbs, food.fat);
  }

  expect(pizzas.guide).toMatch(/^https:\/\/cache\.dominos\.com\/.+\.pdf$/);
  expect(pizzas.retrieved).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(pizzas.columns.slice(0, 5)).toEqual(['grams', 'kcal', 'protein', 'carbs', 'fat']);
  for (const [size, row] of Object.entries(pizzas.rows)) {
    expect(row.page).toBeGreaterThan(0);
    expect(row.fraction).toMatch(/^1\/[1-9]\d*$/);
    for (const [name, values] of Object.entries({ cheese: row.cheese, toppedBase: row.toppedBase, ...row.toppings })) {
      expect(values[0]).toBeGreaterThan(0);
      check(size + '/' + name, ...values.slice(1, 5));
    }
  }
  expect(failures.sort()).toEqual(baseline);
});

it('does not add baseline exceptions relative to the available parent revision', () => {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  // A shallow initial checkout may contain only this revision.
  const history = git('log', '-2', '--format=%H', '--', path).split('\n').filter(Boolean);
  if (history.length === 2) {
    const previous = JSON.parse(git('show', history[1] + ':' + path));
    expect(baseline.filter(issue => !previous.includes(issue))).toEqual([]);
  }
});
