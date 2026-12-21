import { expect, it } from 'vitest';
import { cleanMealFrame } from '@/lib/ai/mealFraming';
import { resolveFoodIntelligenceItem } from '@/lib/food-intelligence/engine';

it('reads a spoon or cup measure after one food as its amount', () => {
  expect(cleanMealFrame('lentil soup, 2 cups')).toBe('2 cups lentil soup');
  expect(cleanMealFrame('peanut butter (1 tbsp)')).toBe('1 tbsp peanut butter');
  expect(cleanMealFrame('rice and beans, 1 cup')).toBe('rice and beans, 1 cup');
  expect(cleanMealFrame('my portion of oats was 1 cup')).toBe('my portion of oats was 1 cup');
});

it('never logs a chain menu row for a food that names neither the chain nor the item', async () => {
  const meal = await resolveFoodIntelligenceItem({ query: 'half cup broccoli', origin: 'chat' });
  expect((meal?.items ?? []).every(item => item.source_type !== 'OFFICIAL_RESTAURANT')).toBe(true);
  const named = await resolveFoodIntelligenceItem({ query: 'panera broccoli cheddar soup', origin: 'chat' });
  expect(named?.items[0]?.catalog_food_id).toBe('panera_broccoli_cheddar_bowl');
});
