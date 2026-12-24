export type FoodDataCredit = { match: string; text: string; href: string; licence?: string };

/**
 * Credit lines the food databases ask for. fatsecret's free plans require this exact linked text wherever its
 * content is shown, so don't reword it. The iPhone app has the same list in FoodDataCredit (MealReviewCard.swift).
 */
export const foodDataCredits: FoodDataCredit[] = [
  { match: 'usda', text: 'USDA FoodData Central', href: 'https://fdc.nal.usda.gov/' },
  { match: 'fatsecret', text: 'Powered by fatsecret Platform API', href: 'https://platform.fatsecret.com' },
  {
    match: 'open food facts',
    text: 'Open Food Facts',
    href: 'https://world.openfoodfacts.org',
    licence: 'https://opendatacommons.org/licenses/odbl/1-0/',
  },
];

/** Credits that must appear next to these foods. USDA data is public domain and needs none. */
export function creditsFor(items: { source_name?: string | null; provider_used?: string | null }[]) {
  const sources = items.map((item) => `${item.source_name ?? ''} ${item.provider_used ?? ''}`.toLowerCase().replaceAll(/[-_]/g, ' '));
  return foodDataCredits.filter(({ match }) => match !== 'usda' && sources.some((source) => source.includes(match)));
}
