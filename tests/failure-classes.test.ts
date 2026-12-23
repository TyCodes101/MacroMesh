import { expect, it } from 'vitest';
import catalog from '@/data/nutrition-catalog.json';
import { findCatalogFoodById, scaleCatalogFood } from '@/lib/nutrition/catalog';
import { finalizeFoodItem } from '@/lib/nutrition/trust/finalize';
import { computeAmount } from '@/lib/nutrition/ir/amountMath';
import { emptyIrItem, field } from '@/lib/nutrition/ir/mealIr';

it('rejects every other official menu record at the named chain', () => {
  const official = new Set(catalog.sources.filter(x => x.sourceType === 'OFFICIAL_RESTAURANT').map(x => x.id));
  const rows = catalog.foods.filter(x => official.has(x.sourceId));
  let pairs = 0;
  const failures = [];
  for (const b of rows) {
    const item = { ...scaleCatalogFood(findCatalogFoodById(b.id)!, b.servingQuantity, b.servingUnit),
      confidence_label: 'Verified' as const, source_type: 'OFFICIAL_RESTAURANT' as const };
    for (const a of rows) {
      if (a.brand !== b.brand || a.id === b.id) continue;
      pairs++;
      if (['Verified','Matched'].includes(finalizeFoodItem(item, a.canonicalName).confidence_label)) failures.push([a.id,b.id]);
    }
  }
  expect(pairs).toBeGreaterThanOrEqual(182);
  expect(failures).toEqual([]);
  // Checks every same-chain pair, so it grows with the catalog; CI runners were taking about 6 s.
}, 30_000);

it.each(['nuggets','wings','tots','hash brown rounds','cookies','crackers','chips','pierogi','dumplings','meatballs'])('uses pieces per serving for %s', name => {
  const ir = emptyIrItem('i', '10 ' + name);
  ir.count = field(10, 'deterministic');
  ir.food = field(name, 'deterministic');
  const label = { servingQty: 5, servingUnit: 'pieces', kcal: 200, proteinG: 5, carbsG: 10, fatG: 4, servingGrams: 100 };
  expect(computeAmount(ir, { kind:'package', perServing:label }).nutrition.kcal).toBe(400);
  expect(computeAmount(ir, { kind:'package', perServing:{ ...label, servingUnit:'serving', servingQty:1 } })).toMatchObject({ estimated:true, nutrition:{ kcal:200 } });
});

import { restaurantItemMiss } from '@/lib/nutrition/trust/restaurantIdentity';
import { guardAbsurdAmount } from '@/lib/nutrition/trust/absurdityGuard';

it.each([
  ['Crunchy Taco','taco salad'], ['Bean Burrito','breakfast bean burrito'],
  ['Chicken Nuggets','chicken sandwich'], ['Classic Hamburger','classic single hamburger'],
  ['Chicken Wrap','kids chicken wrap'], ['Chicken Strips','chicken strips combo'],
])('blocks partial names for %s', (name, text) => {
  expect(restaurantItemMiss(name, text)).toBe(true);
});

it('requires review when a serving cannot be resolved into pieces', () => {
  expect(guardAbsurdAmount({food_name:'hash brown rounds', unit:'pieces', quantity:10, protein:0, carbs:0, fat:0, calories:4480, confidence_label:'Verified'}))
    .toMatchObject({confidence_label:'Needs Review', review_status:'required'});
});
