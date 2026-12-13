import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { hasImpossibleMacros } from '@/lib/nutrition/trust/macroCheck';

type CatalogFood = { id: string; canonicalName: string; calories: number; protein: number; carbs: number; fat: number };

describe('verified catalog numbers add up', () => {
  it('has no entry whose calories cannot come from its macros', () => {
    const { foods } = JSON.parse(readFileSync('data/nutrition-catalog.json', 'utf8')) as { foods: CatalogFood[] };
    const impossible = foods.filter((food) => hasImpossibleMacros(food)).map((food) => `${food.id}: ${food.calories} kcal, ${food.protein}P ${food.carbs}C ${food.fat}F`);
    expect(impossible).toEqual([]);
  });
});

it('requires unique exact snack aliases, a serving weight and an attributable label', () => {
  const { foods, sources } = JSON.parse(readFileSync('data/nutrition-catalog.json', 'utf8'));
  const aliases = new Set();
  for (const food of foods) {
    if (!food.id.startsWith('snack_')) continue;
    const source = sources.find((s: {id: string}) => s.id === food.sourceId);
    expect(source.citation).toMatch(/^https:\/\//);
    expect(source.notes).toMatch(/Retrieved \d{4}-\d{2}-\d{2}/);
    if (source.citation.includes('fdc.nal.usda.gov')) expect(source.notes).toMatch(/GTIN \d{8,14}/);
    expect(food.servingGrams).toBeGreaterThan(0);
    expect(food.calories / food.servingGrams).toBeLessThan(8);
    for (const alias of food.aliases) {
      expect(aliases.has(alias), alias).toBe(false);
      aliases.add(alias);
    }
  }
});
