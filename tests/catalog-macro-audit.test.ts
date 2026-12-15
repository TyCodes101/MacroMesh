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

it('keeps unsupported recipe values outside verified catalog matches', () => {
  const { estimateOnly } = JSON.parse(readFileSync('data/nutrition-catalog.json','utf8'));
  const rows = [...estimateOnly.servings,...estimateOnly.recommendations,...Object.values(estimateOnly.recipes)];
  expect(rows.length).toBeGreaterThanOrEqual(44);
  for (const row of rows) {
    expect(row.labelStatus).toBe('Estimated');
    expect(row.reason.length).toBeGreaterThan(0);
    expect(row.sourceId).toBeUndefined();
    if (row.pattern) expect(new RegExp(row.pattern).test('')).toBe(false);
    const n = row.perUnit ?? row;
    for (const value of [n.calories,n.protein,n.carbs,n.fat]) expect(value).toBeGreaterThanOrEqual(0);
  }
});
