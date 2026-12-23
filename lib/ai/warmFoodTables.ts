import { buildFoodSearchResponse } from '@/lib/food-search';
import { readSpokenMeal } from '@/lib/nutrition/spokenMeal';
import { readSpokenOrder } from '@/lib/nutrition/spokenMenu';
import { usdaTableProvider } from '@/lib/nutrition/providers/usdaTable';
import { unheardOfDish } from '@/lib/nutrition/unknownFood';

let warming: Promise<void> | null = null;

/**
 * The bundled food lists are indexed the first time each is used, about half a second of work on a server that
 * just started. A chat reply spends seconds waiting on the database and the AI, so the indexing runs inside
 * those waits. The answers are thrown away: this changes when the work happens, never what a lookup returns.
 */
export function warmFoodTables() {
  warming ??= (async () => {
    const steps = [
      () => readSpokenMeal('2 eggs and toast'),
      () => readSpokenOrder('burger king fries'),
      () => unheardOfDish('zorbin rice'),
      () => buildFoodSearchResponse({ query: '2 eggs', customFoods: [], favoriteMeals: [], recentMeals: [] }, {
        providers: [usdaTableProvider], bundledAnswerIsEnough: true, ai: { resolveQuery: async () => null, rankCandidates: async () => null },
      }),
    ];
    for (const step of steps) {
      // Step aside between lists so a database or AI answer that has arrived is handled first.
      await new Promise((resolve) => setImmediate(resolve));
      try {
        await step();
      } catch {
        // The real lookup builds the list itself and reports its own errors.
      }
    }
  })();
  return warming;
}
