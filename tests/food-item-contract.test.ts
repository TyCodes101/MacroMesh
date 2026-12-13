import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import { savedFoodItemSchema, savedMealItemsSchema } from '@/lib/ai/foodItemContract';
import {
  foodMatchTypes,
  foodSourceTypes,
  modifierResolutions,
  nutritionBasisTypes,
  parsedFoodItemSchema,
  reviewStatuses,
} from '@/lib/ai/types';
import { nutritionVerificationLabels } from '@/lib/nutrition/verification';

const root = path.resolve(__dirname, '..');

// Synthetic item with every optional field filled, so a field a save or edit route silently drops shows up.
function fullItem(overrides: Record<string, unknown> = {}) {
  return parsedFoodItemSchema.parse({
    food_name: 'Test Brand Granola',
    quantity: 2,
    unit: 'serving',
    calories: 280,
    protein: 8,
    carbs: 40,
    fat: 10,
    fiber: 4,
    sugar: 12,
    sodium: 150,
    notes: 'Two servings from the bag.',
    is_trusted: true,
    source_type: 'GENERIC_REFERENCE',
    source_name: 'Test label',
    confidence_label: 'Matched',
    match_type: 'exact_branded',
    matched_query: 'test brand granola',
    original_user_text: '2 servings of test brand granola',
    provider_used: 'catalog',
    used_ai_fallback: false,
    catalog_food_id: 'food-1',
    userQuantity: 2,
    userUnit: 'serving',
    userTextSpan: '2 servings of test brand granola',
    normalizedGrams: 100,
    normalizedOunces: 3.5,
    sourceId: 'source-1',
    providerCandidateId: 'candidate-1',
    confidence: 0.9,
    requested_modifiers: ['with milk'],
    modifier_resolution: 'estimated',
    review_status: 'recommended',
    nutrition_basis: {
      type: 'per_serving',
      provider_quantity: 1,
      provider_unit: 'serving',
      provider_weight_grams: 50,
      scale_factor: 2,
      base_nutrition: { calories: 140, protein: 4, carbs: 20, fat: 5, fiber: 2, sugar: 6, sodium: 75 },
    },
    alternates: ['Other Granola'],
    ...overrides,
  });
}

function withoutAlternates(item: Record<string, unknown>) {
  const rest = { ...item };
  delete rest.alternates;
  return rest;
}

describe('one food item contract from parse to save', () => {
  it('keeps every field of a reviewed item on save, edit and favorite', () => {
    const parsed = fullItem();
    const saved = savedFoodItemSchema.parse(parsed);
    expect(saved).toEqual(withoutAlternates(parsed));
  });

  const enumCases: Array<[string, readonly (string | null)[]]> = [
    ['match_type', [...foodMatchTypes, null]],
    ['source_type', [...foodSourceTypes, null]],
    ['confidence_label', [...nutritionVerificationLabels, null]],
    ['modifier_resolution', [...modifierResolutions, null]],
    ['review_status', [...reviewStatuses, null]],
  ];

  for (const [field, values] of enumCases) {
    it.each(values)(`saves an item whose ${field} is %s`, (value) => {
      const parsed = fullItem({ [field]: value });
      expect(savedFoodItemSchema.parse(parsed)).toEqual(withoutAlternates(parsed));
    });
  }

  it.each(nutritionBasisTypes)('saves an item with a %s nutrition basis', (type) => {
    const parsed = fullItem({ nutrition_basis: { ...fullItem().nutrition_basis, type } });
    expect(savedFoodItemSchema.parse(parsed)).toEqual(withoutAlternates(parsed));
  });

  it('saves a minimal item an older app build sends, with a lowercase label', () => {
    const [saved] = savedMealItemsSchema.parse([
      { food_name: 'Apple', quantity: 1, unit: 'medium', calories: 95, protein: 0, carbs: 25, fat: 0, fiber: 4, sugar: 19, sodium: 2, confidence_label: 'verified' },
    ]);
    expect(saved.confidence_label).toBe('Verified');
  });

  it('still refuses a saved food with no amount', () => {
    expect(savedFoodItemSchema.safeParse(fullItem({ quantity: 0 })).success).toBe(false);
  });
});

function sourceFiles(dir: string, extensions: string[]): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === 'node_modules' || name.startsWith('.')) return [];
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full, extensions);
    return extensions.some((extension) => name.endsWith(extension)) ? [full] : [];
  });
}

const producerFiles = [
  ...sourceFiles(path.join(root, 'lib'), ['.ts', '.tsx']),
  ...sourceFiles(path.join(root, 'app'), ['.ts', '.tsx']),
  ...sourceFiles(path.join(root, 'components'), ['.ts', '.tsx']),
  ...sourceFiles(path.join(root, 'ios', 'CalorieCompass'), ['.swift']),
];

function literalValues(pattern: RegExp) {
  const found = new Map<string, string>();
  for (const file of producerFiles) {
    for (const match of readFileSync(file, 'utf8').matchAll(pattern)) {
      found.set(match[1], path.relative(root, file));
    }
  }
  return found;
}

describe('values the app produces are all in the contract', () => {
  it('only produces listed match types', () => {
    const produced = literalValues(/\b(?:match_type|matchType|selectedMatchType)\s*[:=]\s*['"]([a-z_]+)['"]/g);
    const unknown = [...produced].filter(([value]) => !(foodMatchTypes as readonly string[]).includes(value));
    expect(unknown).toEqual([]);
  });

  it('only produces listed source types', () => {
    const produced = literalValues(/\b(?:source_type|sourceType|nutritionSourceType)\s*[:=]\s*['"]([A-Z_]+)['"]/g);
    const unknown = [...produced].filter(([value]) => !(foodSourceTypes as readonly string[]).includes(value));
    expect(unknown).toEqual([]);
  });

  it('keeps no private copy of the item schema in a save route', () => {
    const routes = ['app/api/meals/route.ts', 'app/api/meals/[mealId]/route.ts', 'app/api/reusable-meals/route.ts'];
    for (const route of routes) {
      const text = readFileSync(path.join(root, route), 'utf8');
      expect(text, route).toContain('savedMealItemsSchema');
      expect(text, route).not.toMatch(/food_name:\s*z\./);
    }
  });
});
