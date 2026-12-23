import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { buildFoodSearchResponse, buildFoodSearchResults, verifiedCatalogFoodsForLookup } from '@/lib/food-search';

beforeEach(() => { vi.stubEnv('OPENAI_API_KEY', ''); });
afterEach(() => { vi.unstubAllEnvs(); });

const queries = ['chicken', 'chipotle chicken', 'chiken breast', 'kit kat', 'rice', '2 eggs', 'greek yog', 'qzxvbnm'];
const history = { customFoods: [], favoriteMeals: [], recentMeals: [] };

it('preserves local search ranking across exact, partial, typo and missing queries', async () => {
  const winners = [];
  for (const query of queries) {
    const { results } = await buildFoodSearchResponse({ ...history, query }, { providers: [] });
    winners.push(results.map(result => result.id));
  }
  expect(winners).toEqual([
    // A chain row lists after the plain food unless the chain is named.
    ['catalog:generic_grilled_chicken_breast', 'catalog:chipotle_chicken', 'catalog:chickfila_chicken_noodle_soup_bowl',
      'catalog:chickfila_chicken_noodle_soup_cup', 'catalog:chickfila_chicken_biscuit'],
    ['catalog:chipotle_chicken', 'catalog:panera_chipotle_chicken_avo_melt'],
    // KFC isn't named, so its breasts list after the plain breast, which only needs an amount.
    ['catalog:generic_grilled_chicken_breast', 'catalog:kfc_original_breast', 'catalog:kfc_extra_crispy_breast',
      'catalog:kfc_grilled_breast', 'catalog:kfc_spicy_crispy_breast'],
    ['catalog:snack_kit_kat', 'catalog:snack_kit_kat_big_kat'],
    ['catalog:generic_cooked_white_rice', 'catalog:generic_rice_cake', 'catalog:quaker_rice_cakes',
      'catalog:quaker_white_cheddar_rice_cakes', 'catalog:chipotle_white_rice'],
    // Chain egg dishes list after the plain egg, the same way chain chicken items list for "chicken".
    ['catalog:generic_large_egg', 'catalog:chickfila_egg_white_grill', 'catalog:mcdonalds_egg_cheese_biscuit',
      'catalog:mcdonalds_egg_mcmuffin', 'catalog:pandaexpress_chicken_egg_roll', 'catalog:starbucks_bacon_gruyere_egg_bites'],
    ['catalog:generic_greek_yogurt', 'catalog:chobani_strawberry_greek_yogurt', 'catalog:oikos_triple_zero_yogurt'],
    [],
  ]);
});

it('matches one edit and reads changed aliases on caller-supplied records', () => {
  const food = { ...verifiedCatalogFoodsForLookup()[0]!, id: 'fixture', aliases: ['zambora'] };
  const search = (query: string) => buildFoodSearchResults({ ...history, query, catalogFoods: [food] });
  for (const query of ['zambbra', 'zambra', 'zamborra']) expect(search(query)).toHaveLength(1);
  expect(search('zambxxa')).toHaveLength(0);
  food.aliases[0] = 'zutarra';
  expect(search('zambora')).toHaveLength(0);
  expect(search('zutarra')).toHaveLength(1);
});

if (process.env.BENCH_FOOD_SEARCH === '1') {
  it('measures offline search in milliseconds per eight queries', async () => {
    for (const mode of ['empty', 'local', 'response']) {
      const times = [];
      for (let round = 0; round < 35; round++) {
        const start = performance.now();
        for (const query of queries) {
          if (mode === 'response') await buildFoodSearchResponse({ ...history, query }, { providers: [] });
          else buildFoodSearchResults({ ...history, query, catalogFoods: mode === 'empty' ? [] : undefined });
        }
        if (round >= 5) times.push(performance.now() - start);
      }
      times.sort((a, b) => a - b);
      console.log(mode, 'p50', times[14], 'p95', times[28]);
    }
  }, 60_000);
}

it('distinguishes a waffle brand from counted eggs in local results', async () => {
  const { results } = await buildFoodSearchResponse({ ...history, query: 'Eggo' }, { providers: [] });
  expect(results.map(item => item.id)).toEqual(['catalog:snack_eggo_homestyle']);
});
