import type { ParsedFoodItem } from '@/lib/ai/types';
import menu from '@/data/menu-portions.json';
import { findCatalogFoodById, scaleCatalogFood, scaleParsedFoodItem } from './catalog';

// Anchored names keep different flavors, menu sizes and preparation requests out.
const dishes: [RegExp, keyof typeof menu][] = [
  [/^(?:full size )?butterfinger(?: bars?)?$/, 'butterfinger'],
  [/^(?:shake shack )?(?:single )?shack ?burgers?$/, 'shack'],
  [/^(?:taco bell )?cheesy gordita crunch(?:es)?$/, 'gordita'],
  [/^costco (?:food court )?hot ?dogs?$/, 'costco'],
  [/^krispy kreme (?:original glazed(?: do(?:ugh)?nuts?)?|glazed do(?:ugh)?nuts?)$/, 'glazed'],
  [/^(?:starbucks )?grande (?:psl|pumpkin spice latte)s?(?: with (?:whip|whipped cream))?(?: from starbucks)?$/, 'psl'],
  [/^(?:cup of )?(?:nissin )?(?:chicken cup noodles|cup noodles chicken)$/, 'noodles'],
  [/^(?:cans? of )?(?:mountain|mtn) dew$/, 'dew'],
  [/^(?:cans? of )?monster (?:zero )?ultra white$/, 'ultra'],
  [/^cups? (?:of )?(?:oatly (?:original )?oat ?milk|oat ?milk original)$/, 'oatly'],
  [/^cups? (?:of )?silk unsweetened almond ?milk$/, 'silk'],
];

// A comparable label supplies the numbers, not the identity. Do not attach its
// catalog ID or invent its flavor when a user only named the product family.
const comparable: [RegExp, string, string, string, string, number][] = [
  [/^peppermint patt(?:y|ie)$/, 'snack_york_peppermint_pattie', 'Peppermint patty', 'patty', 'one 34 g patty', 1],
  [/^nutter butter cookies?$/, 'snack_nutter_butter', 'Nutter Butter cookies', 'cookie', 'two cookies per 25 g pack', 0.5],
  [/^quest bars?$/, 'quest_protein_bar', 'Quest protein bar', 'bar', 'one standard protein bar', 1],
  [/^clif bars?$/, 'clif_bar_chocolate_chip', 'Clif Bar', 'bar', 'one standard 68 g bar', 1],
  [/^rx ?bars?$/, 'rxbar_chocolate_sea_salt', 'RXBAR', 'bar', 'one standard 52 g bar', 1],
  [/^kind bars?$/, 'snack_kind_dark_chocolate_nuts_and_sea_salt', 'KIND bar', 'bar', 'one 40 g nut bar', 1],
  [/^uncrustables?$/, 'snack_uncrustables_grape', 'Uncrustables', 'sandwich', 'one 58 g sandwich', 1],
  [/^packs? of nature valley crunchy bars$/, 'snack_nature_valley_oats_and_honey', 'Nature Valley crunchy bars', 'pack', 'two bars per pack', 1],
  [/^(?:regular )?bags? of (?:plain|milk chocolate) m&m'?s$/, 'snack_m_m_s_milk_chocolate', "Milk chocolate M&M's", 'bag', 'one regular 48 g bag', 48 / 30],
  [/^small bags? of lay'?s original(?: chips)?$/, 'lays_classic_potato_chips', "Lay's Original chips", 'bag', 'one 28 g bag', 1],
  [/^snack bags? of cheez-?its?$/, 'cheezit_original', 'Cheez-It crackers', 'bag', 'one 30 g bag', 1],
];

export function menuPortion(text: string, name: string, quantity: number): ParsedFoodItem | null {
  const common = {
    quantity: 1, original_user_text: text, userTextSpan: text, matched_query: text,
    source_type: 'GENERIC_REFERENCE', confidence_label: 'Estimated', is_trusted: false,
    match_type: 'generic_estimate', used_ai_fallback: false,
  } as const;
  const key = dishes.find(([pattern]) => pattern.test(name))?.[1];
  if (key) {
    const { name: food_name, unit, basis, calories, protein, carbs, fat, fiber, sugar, sodium } = menu[key];
    const display = key === 'oatly' && !name.includes('oatly') ? 'Original oat milk'
      : key === 'noodles' && !name.includes('nissin') ? 'Chicken Cup Noodles'
      : key === 'psl' && !name.includes('starbucks') ? 'Grande Pumpkin Spice Latte' : food_name;
    return scaleParsedFoodItem({
      ...common, food_name: display, unit, calories, protein, carbs, fat, fiber, sugar, sodium,
      source_name: food_name + ' reference', sourceId: 'menu-' + key, notes: 'Assumed ' + basis + (display === food_name ? '.' : ' using ' + food_name + ' as a reference.'),
    }, quantity);
  }

  const match = comparable.find(([pattern]) => pattern.test(name));
  if (match) {
    const [, id, food_name, unit, basis, factor] = match;
    const row = findCatalogFoodById(id);
    if (!row) return null;
    const { calories, protein, carbs, fat, fiber, sugar, sodium } = scaleCatalogFood(row, row.servingQuantity * factor);
    return scaleParsedFoodItem({
      ...common, food_name, unit, calories, protein, carbs, fat, fiber, sugar, sodium,
      sourceId: 'menu-comparison-' + id, source_name: row.canonicalName + ' label comparison',
      notes: 'Assumed ' + basis + ' using ' + row.canonicalName + ' as a reference.',
    }, quantity);
  }

  const size = name.match(/^(?:starbucks )?(tall|venti) caramel macchiatos?$/)?.[1];
  if (size) {
    const grande = findCatalogFoodById('starbucks_caramel_macchiato_grande');
    if (!grande) return null;
    const oz = size === 'tall' ? 12 : 20;
    const { calories, protein, carbs, fat, fiber, sugar, sodium } = scaleParsedFoodItem(
      scaleCatalogFood(grande, 1), oz / 16);
    return scaleParsedFoodItem({
      ...common, food_name: (name.includes('starbucks') ? 'Starbucks ' : '') + size + ' caramel macchiato', unit: 'drink',
      calories, protein, carbs, fat, fiber, sugar, sodium,
      sourceId: 'menu-comparison-' + grande.id, source_name: 'Starbucks Grande Caramel Macchiato comparison',
      notes: 'Assumed a hot ' + oz + ' fl oz drink scaled from the 16 fl oz grande.',
    }, quantity);
  }
  return null;
}
