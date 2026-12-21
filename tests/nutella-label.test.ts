import { expect, it } from 'vitest';
import { findCatalogFoodByAlias, scaleCatalogFood } from '@/lib/nutrition/catalog';

it('prices Nutella from its label, by the spoon or the gram', () => {
  const food = findCatalogFoodByAlias('nutella', 'Nutella');
  expect(food?.id).toBe('spread_nutella');
  expect(scaleCatalogFood(food!, 1, 'tbsp').calories).toBe(100);
  expect(scaleCatalogFood(food!, 2, 'tbsp').calories).toBe(200);
  expect(Math.round(scaleCatalogFood(food!, 20, 'g').calories)).toBe(108);
});

it('keeps a Nutella sandwich off the spread row', () => {
  expect(findCatalogFoodByAlias('nutella sandwich on white bread')?.id).not.toBe('spread_nutella');
});
