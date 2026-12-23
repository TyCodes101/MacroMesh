import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { isValidLogDateInput } from '@/lib/date';
import { foodIntelligenceResultToMealResponse } from '@/lib/food-intelligence/engine';
import type { FoodSearchResult } from '@/lib/food-search';
import { decodeMealHistoryCursor, MealHistoryCursorError } from '@/lib/meal-history-page';
import { buildStoredItemNotes, savedEvidence } from '@/lib/mealTrace';
import { proxy } from '@/proxy';

describe('addresses no saved record can have', () => {
  it.each(['/api/meals/%00', '/api/reusable-meals/a%00b/repeat', '/api/meal-assistant?draftId=%00', '/api/meals/%F0%9F'])('answers %s with not found', (path) => {
    // The iPhone app skips the guest cookie, but not this check.
    for (const headers of [undefined, { authorization: 'Bearer token' }]) {
      expect(proxy(new NextRequest(`https://example.test${path}`, { headers })).status).toBe(404);
    }
  });

  it('lets real addresses through', () => {
    for (const path of ['/api/meals/cmabc123', '/api/food-search?q=100%25%20juice', '/api/food-search?q=caf%C3%A9']) {
      expect(proxy(new NextRequest(`https://example.test${path}`, { headers: { authorization: 'Bearer token' } })).status).toBe(200);
    }
  });

  it('refuses a history cursor with a zero byte', () => {
    const cursor = Buffer.from(JSON.stringify({ d: '2026-01-01', c: '2026-01-01', i: 'a\0' })).toString('base64url');
    expect(() => decodeMealHistoryCursor(cursor)).toThrow(MealHistoryCursorError);
  });
});

it('refuses a day that does not exist', () => {
  for (const day of ['2026-02-30', '2026-02-29', '2026-04-31', '2026-13-01', '2026-02-30T12:00:00Z']) expect(isValidLogDateInput(day), day).toBe(false);
  for (const day of ['2026-02-28', '2028-02-29', '2026-12-31', '2026-12-31T23:30:00-05:00']) expect(isValidLogDateInput(day), day).toBe(true);
});

it('saves an Estimated food as Estimated', () => {
  const item = {
    food_name: 'Turkey bacon', quantity: 2, unit: 'slice', calories: 81, protein: 6, carbs: 1, fat: 6, fiber: 0, sugar: 0, sodium: 300,
    source_type: 'GENERIC_REFERENCE', source_name: 'USDA FoodData Central', confidence_label: 'Estimated', is_trusted: false, notes: null,
  };
  const result = { mealType: 'snack', confidenceScore: 0.8, needsReview: true, items: [item] } as unknown as FoodSearchResult;
  const [reviewed] = foodIntelligenceResultToMealResponse(result).items;
  expect(reviewed!.confidence_label).toBe('Estimated');
  expect(savedEvidence(buildStoredItemNotes(reviewed!), 'GENERIC_REFERENCE').confidence_label).toBe('Estimated');

  const unsure = { ...result, items: [{ ...item, confidence_label: 'Matched' }] } as unknown as FoodSearchResult;
  const [flagged] = foodIntelligenceResultToMealResponse(unsure).items;
  expect(savedEvidence(buildStoredItemNotes(flagged!), 'GENERIC_REFERENCE').confidence_label).toBe('Needs Review');
});
