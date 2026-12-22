import { describe, expect, it } from 'vitest';
import { finalizeMealResponse } from '@/lib/nutrition/trust/finalize';
import type { ParsedFoodItem } from '@/lib/ai/types';

const row = (quantity = 100, scale = 1) => ({
  food_name: 'Candies, crunchy caramel bar', quantity, unit: 'g', calories: 490 * scale, protein: 13.4 * scale, carbs: 52.9 * scale, fat: 25 * scale,
  confidence_label: 'Matched', source_type: 'GENERIC_REFERENCE', source_name: 'USDA FoodData Central', is_trusted: true, review_status: null, notes: null,
  nutrition_basis: { type: 'per_100g', provider_quantity: 100, provider_unit: 'g', provider_weight_grams: null, scale_factor: scale, base_nutrition: { calories: 490, protein: 13.4, carbs: 52.9, fat: 25 } },
} as unknown as ParsedFoodItem);
const label = (message: string, said = message, item = row()) => finalizeMealResponse({ items: [item] }, said, message).items[0]!.confidence_label;

describe('a per 100 g row standing in for a serving', () => {
  it.each(['a caramel bar', 'one crunchy caramel bar'])('asks for the amount for "%s"', (message) => {
    expect(label(message)).toBe('Needs Review');
  });
  it('keeps its label when the person gave the weight', () => {
    expect(label('100 g caramel bar')).toBe('Matched');
    expect(label('100g of caramel bar')).toBe('Matched');
    expect(label('yes that caramel bar', '100 grams caramel bar yes that caramel bar')).not.toBe('Needs Review');
    expect(label('50 g caramel bar', undefined, row(50, 0.5))).toBe('Matched');
  });
});
