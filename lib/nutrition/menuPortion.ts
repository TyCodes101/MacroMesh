import type { ParsedFoodItem } from '@/lib/ai/types';
import menu from '@/data/menu-portions.json';
import receipts from '@/data/chain-receipts.json';
import { findCatalogFoodById, scaleCatalogFood, scaleParsedFoodItem } from './catalog';

const restaurantPortions: [RegExp, string][] = [
  [/^chick fil a (?:(grilled) )?nuggets (8|12) count$/, 'chickfila_nuggets'],
  [/^chick fil a (small|medium|large) waffle (?:potato )?fries$/, 'chickfila_waffle_fries'],
  [/^starbucks (tall|grande|venti) (?:caff[eé] )?lattes?$/, 'starbucks_latte'],
  [/^starbucks (grande) caramel macchiatos?$/, 'starbucks_caramel_macchiato'],
  [/^subway (6 inch|footlong) (?:italian )?b ?m ?t(?: subs?| sandwiches?)?$/, 'subway_italian_bmt'],
  [/^subway (6 inch|footlong) meatball marinara(?: subs?| sandwiches?)?$/, 'subway_meatball_marinara'],
  [/^subway (6 inch|footlong) spicy italian(?: subs?| sandwiches?)?$/, 'subway_spicy_italian'],
  [/^subway (6 inch|footlong) (?:oven roasted )?turkey(?: subs?| sandwiches?)?$/, 'subway_turkey'],
  [/^subway (6 inch|footlong) steak philly(?: subs?| sandwiches?)?$/, 'subway_steak_philly'],
  [/^subway (6 inch|footlong) tuna(?: subs?| sandwiches?)?$/, 'subway_tuna'],
  [/^subway (6 inch|footlong) veggie deli(?:te|ght)(?: subs?| sandwiches?)?$/, 'subway_veggie_delite'],
  [/^subway (6 inch|footlong) (?:sweet onion )?chicken teriyaki(?: subs?| sandwiches?)?$/, 'subway_sweet_onion_chicken_teriyaki'],
  [/^subway (6 inch|footlong) cold cut combo(?: subs?| sandwiches?)?$/, 'subway_cold_cut_combo'],
  [/^subway (6 inch|footlong) black forest ham(?: subs?| sandwiches?)?$/, 'subway_black_forest_ham'],
  [/^subway (6 inch|footlong) roast beef(?: subs?| sandwiches?)?$/, 'subway_roast_beef'],
  [/^subway (6 inch|footlong) grilled chicken(?: subs?| sandwiches?)?$/, 'subway_grilled_chicken'],
  [/^subway (6 inch|footlong) chicken (?:and |& )?bacon ranch(?: subs?| sandwiches?)?$/, 'subway_chicken_bacon_ranch'],
  [/^subway (6 inch|footlong) (?:subway )?club(?: subs?| sandwiches?)?$/, 'subway_club'],
  [/^chipotle (?:roasted chili )?corn salsa$/, 'chipotle_corn_salsa'],
  [/^chipotle steak$/, 'chipotle_steak'],
  [/^chipotle chicken$/, 'chipotle_chicken'],
  [/^chipotle white rice$/, 'chipotle_white_rice'],
  [/^cava grilled chicken$/, 'cava_grilled_chicken'],
  [/^panda express orange chicken$/, 'pandaexpress_orange_chicken'],
  [/^panda express chow mein$/, 'pandaexpress_chow_mein'],
  [/^panda express beijing beef$/, 'pandaexpress_beijing_beef'],
];
const menuChains = 'chick fil a|starbucks|subway|chipotle|cava|panda express';
const countWords = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const receiptById: Record<string, { basis: string; publishedServing?: string }> = receipts;
const portionAside = /, (?:i (?:had|ate) )?(half an? order|one (?:standard )?serving)$/;

export function isRestaurantPortionAside(food: string, aside: string): boolean {
  const described = `${food}, ${aside}`;
  return portionAside.test(described.toLowerCase()) && Boolean(exactRestaurantPortion(described));
}

/** Full menu item only, keeping its size separate from the number of servings. */
export function exactRestaurantPortion(text: string): ParsedFoodItem | null {
  let order = text.toLowerCase().trim().replace(/\bchipotle[’']s\b/g, 'chipotle').replace(/[’']/g, '').replace(/[.!]$/, '')
    .replace(/-/g, ' ').replace(/\b(?:foot long|12 inch)\b/g, 'footlong')
    .replace(/\bsix inch\b/g, '6 inch').replace(/\s+(?:today|for lunch|for dinner)$/, '')
    .replace(/^my (?:sandwich|sub|order)(?: today)? was /, '')
    .replace(/^(?:just the|the whole|the) /, '').replace(/^from (?!.*\bfrom\b)/, '').replace(/\s+/g, ' ');
  order = order.replace(/^(8|12) (?:count|piece) chick fil a ((?:grilled )?nuggets)$/, 'chick fil a $2 $1 count')
    .replace(/^chick fil a (8|12) (?:count|piece) ((?:grilled )?nuggets)$/, 'chick fil a $2 $1 count');
  const statedMass = order.match(/\s*\((\d+(?:\.\d+)? (?:g|oz))\)$/);
  if (statedMass) order = order.slice(0, statedMass.index);
  const trailingServing = order.match(portionAside);
  if (trailingServing) order = order.slice(0, trailingServing.index);
  let quantity = 1;
  const amount = order.match(/^(double|half|\d+(?:\.\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten) (?!inch\b)(?:(?:standard )?(?:orders?|servings?|scoops?|sides?) (?:of )?|of )?/);
  if (amount) {
    const value = amount[1];
    quantity = value === 'double' ? 2 : value === 'half' ? 0.5 : value === 'a' || value === 'an' ? 1
      : /^\d/.test(value) ? Number(value) : countWords.indexOf(value);
    order = order.slice(amount[0].length);
  }
  if (trailingServing) {
    if (amount && quantity !== 1) return null;
    quantity = trailingServing[1].startsWith('half') ? 0.5 : 1;
  }
  order = order.replace(new RegExp(`^(.+?) (?:at |from )?(${menuChains})$`), '$2 $1')
    .replace(/\b(small|medium|large) order of /, '$1 ')
    .replace(new RegExp(`^((?:medium|large|small|tall|grande|venti|footlong|6 inch)) (${menuChains}) `), '$2 $1 ')
    .replace(new RegExp(`^(${menuChains}) (.+?) (footlong|6 inch)$`), '$1 $3 $2')
    .replace(/^chipotle(?: today)?, double (?:portion|serving) of /, 'chipotle double portion of ');
  if (/^chipotle double portion of /.test(order)) {
    if (amount || trailingServing) return null;
    quantity = 2;
    order = order.replace('double portion of ', '');
  }
  if (!(quantity > 0 && quantity <= 20)) return null;
  for (const [pattern, id] of restaurantPortions) {
    const match = pattern.exec(order);
    if (!match) continue;
    if (id === 'chickfila_nuggets') {
      if (amount || trailingServing || statedMass) return null;
      const count = Number(match[2]);
      const box = findCatalogFoodById(`chickfila_${match[1] ? 'grilled_' : ''}nuggets_${count}`);
      return box ? { ...scaleCatalogFood(box, count, 'count'), original_user_text: text, userTextSpan: text, matched_query: text } : null;
    }
    const size = match[1];
    const suffix = id.startsWith('subway_') ? (size === '6 inch' ? '_6in' : '_footlong')
      : id.startsWith('starbucks_') ? '_' + size
      : id === 'chickfila_waffle_fries' && size !== 'medium' ? '_' + size : '';
    const rowId = id + suffix;
    const row = findCatalogFoodById(rowId);
    if (!row) return null;
    if (statedMass && (quantity !== 1 || receiptById[rowId]?.publishedServing !== statedMass[1])) return null;
    const item = scaleCatalogFood(row, quantity * row.servingQuantity, row.servingUnit);
    return { ...item, original_user_text: text, userTextSpan: text, matched_query: text };
  }
  return null;
}

/** Split only when every component independently resolves to an exact menu row. */
export function exactRestaurantMeal(text: string): ParsedFoodItem[] | null {
  if (text.length > 300 || /[?;]/.test(text)) return null;
  const clean = text.toLowerCase().replace(/-/g, ' ').replace(/[’']/g, '').replace(/\s+for (?:dinner|lunch|breakfast)[.!]?$/, '');
  const chainPattern = new RegExp(`\\b(?:${menuChains})\\b`, 'g');
  const chains = new Set(clean.match(chainPattern));
  if (!chains.size) return null;
  const chain = chains.size === 1 ? [...chains][0] : null;
  const description = clean.replace(new RegExp(`^(?:from )?(?:${menuChains}):\\s*`), '');
  const portions = description.split(/\s*(?:,\s*(?:and\s+)?|\+|\band\b|\bwith\b)\s*/);
  if (portions.length < 2 || portions.length > 10 || portions.some(p => !p)) return null;
  const items: ParsedFoodItem[] = [];
  for (const portion of portions) {
    const hasChain = new RegExp(`\\b(?:${menuChains})\\b`).test(portion);
    const item = exactRestaurantPortion(hasChain || !chain ? portion : portion + ' from ' + chain);
    if (!item) return null;
    items.push(item);
  }
  return items;
}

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
