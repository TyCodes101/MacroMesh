import { describe, it, expect } from 'vitest';
import { offline, chat } from './utils/zeroWrongOffline.mjs';
import { matchUsdaTable } from '@/lib/nutrition/usdaTable';
import { usdaTableProvider, usdaTableAnswers } from '@/lib/nutrition/providers/usdaTable';
import { normalizeFoodQuery } from '@/lib/nutrition/normalizeFoodQuery';
import { getCatalogFoods, scaleCatalogFood } from '@/lib/nutrition/catalog';
import { finalizeMealResponse, finalizeReview } from '@/lib/nutrition/trust/finalize';
import { POST } from '@/app/api/food-intelligence/revalidate/route';

describe('preserve food evidence across resolution and review', () => {
  it.each([
    ['200g banana', 200], ['200 g banana', 200], ['½ cup banana', 75],
    ['1½ cups banana', 225], ['.5 cup banana', 75], ['0.2kg banana', 200],
  ])('honors the original amount for %s in the bundled provider', async (rawText, grams) => {
    const normalizedQuery = normalizeFoodQuery(rawText);
    const response = await usdaTableProvider.lookup({ text: 'banana', mealType: 'snack', normalizedQuery });
    expect(response?.items[0]).toMatchObject({ normalizedGrams: grams, confidence_label: 'Matched' });
    expect(response.items[0].notes).not.toContain('No amount was given');
    expect(usdaTableAnswers('banana', normalizedQuery)).toBe(true);
  });

  it.each(['100 g banana (dried)', '1 cup milk (skim)', '100 g banana (fried)'])('never drops a qualifier from %s', (text) => {
    const qualified = matchUsdaTable(text);
    const expanded = matchUsdaTable(text.replace(/[()]/g, ' '));
    expect(qualified).toEqual(expanded);
    expect(qualified?.row.n ?? '').not.toMatch(/Banana, raw|Milk, NFS/i);
  });

  it.each(['200-300 g banana', '0 g banana', '2 handfuls banana', 'banana 200g'])('declines unsupported amount %s instead of suppressing other sources', async (rawText) => {
    const normalizedQuery = normalizeFoodQuery(rawText);
    expect(usdaTableAnswers('banana', normalizedQuery)).toBe(false);
    expect(await usdaTableProvider.lookup({ text: 'banana', mealType: 'snack', normalizedQuery })).toBeNull();
  });

  it.each(['please add a small pepperoni pizza', 'could you add a small pepperoni pizza', 'add a small pepperoni pizza'])('appends rather than resizes for %s', async (text) => {
    offline();
    const [before, after] = await chat([{ text: 'large cheese pizza' }, { text }]);
    expect(after.items).toHaveLength(2);
    expect(after.items[0]).toMatchObject({ food_name: before.items[0].food_name, quantity: before.items[0].quantity, calories: before.items[0].calories });
    expect(after.items[1].food_name).toMatch(/small.*pepperoni.*pizza/i);
  });

  it.each(['favorite', 'history'])('preserves a confirmed large portion on %s review', async (origin) => {
    offline();
    const food = getCatalogFoods().find(f => f.id === 'raisingcanes_caniac_combo');
    const item = scaleCatalogFood(food, 2, food.servingUnit);
    expect(item.calories).toBeGreaterThan(3000);
    const response = await POST(new Request('http://localhost/api/food-intelligence/revalidate', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ items: [item], origin, mealType: 'lunch' }),
    }));
    expect(response.status).toBe(200);
    const review = await response.json();
    expect(review.items[0]).toMatchObject({ quantity: 2, calories: item.calories, confidence_label: 'Needs Review' });
    expect(review.items[0].notes).not.toContain('logged as one serving');
    expect(finalizeReview(review).items[0]).toEqual(review.items[0]);
  });

  it('scopes a named product clarification to that item, retaining checks on a wrong replacement', () => {
    const food = getCatalogFoods().find(f => f.canonicalName === 'Mini Babybel Original');
    const cheese = scaleCatalogFood(food, food.servingQuantity, food.servingUnit);
    const egg = { food_name: 'Large egg', quantity: 1, unit: 'egg', calories: 70, protein: 6, carbs: 0, fat: 5,
      confidence_label: 'Matched', source_type: 'GENERIC_REFERENCE', is_trusted: true, original_user_text: 'one egg', userTextSpan: 'one egg' };
    const checked = finalizeMealResponse({ items: [egg, cheese] }, 'Mini Babybel Original', 'Mini Babybel Original');
    expect(checked.items[0]).toEqual(egg);
    expect(checked.items[1].confidence_label).toBe(cheese.confidence_label);
    expect(finalizeMealResponse({ items: [egg] }, 'Mini Babybel Original').items[0].confidence_label).toBe('Needs Review');
  });

  it('keeps review totals and nutrition while retaining homemade and excessive-portion warnings', () => {
    const food = getCatalogFoods().find(f => f.id === 'raisingcanes_caniac_combo');
    const item = scaleCatalogFood(food, 2, food.servingUnit);
    const totals = { calories: item.calories, protein: item.protein, carbs: item.carbs, fat: item.fat, fiber: 0, sugar: 0, sodium: 0 };
    const review = finalizeReview({ items: [item], totals, needsReview: false });
    expect(review.totals).toEqual(totals);
    expect(review.items[0].protein).toBe(item.protein);
    const homemade = { food_name: 'Pancakes', quantity: 1, unit: 'pancake', calories: 90, protein: 3, carbs: 15, fat: 2,
      confidence_label: 'Matched', source_type: 'GENERIC_REFERENCE', is_trusted: true, original_user_text: 'homemade pancakes' };
    expect(finalizeReview({ items: [homemade], needsReview: false }).items[0].confidence_label).toBe('Estimated');
  });
});
