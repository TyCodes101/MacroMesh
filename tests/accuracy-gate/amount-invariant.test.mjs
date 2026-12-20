import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { chat, offline, search } from '../utils/zeroWrongOffline.mjs';
import portionReferences from '@/data/portion-references.json';
import catalog from '@/data/nutrition-catalog.json';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const baselinePath = 'tests/fixtures/amount-invariant-baseline.json';
const measured = { g: 1, oz: 28.349523125, lb: 453.59237, kg: 1000 };
const measure = [
  {text:'73 g', unit:'g', quantity:73},
  {text:'2½oz', unit:'oz', quantity:2.5},
  {text:'0.2 lb', unit:'lb', quantity:0.2},
  {text:'1 1/2 cups', unit:'cup', quantity:1.5},
  {text:'1½ tablespoons', unit:'tbsp', quantity:1.5},
  {text:'half a teaspoon', unit:'tsp', quantity:0.5},
  {text:'two slices', unit:'slice', quantity:2},
  {text:'a dozen pieces', unit:'piece', quantity:12},
];
const count = [
  {text:'3', quantity:3}, {text:'two', quantity:2}, {text:'a couple of', quantity:2},
  {text:'a dozen', quantity:12}, {text:'one', quantity:1},
];
const whole = [0, 1, 2, 5, 6, 7, 8, 13, 15, 20, 22, 23, 24, 25, 27, 28, 33, 35, 37, 38];
const dishes = [17, 39, 49, 90, 94, 96, 140, 147, 212, 358];
const brand = catalog.foods.filter(row => row.id.startsWith('snack_')).slice(0, 15);
const chains = new Set(catalog.sources.filter(source => source.sourceType === 'OFFICIAL_RESTAURANT').map(source => source.id));
const restaurants = catalog.foods.filter(row => chains.has(row.sourceId) && row.servingQuantity === 1).slice(0, 15);
const compose = (amount, name) => `${amount} ${name}`;

function referenceCase(index, position) {
  const row = portionReferences[index];
  // Rotate through amount forms, retaining household forms only where USDA has a weight.
  const compatible = measure.filter(form => measured[form.unit] || row.grams[form.unit]);
  const form = compatible[position % compatible.length];
  const grams = form.quantity * (measured[form.unit] ?? row.grams[form.unit]);
  return { ...form, id: String(row.fdcId), name: row.name, text: compose(form.text, row.name), grams };
}

function catalogCase(row, position) {
  const form = count[position % count.length];
  const name = row.canonicalName;
  const quantity = form.quantity;
  const unit = row.servingUnit;
  const drink = /^(tall|grande|venti)$/.test(unit) && name.toLowerCase().endsWith(' ' + unit);
  const rendered = drink ? `${unit} ${name.slice(0, -unit.length - 1)}${quantity > 1 ? 's' : ''}`
    : unit === 'serving' ? `${quantity === 1 ? 'serving' : 'servings'} of ${name}`
    : new RegExp(`\\b${unit}(?:s|es)?$`, 'i').test(name) ? name.replace(/s?$/, quantity > 1 ? 's' : '')
      : `${unit}${quantity > 1 ? 's' : ''} of ${name}`;
  const text = compose(form.text, rendered);
  return { id:row.id, name, text, quantity, unit,
    grams: row.servingGrams ? row.servingGrams * quantity / row.servingQuantity : null };
}

const cases = [
  ...[...whole, ...dishes].map(referenceCase),
  ...brand.map(catalogCase), ...restaurants.map(catalogCase),
];
const compact = name => name.toLowerCase().replace(/[^a-z0-9]+/g, '').replace(/s$/, '');
const trusted = item => item.confidence_label === 'Verified' || item.confidence_label === 'Matched';

function amountOk(item, target) {
  if (compact(item.unit) === compact(target.unit) && Math.abs(item.quantity-target.quantity) < 0.002) return true;
  const grams = item.normalizedGrams ?? item.quantity * (measured[item.unit] ?? NaN);
  return target.grams != null && Math.abs(target.grams - grams) <= Math.max(1, target.grams * 0.02);
}

function issues(result, target) {
  const chosen = result.items.find(item => (item.catalog_food_id ?? item.sourceId) === target.id || compact(item.food_name) === compact(target.name));
  const wrongTrusted = result.items.some(item => trusted(item) && (item !== chosen || !amountOk(item, target)));
  if (wrongTrusted) return 'trusted-mismatch';
  if (result.asked || chosen?.confidence_label === 'Needs Review') return null;
  if (!chosen) return 'missing-identity';
  if (result.items.length !== 1) return 'extra-food';
  return amountOk(chosen, target) ? null : 'silent-amount-change';
}

it('ratchets stated portion handling across fresh chat, additions and food search', async () => {
  expect(cases).toHaveLength(60);
  offline();
  const failures = [];
  const details = [];
  const companion = '137g raw apricot';
  for (const [i, target] of cases.entries()) {
    const [initial] = await chat([{ text: target.text }]);
    const [before, added] = await chat([{ text: companion }, { text: `add ${target.text}` }]);
    const originalIDs = new Set(before.items.map(item => item.catalog_food_id ?? item.sourceId ?? item.food_name));
    const matchingAfter = added.items.filter(item => originalIDs.has(item.catalog_food_id ?? item.sourceId ?? item.food_name));
    if (before.items.some(item => Math.abs(item.calories - (matchingAfter.find(after => after.food_name === item.food_name)?.calories ?? NaN)) > 0
        || !matchingAfter.some(after => after.food_name === item.food_name && after.quantity === item.quantity && after.unit === item.unit))) {
      failures.push(`${i + 1}:add:changed-companion`);
    }
    const follow = {...added, items:added.items.filter(item => !originalIDs.has(item.catalog_food_id ?? item.sourceId ?? item.food_name))};
    for (const [surface, result] of [['chat', initial], ['add', follow], ['search', await search(target.text)]]) {
      const issue = issues(result, target);
      if (issue) {
        failures.push(`${i + 1}:${surface}:${issue}`);
        if (issue === 'trusted-mismatch') details.push({ target, surface, items: result.items });
      }
    }
  }
  const evidence = process.env.MM_AMOUNT_MATRIX_EVIDENCE;
  if (evidence) writeFileSync(evidence, JSON.stringify({ cases, failures, details }), {flag:'wx'});
  const known = new Set(read(baselinePath));
  expect(failures.filter(failure => !known.has(failure))).toEqual([]);
}, 60_000);
