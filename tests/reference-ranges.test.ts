import { describe, expect, it } from 'vitest';

import { referenceTables } from './fixtures/chat-conversations-1000.mjs';
import { finalizeFoodItem, finalizeMealResponse, finalizeSearchResults, guardAssistantAmounts } from '@/lib/nutrition/trust/finalize';
import { referenceRangeMiss, referenceReason } from '@/lib/nutrition/trust/referenceRanges';

const record = {
  protein: 0,
  carbs: 0,
  fat: 0,
  notes: null,
  review_status: null,
  match_type: 'verified_database' as const,
  source_type: 'GENERIC_REFERENCE' as const,
  provider_used: 'usda',
  confidence_label: 'Verified' as const,
  is_trusted: true,
};

describe('category reference ranges', () => {
  it('catches a look-alike record for a plainly named food', () => {
    // "coffee" matched to coffee cake: 410 kcal per 100 g.
    expect(referenceRangeMiss({ food_name: 'Coffee cake', matched_query: 'coffee', calories: 410, normalizedGrams: 100 })?.id).toBe('black_coffee');
    // "water" matched to watermelon, "milk" to milk chocolate, "honey" to Honey Nut Cheerios.
    expect(referenceRangeMiss({ food_name: 'Watermelon', matched_query: 'water', calories: 46, normalizedGrams: 152 })?.id).toBe('water');
    expect(referenceRangeMiss({ food_name: 'Milk chocolate bar', matched_query: 'milk', calories: 235, normalizedGrams: 44 })?.id).toBe('milk');
    expect(referenceRangeMiss({ food_name: 'Honey Nut Cheerios', matched_query: 'honey', calories: 140, normalizedGrams: 37 })?.id).toBe('honey');
  });

  it('catches unit blow-ups on counted foods', () => {
    // "make that 2" kept one record but divided: two slices of bread at 5 kcal.
    expect(referenceRangeMiss({ food_name: 'Whole wheat bread', quantity: 2, unit: 'slices', calories: 5 })?.kind).toBe('unit');
    expect(referenceRangeMiss({ food_name: 'eggs', quantity: 3, unit: '', calories: 650 })?.id).toBe('egg');
    // Butter logged from a per-tbsp number spread over 100 g.
    expect(referenceRangeMiss({ food_name: 'Butter', quantity: 100, unit: 'g', calories: 102, normalizedGrams: 100 })?.id).toBe('butter');
  });

  it('leaves mixed dishes and branded names alone', () => {
    expect(referenceRangeMiss({ food_name: 'Broccoli cheddar soup', calories: 360, normalizedGrams: 245 })).toBeNull();
    expect(referenceRangeMiss({ food_name: 'Garlic bread', quantity: 1, unit: 'slice', calories: 190 })).toBeNull();
    expect(referenceRangeMiss({ food_name: 'Iced tea', calories: 90, normalizedGrams: 355 })).toBeNull();
    expect(referenceRangeMiss({ food_name: 'Peanut butter', calories: 190, normalizedGrams: 32 })).toBeNull();
  });

  it('catches a stated cup count logged at the wrong weight', () => {
    const oatmeal = { food_name: 'Oatmeal, regular or quick, made with water, no added fat', quantity: 234, unit: 'g', calories: 150 };
    expect(referenceRangeMiss({ ...oatmeal, original_user_text: 'and 1 1/2 cups of oatmeal made with water' })).toMatchObject({ id: 'oatmeal_cooked', kind: 'amount', value: 156 });
    expect(referenceRangeMiss({ ...oatmeal, quantity: 351, calories: 225, userTextSpan: '1 1/2 cups of oatmeal made with water' })).toBeNull();
    expect(referenceRangeMiss({ ...oatmeal, userTextSpan: '1 cup oatmeal' })).toBeNull();
    // Dry oats weigh 80 g a cup, and a spoken gram amount is not a cup count.
    expect(referenceRangeMiss({ food_name: 'Oats, raw', quantity: 80, unit: 'g', calories: 300, userTextSpan: '1 cup oats' })).toBeNull();
    expect(referenceRangeMiss({ ...oatmeal, userTextSpan: '234 g oatmeal' })).toBeNull();
    expect(referenceRangeMiss({ food_name: 'Rice, white, long-grain, regular, enriched, cooked', normalizedGrams: 158, calories: 205, userTextSpan: '2 cups of white rice' })).toMatchObject({ id: 'rice_cooked' });
    expect(referenceRangeMiss({ food_name: 'Rice, white, long-grain, regular, enriched, cooked', normalizedGrams: 316, calories: 410, userTextSpan: '2 cups of white rice' })).toBeNull();
  });

  it('holds a plainly named candy bar to its one standard size', () => {
    const york = { food_name: 'York Peppermint Pattie', quantity: 18, unit: 'g', calories: 69 };
    expect(referenceRangeMiss({ ...york, userTextSpan: 'york peppermint pattie' })).toMatchObject({ id: 'york_pattie', kind: 'amount' });
    expect(referenceRangeMiss({ ...york, userTextSpan: 'mini york peppermint pattie' })).toBeNull();
    expect(referenceRangeMiss({ ...york, userTextSpan: '3 york peppermint patties' })).toBeNull();
    expect(referenceRangeMiss({ ...york, quantity: 39, calories: 140, userTextSpan: 'a york peppermint pattie' })).toBeNull();
    expect(referenceRangeMiss({ food_name: 'Snickers', calories: 80, normalizedGrams: 17, userTextSpan: 'fun size snickers' })).toBeNull();
    expect(referenceRangeMiss({ food_name: 'Snickers', calories: 80, normalizedGrams: 17, userTextSpan: 'snickers bar' })).toMatchObject({ id: 'snickers_bar' });
    expect(referenceRangeMiss({ food_name: 'Snickers, fun size', calories: 80, normalizedGrams: 17, matched_query: 'snickers' })).toBeNull();
  });

  it('never trusts a cup of meat or fish nobody said', () => {
    const salmon = { food_name: 'Fish, salmon, baked or broiled', quantity: 1, unit: 'cup', calories: 370 };
    expect(referenceRangeMiss({ ...salmon, original_user_text: 'sorry, baked salmon' })).toMatchObject({ id: 'meat_in_cups' });
    expect(referenceRangeMiss({ ...salmon, userTextSpan: '1 cup of flaked salmon' })).toBeNull();
    expect(referenceRangeMiss({ ...salmon, userTextSpan: 'shredded chicken', food_name: 'Chicken breast, roasted' })).toBeNull();
    expect(referenceRangeMiss({ ...salmon, unit: 'oz', quantity: 4, calories: 206, original_user_text: '4 oz salmon' })).toBeNull();
    expect(referenceRangeMiss({ ...salmon, userTextSpan: '1 cup baked salmon' }, 'four oz of chicken breast, sorry, baked salmon')).toMatchObject({ id: 'meat_in_cups' });
  });

  it('agrees with every sourced USDA reference value in the 1,000-chat corpus', () => {
    const cupGrams: Record<string, number> = { rice: 158, brownrice: 195, broccoli: 156, oatmeal: 234, wholemilk: 244, skim: 245 };
    const misses: string[] = [];
    for (const food of (referenceTables as unknown as { GENERIC: Array<{ id: string; nouns: Array<string | string[]>; units: Record<string, { kcal: number; q: number[] } | undefined> }> }).GENERIC) {
      const nouns = food.nouns.map((noun) => (Array.isArray(noun) ? noun[0]! : noun));
      for (const [unit, spec] of Object.entries(food.units)) {
        if (!spec) continue;
        for (const noun of nouns) {
          for (const q of spec.q) {
            const grams = unit === 'g' ? q : unit === 'oz' ? q * 28.35 : unit === 'cup' ? (cupGrams[food.id] ?? 0) * q : 0;
            const item = { food_name: noun, quantity: q, unit: unit === 'each' ? '' : unit, calories: spec.kcal * q, normalizedGrams: grams || null };
            const miss = referenceRangeMiss(item);
            if (miss) misses.push(`${food.id} ${q} ${unit}: ${JSON.stringify(miss)}`);
          }
        }
      }
    }
    expect(misses).toEqual([]);
  });
});

describe('exit check uses the reference ranges', () => {
  it('demotes a trusted out-of-range record to Needs Review', () => {
    const item = finalizeFoodItem({ ...record, food_name: 'Coffee cake', matched_query: 'coffee', calories: 410, normalizedGrams: 100 });
    expect(item.confidence_label).toBe('Needs Review');
    expect(item.review_status).toBe('required');
    expect(item.is_trusted).toBe(false);
    expect(item.notes).toContain(referenceReason);
  });

  it('keeps numbers the person entered or scanned', () => {
    const custom = { ...record, provider_used: 'custom-food', food_name: 'Butter', calories: 30, normalizedGrams: 100 };
    expect(finalizeFoodItem(custom)).toMatchObject({ calories: 30, confidence_label: 'Needs Review' });
    const label = { ...record, provider_used: 'nutrition-label', food_name: 'Butter', calories: 30, normalizedGrams: 100 };
    expect(finalizeFoodItem(label)).toMatchObject({ calories: 30, confidence_label: 'Needs Review' });
  });

  it('requires source evidence even for plausible amounts and preserves estimates', () => {
    const banana = { ...record, food_name: 'Banana', quantity: 1, unit: 'medium', calories: 105, normalizedGrams: 118 };
    expect(finalizeFoodItem(banana)).toMatchObject({ calories: 105, confidence_label: 'Needs Review' });
    const estimate = { ...record, confidence_label: 'Estimated' as const, food_name: 'Bread', quantity: 2, unit: 'slices', calories: 5 };
    expect(finalizeFoodItem(estimate).confidence_label).toBe('Estimated');
  });

  it('leaves explicitly raw rice and pasta to their own density', () => {
    expect(referenceRangeMiss({ food_name: 'Rice, white, long-grain, regular, raw, enriched', userTextSpan: 'raw rice', calories: 675, normalizedGrams: 185 })).toBeNull();
    expect(referenceRangeMiss({ food_name: 'Pasta, dry, enriched', userTextSpan: 'dry pasta', calories: 300, normalizedGrams: 81 })).toBeNull();
    expect(referenceRangeMiss({ food_name: 'Rice', calories: 675, normalizedGrams: 185 })).toMatchObject({ id: 'rice' });
  });

  it('scopes homemade to the dish the person called homemade', () => {
    const coke = { ...record, food_name: 'Coca-Cola', calories: 140, normalizedGrams: 368, userTextSpan: 'a can of coke' };
    const meal = finalizeMealResponse({ items: [coke] }, 'a can of coke, homemade bread', 'a can of coke');
    expect(meal.items[0]!.confidence_label).toBe('Needs Review');
    expect(meal.items[0]!.notes).not.toContain('Homemade');
    const bread = { ...record, food_name: 'Bread, white', quantity: 2, unit: 'slices', calories: 150, userTextSpan: 'homemade bread' };
    const butter = { ...record, food_name: 'Butter', quantity: 1, unit: 'tbsp', calories: 102, normalizedGrams: 14, userTextSpan: 'butter' };
    const both = finalizeMealResponse({ items: [bread, butter] }, 'homemade sourdough with butter', 'homemade sourdough with butter');
    expect(both.items.map((item) => item.confidence_label)).toEqual(['Estimated', 'Estimated']);
  });

  it('carries a demotion into the pending meal so saving keeps it', () => {
    const bread = { ...record, food_name: 'Bread', quantity: 2, unit: 'slices', calories: 5, protein: 0, carbs: 1, fat: 0, fiber: 0, sugar: 0, sodium: 0 };
    const totals = { calories: 5, protein: 0, carbs: 1, fat: 0, fiber: 0, sugar: 0, sodium: 0 };
    const response = { meal: { items: [bread], totals }, next_state: { currentMealItems: [bread], pendingMeal: { items: [bread], totals } } };
    const guarded = guardAssistantAmounts(response as never, '2 slices of bread', '2 slices of bread') as unknown as typeof response;
    expect(guarded.meal.items[0]!.confidence_label).toBe('Needs Review');
    expect(guarded.next_state.currentMealItems[0]!.confidence_label).toBe('Needs Review');
    expect(guarded.next_state.pendingMeal.items[0]!.confidence_label).toBe('Needs Review');
  });

  it('flags a search result whose item falls outside its range', () => {
    const [result] = finalizeSearchResults([{
      id: 'x', name: 'Coffee cake', brand: null, restaurant: null, sourceLabel: 'USDA verified', sourceType: 'GENERIC_REFERENCE', sourceName: 'USDA',
      providerId: null, servingQuantity: 100, servingUnit: 'g', calories: 410, protein: 5, carbs: 50, fat: 21, barcode: null, mealType: 'snack',
      confidenceScore: 0.9, estimated: false, needsReview: false, reason: null, sourceReusableMealId: null,
      items: [{ ...record, food_name: 'Coffee cake', matched_query: 'coffee', quantity: 100, unit: 'g', calories: 410, protein: 5, carbs: 50, fat: 21, fiber: 0, sugar: 0, sodium: 0, normalizedGrams: 100 }],
    }]);
    expect(result!.needsReview).toBe(true);
    expect(result!.items[0]!.confidence_label).toBe('Needs Review');
  });
});
