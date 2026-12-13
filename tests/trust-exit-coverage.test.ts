import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { finalizeFoodItem, finalizeSearchResults } from '@/lib/nutrition/trust/finalize';

/**
 * Every API route that returns food must pass it through the exit check. A new route that returns
 * food from search, the chat logger, lookups, barcode or menu scan without it fails here.
 */
const foodSources = /@\/lib\/(?:food-search|ai\/runMealAssistant|ai\/openai'|food-intelligence|menu-scan|nutrition\/[A-Za-z]*Lookup)/;
const exitCheck = /@\/lib\/nutrition\/trust\/(?:finalize|macroCheck)/;
/** Routes that only return the person's own foods, which keep the numbers they entered. */
const ownFoodRoutes = new Set([
  'app/api/custom-foods/route.ts',
  'app/api/reusable-meals/[reusableMealId]/repeat/route.ts',
]);

function routes(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return routes(path);
    return entry === 'route.ts' ? [path] : [];
  });
}

describe('exit check coverage', () => {
  const foodRoutes = routes('app/api').filter((path) => foodSources.test(readFileSync(path, 'utf8')));

  it('finds the food routes', () => {
    expect(foodRoutes.length).toBeGreaterThanOrEqual(5);
  });

  it.each(routes('app/api').filter((path) => foodSources.test(readFileSync(path, 'utf8'))))('%s runs the exit check', (path) => {
    const source = readFileSync(path, 'utf8');
    // Routes that only revalidate caches return no food.
    if (/revalidate/.test(path) || ownFoodRoutes.has(path.replace(/\\/g, '/'))) return;
    expect(source).toMatch(exitCheck);
  });
});

describe('finalizeFoodItem', () => {
  const base = { protein: 42, carbs: 6, fat: 3, notes: null, review_status: null, match_type: null };

  it('never leaves impossible numbers Verified', () => {
    const item = finalizeFoodItem({ ...base, calories: 150, confidence_label: 'Verified' as const, source_type: 'GENERIC_REFERENCE' as const });
    expect(item.confidence_label).toBe('Needs Review');
    expect(item.review_status).toBe('required');
  });

  it('always labels an AI estimate Estimated', () => {
    const item = finalizeFoodItem({ ...base, calories: 230, confidence_label: 'Matched' as const, source_type: 'AI_ESTIMATE' as const });
    expect(item.confidence_label).toBe('Estimated');
  });

  it('leaves honest records alone', () => {
    const item = { ...base, calories: 230, confidence_label: 'Verified' as const, source_type: 'GENERIC_REFERENCE' as const };
    expect(finalizeFoodItem(item)).toBe(item);
  });

  it('flags an impossible search result', () => {
    const [result] = finalizeSearchResults([{
      id: 'x', name: 'Funyuns', brand: null, restaurant: null, sourceLabel: 'Database match', sourceType: 'GENERIC_REFERENCE',
      sourceName: 'Open Food Facts', providerId: 'open-food-facts', servingQuantity: 1, servingUnit: 'serving',
      calories: 68, protein: 1, carbs: 14, fat: 5, barcode: null, mealType: 'snack', confidenceScore: 0.7, estimated: false,
      needsReview: false, reason: null, sourceReusableMealId: null, items: [],
    }]);
    expect(result!.needsReview).toBe(true);
  });
});
