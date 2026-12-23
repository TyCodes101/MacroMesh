import { usdaTableItemFor } from '@/lib/nutrition/providers/usdaTable';
import { mealDescription, resolveWeighedMeal } from './weighedFood';
import { detectBrands } from './trust/brandLexicon';
import { normalizeKnownFoodTypos } from './trust/foodVocabulary';
import { menuReference, weighedReference } from './srReference';
import { computeAmount } from './ir/amountMath';
import { emptyIrItem, field } from './ir/mealIr';
import { exactRestaurantPortion, menuPortion } from './menuPortion';
import { measuredSideFrame } from '@/lib/ai/mealFraming';
import { exactCountedMenuMention, splitFoodMentionClauses } from '@/lib/ai/foodMentions';
import { countedSnackAliases, normalizeSingleSnack } from './snackIdentity';
import { crunchwrapReference } from './restaurantPortions';
import { detectKnownFoodEstimates, messageHasPackagedBrandCue, messageHasRestaurantCue, extractCommonServings } from './knownFoodFallback';
import references from '@/data/portion-references.json';
import { getCatalogFoods, findCatalogFoodByAlias, findCatalogFoodById, scaleCatalogFood, scaleParsedFoodItem, snackLabel } from './catalog';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { normalizeQuantityNotation, normalizeQuantityUnit, parseCount } from './quantityText';

const WEIGHED_UNIT = /^(?:g|kg|oz|lbs?)$/;

// USDA SR Legacy, April 2018. Measures refer to the named preparation only.
// Whole-phrase matching prevents "milk" from swallowing a brand or "oats" from swallowing a bar.
const portions = references.map(row => ({ ...row, pattern: new RegExp('^(?:' + row.match + ')$') }));
// Preserve existing catalog routing for established portion references.
const existingIds = new Set(references.map(row => String(row.fdcId)));
export function isSupplementalMenuItem(item: ParsedFoodItem) {
  return item.source_type === 'GENERIC_REFERENCE' && !!item.sourceId &&
    !existingIds.has(item.sourceId) && item.source_name?.startsWith('USDA FoodData Central SR Legacy') &&
    !['g', 'oz'].includes(item.unit);
}

const quantityPattern = /^(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|half|quarter|an?)(?:\s+of)?(?:\s+an?)?(?:\s+|(?=\d*(?:g|oz)\b))(.+)$/;
const measurePattern = /^(cups?|c|g|grams?|oz|ounces?|fl oz|fluid ounces?|tbsp|tablespoons?|tsp|teaspoons?|slices?|pieces?|cans?|glasses|glass|containers?|dozen)\s+(?:of\s+)?(.+)$/;
const weight: Record<string, number> = { g: 1, oz: 28.35 };

export function portionReference(text: string, allowEggCount = false): ParsedFoodItem | null {
  const normalized = normalizeQuantityNotation(text.toLowerCase().replace(/^\.(?=\d)/, '0.').replace(/^(\S+) (?:oz|ounces?) oj$/, '$1 fl oz orange juice')
    // Metric drinks: "200 ml orange juice" is 6.8 fl oz, "1 liter of water" 33.8.
    .replace(/^(\d+(?:\.\d+)?) ?(ml|milliliters?|millilitres?|l|liters?|litres?) (?:of )?/, (_, amount: string, unit: string) =>
      Math.round(Number(amount) * (/^l|^li/.test(unit) && unit !== 'ml' ? 1000 : 1) / 29.5735 * 10) / 10 + ' fl oz ').replace(/(\w)-(?=[a-z])/g, '$1 ')
    .replace(/\b80\/20\b/g, '80 percent lean').replace(/^(eleven|twelve|thirteen|fourteen|fifteen|sixteen)\b/,
      word => String(11 + ['eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen'].indexOf(word)))).trim();
  const parsed = normalized.match(quantityPattern);
  if (!parsed || Number(parsed[1]) === 0 || /^quarter pounder/.test(normalized)) return null;
  const [, count, rest] = parsed;
  const measure = rest.match(measurePattern);
  const food = measure?.[2] ?? rest;
  // Keep existing household measures consistent with the single-food parser.
  if (/^(?:(?:raw )?almonds|(?:cooked )?quinoa)$/.test(food) &&
      (!measure || (!weighedReference(food) && /^(?:g|grams?|oz|ounces?)$/.test(measure[1])) || /^(?:cups?|c|tbsp|tablespoons?|tsp|teaspoons?)$/.test(measure[1]))) {
    const canonical = [parseCount(count), measure?.[1] === 'c' ? 'cup' : measure?.[1], food].filter(Boolean).join(' ');
    return extractCommonServings(canonical, text).items[0] ?? null;
  }
  const size = food.match(/^(small|medium|large) (.+)$/);
  const simple = food.replace(/^(?:raw|fresh|uncooked) /, '').replace(/ (?:slices|segments|sections|cubes|sticks)$/, '');
  const cut = measure && /^(?:g|grams?|oz|ounces?)$/.test(measure[1]) ? food.replace(/^(?:grated|shredded|sliced|diced|chopped) /, '') : food;
  const footlong = /^subway 12 inch /.test(food) && !measure;
  const lookup = footlong ? food.replace('12 inch', '6 inch') : food;
  const row = portions.find(entry => entry.pattern.test(lookup) || (cut !== food && entry.pattern.test(cut)) ||
    (size && Object.hasOwn(entry.grams, size[1]) && entry.pattern.test(size[2]))) ??
    // Only preparation-neutral cuts of raw produce may use the raw weight row.
    (measure && /^(?:g|grams?|oz|ounces?)$/.test(measure[1]) ? portions.find(entry =>
      /^(?:Raw |Yellow peach|Honeydew melon|Mandarin orange|Pink grapefruit|Red bell pepper|White mushrooms|Zucchini|Romaine lettuce)/i.test(entry.name) &&
      entry.pattern.test(simple.replace(/^baby spinach$/, 'spinach'))) : undefined) ??
    (measure && /^(?:g|grams?|oz|ounces?)$/.test(measure[1]) ? weighedReference(food) : undefined) ??
    menuReference(food, measure?.[1]);
  if (!row) return null;
  // The existing egg parser has a count-based serving. Use SR for weighed portions.
  if (!measure && /boiled eggs?$/.test(food)) {
    if (!allowEggCount || parseCount(count) > 100) return null;
    const egg = detectKnownFoodEstimates(parseCount(count) + ' ' + food.replace(/^large /, ''))[0];
    return egg ? { ...egg, original_user_text: text, userTextSpan: text } : null;
  }

  const grams: Record<string, number | undefined> = row.grams;
  const [piece] = Object.keys(grams);
  const sized = size && grams[size[1]] ? size[1] : null;
  const byCount = !measure || measure[1] === 'dozen';
  if (byCount && !sized && ['g', 'oz', 'cup', 'tbsp', 'tsp', 'slice', 'container', 'floz'].includes(piece)) return null;
  if (measure?.[1] === 'dozen' && piece !== 'egg') return null;
  const rawUnit = measure?.[1] ?? '';
  const aliases: Record<string, string> = { c: 'cup', glasses: 'glass', containers: 'container', cans: 'can' };
  const unit = byCount ? (sized && piece === 'g' ? 'serving' : piece) : /^(fl oz|fluid ounce)/.test(rawUnit) || (rawUnit === 'oz' && grams.floz) ? 'fl oz'
    : /^pieces?$/.test(rawUnit) && piece === 'slice' ? 'slice'
    : aliases[rawUnit] ?? normalizeQuantityUnit(rawUnit) ?? rawUnit;
  const perUnit = byCount && sized ? grams[sized] : unit === 'fl oz' ? grams.floz
    : unit === 'oz' && grams.floz ? undefined : weight[unit] ?? grams[unit];
  if (!perUnit) return null;
  const quantity = parseCount(count) * (measure?.[1] === 'dozen' ? 12 : 1);
  const amount = perUnit * quantity * (footlong ? 2 : 1);
  if (amount > 2000 || amount < 0.1 || (byCount && quantity > 100)) return null;

  const n = row.per100g;
  const ir = emptyIrItem('reference', text);
  ir.amount = field({ qty: amount, unit: 'g' }, 'deterministic');
  const { nutrition } = computeAmount(ir, { kind: 'generic', per100g: {
    kcal: n.calories, proteinG: n.protein, carbsG: n.carbs, fatG: n.fat,
    fiberG: n.fiber, sugarG: n.sugar, sodiumMg: n.sodium,
  } });
  const label = 'aliases' in row && row.aliases.length
    ? food.charAt(0).toUpperCase() + food.slice(1)
    : footlong ? row.name.replace('6 inch', '12 inch') : food === 'cooked oats' ? 'Cooked oats in water'
    : sized ? sized + ' ' + row.name.toLowerCase() : row.name;
  return {
    food_name: label, quantity, unit, calories: nutrition.kcal,
    protein: nutrition.proteinG, carbs: nutrition.carbsG, fat: nutrition.fatG,
    fiber: nutrition.fiberG ?? 0, sugar: nutrition.sugarG ?? 0, sodium: nutrition.sodiumMg ?? 0,
    normalizedGrams: Math.round(amount * 100) / 100, original_user_text: text, userTextSpan: text,
    source_type: 'GENERIC_REFERENCE', source_name: 'USDA FoodData Central SR Legacy ' + row.fdcId,
    sourceId: String(row.fdcId), provider_used: 'database-match', matched_query: text,
    match_type: 'generic_estimate', used_ai_fallback: false, confidence_label: 'Estimated', is_trusted: false,
    notes: 'Estimated as ' + ('aliases' in row ? row.name : label).toLowerCase() + ' using about ' + Math.round(amount * 10) / 10 + ' g.',
  };
}

// These are serving assumptions for the offline parser, never verified identities.
const catalogNames: Array<[RegExp, string]> = [
  [/^(?:cfa|chick[ -]?fil[ -]?a) (?:original )?(?:chicken )?sandwich(?:es)?$/, 'chickfila_sandwich'],
  [/^(?:starbucks |sbux )?(?:tall (?:2% )?latte|latte tall)$/, 'starbucks_latte_tall'],
  [/^(?:starbucks |sbux )?(?:grande (?:2% )?latte|latte grande)$/, 'starbucks_latte_grande'],
  [/^(?:starbucks |sbux )?(?:venti (?:2% )?latte|latte venti)$/, 'starbucks_latte_venti'],
  [/^(?:(?:mickey ds|mcd's|mcdonald'?s) )?big macs?$/, 'mcdonalds_big_mac'],
  [/^(?:(?:mickey ds|mcd's|mcdonald'?s) )?mcchickens?$/, 'mcdonalds_mcchicken'],
  [/^(?:starbucks )?grande caramel macchiato$/, 'starbucks_caramel_macchiato_grande'],
  [/^bag of swedish fish$/, 'snack_swedish_fish'],
  [/^almond joy(?: bars?)?$/, 'snack_almond_joy'],
  [/^baby ruth bars?$/, 'snack_baby_ruth'],
  [/^eggo (?:homestyle )?waffles?$/, 'snack_eggo_homestyle'],
  [/^(?:mini )?babybels?(?: original)?(?: cheese rounds?)?$/, 'snack_babybel_original'],
  [/^(?:grape uncrustables?|(?:smucker'?s )?uncrustables? pb&j grape)$/, 'snack_uncrustables_grape'],
  [/^kind dark chocolate nuts (?:and|&) sea salt (?:protein )?bars?$/, 'snack_kind_dark_chocolate_nuts_and_sea_salt'],
  [/^pack of reese'?s (?:peanut butter )?cups$/, 'snack_reese_s_peanut_butter_cups'],
  [/^(?:taco bell )?crunchy tacos?$/, 'tacobell_crunchy_taco'],
  [/^kit ?kat (?:4 finger )?bar$/, 'snack_kit_kat'],
  [/^quest cookies (?:and|&) cream (?:protein )?bars?$/, 'snack_quest_cookies_and_cream'],
  [/^(?:full size )?snickers bars?$|^full size snickers$/, 'snack_snickers'],
  [/^reese'?s peanut butter cups 2 pack$/, 'snack_reese_s_peanut_butter_cups'],
  [/^1 oz bag of lay'?s classic chips$/, 'lays_classic_potato_chips'],
  [/^nature valley oats (?:n|and) honey bar pack$/, 'snack_nature_valley_oats_and_honey'],
  [/^bottle of gatorade fruit punch$/, 'gatorade_bottle'],
  [/^can of celsius$/, 'celsius_energy_drink'],
  [/^oreos?(?: cookies?)?$/, 'oreo_cookies'],
  [/^(?:chocolate sea salt rx ?bar|rx ?bar chocolate sea salt)$/, 'rxbar_chocolate_sea_salt'],
  [/^(?:chocolate chip clif bars?|clif bar chocolate chip)$/, 'clif_bar_chocolate_chip'],
  [/^celsius(?: energy drink)?$/, 'celsius_energy_drink'],
  [/^(?:can of )?(?:coke zero|coca cola zero)$/, 'coke_zero_can'],
  [/^(?:can of )?diet coke$/, 'diet_coke_can'],
  [/^orange chicken from panda(?: express)?$/, 'pandaexpress_orange_chicken'],
];

// Single-item lookups already resolve these through the normal catalog path.
const mealAliases: Array<[RegExp, string]> = [
  [/^fairlife core power 26g protein shake$/, 'corepower_protein_shake'],
  [/^chobani fruit on the bottom strawberry$/, 'chobani_strawberry_greek_yogurt'],
  [/^core power 26g chocolate$/, 'corepower_protein_shake'],
  [/^core power elite 42g$/, 'corepower_elite_42g'],
  [/^20 (?:fl )?oz gatorade$/, 'gatorade_bottle'],
  [/^6[ -]inch turkey sub from subway$/, 'subway_turkey_6in'],
  [/^(?:1 oz bag of nacho cheese doritos|small bag of doritos nacho cheese)$/, 'doritos_nacho_cheese'],
  [/^bag of goldfish crackers$/, 'goldfish_crackers'],
  [/^1 oz cheez-it pack$/, 'cheezit_original'],
  [/^chobani strawberry greek yogurt cup$/, 'chobani_strawberry_greek_yogurt'],
  [/^(?:popeyes (?:classic )?chicken sandwich|classic chicken sandwich from popeyes)$/, 'popeyes_chicken_sandwich'],
  [/^(?:medium waffle (?:potato )?fries from chick[ -]?fil[ -]?a|chick[ -]?fil[ -]?a medium waffle (?:potato )?fries)$/, 'chickfila_waffle_fries'],
  [/^(?:a )?big mac from mcdonald'?s$/, 'mcdonalds_big_mac'],
  [/^panda express orange chicken$/, 'pandaexpress_orange_chicken'],
  [/^(?:panda express chow mein|side of chow mein from panda express)$/, 'pandaexpress_chow_mein'],
];

// Each assumption names both the requested food and the reference actually scaled.
// Keep the comparison out of the product catalog and never imply a verified brand.
const comparisons: [RegExp, string, string, string][] = [
  [/^(?:box of )?mike (?:and|n|&) ikes?(?: candy)?$/, 'Mike and Ike candy', 'box', '51 g jelly beans'],
  [/^(?:handful of )?peach rings(?: candy)?$/, 'Peach rings', 'handful', '40 g jelly beans'],
  [/^(?:box of cracker jacks?|cracker jacks? snack box)$/, 'Cracker Jack', 'box', '1 oz caramel popcorn with peanuts'],
  [/^marie callender'?s chicken pot pie$/, "Marie Callender's chicken pot pie", 'pie', '1 chicken pot pie'],
  [/^(?:small order of sweet potato fries|sweet potato fries side)$/, 'Sweet potato fries', 'order', '140 g frozen sweet potato fries'],
  [/^buffalo (?:chicken )?wings?$/, 'Buffalo chicken wings', 'wing', '30 g fried chicken wing meat and skin'],
  [/^pigs? in a blanket$/, 'Pigs in a blanket', 'piece', '22 g sausage biscuit'],
  [/^(?:mug of )?hot (?:chocolate|cocoa)(?: made with milk)?$/, 'Hot cocoa with milk', 'mug', '1 cup hot cocoa made with milk'],
  [/^root beer can$/, 'Root beer', 'can', '12 fl oz root beer'],
];

function comparisonPortion(text: string, name: string, quantity: number): ParsedFoodItem | null {
  const match = comparisons.find(([pattern]) => pattern.test(name));
  if (!match) return null;
  const [, food_name, unit, basis] = match;
  const base = portionReference(basis);
  if (!base) return null;
  return {
    ...scaleParsedFoodItem({ ...base, quantity: 1, unit }, quantity),
    food_name, original_user_text: text, userTextSpan: text, matched_query: text,
    sourceId: 'menu-comparison-sr-' + base.sourceId,
    normalizedGrams: base.normalizedGrams ? base.normalizedGrams * quantity : undefined,
    notes: 'Estimated each ' + unit + ' using ' + basis + ' as a comparison.',
  };
}

// Move trailing weights in front of their own food. Do not turn a per-piece
// amount into a package total, or multiply an explicit total by a count again.
function normalizeServing(phrase: string) {
  phrase = phrase
    .replace(/^(?:i (?:had|ate|drank|ordered)|my (?:afternoon )?snack was|late snack|dinner was|a snack of) /, '')
    .replace(/ (?:for dipping|too|for lunch|for dinner|for breakfast)$/, '')
    .replace(/^a (?:cup|c) and a half (?:of )?/, '1.5 cups ')
    .replace(/^a (half|quarter) (?:a )?/, '$1 ')
    .replace(/^a whole cup /, '1 cup ')
    .replace(/^(\d+(?:\.\d+)?)\s*(kg|kilograms?|lbs?|pounds?) (?:of )?/, (_, n, unit) =>
      Number(n) * (unit.startsWith('k') ? 1000 : 453.592) + ' g ')
    .replace(/^(\d+(?:\.\d+)?)\s*(g|grams?|oz|ounces?) (?:piece|wedge|slice|portion|serving) of /, '$1 $2 ')
    .replace(/^(?:a|one) (?:wedge|piece|bowl|side|portion|serving) of (.+?) (?:weighing )?\(?(\d+ ?(?:g|grams?|oz))\)?$/, '$2 $1')
    .replace(/^(?:a |one )?(\d+(?:\.\d+)?) (fl oz|oz) (?:glass|cup) of /, '$1 $2 ')
    .replace(/^(?:a |one )?(\d+)\s*(?:grams?|g) (?:piece|portion|serving|wedge) of /, '$1 g ')
    .replace(/^(?:a |one )?(\d+) (?:gram|g) /, '$1 g ')
    .replace(/^(?:(?:a|one) )?(small|medium|large) order of /, '$1 ')
    .replace(/^(.*) (?:with )?no yolks$/, '$1')
    .replace(/,\s+(peeled|lean only|no toppings)$/, ' $1')
    .replace(/ (?:peeled)$/, '');
  const total = phrase.match(/^(?:\d+|one|two|three|four) ([a-z ]+) \((\d+(?:\.\d+)? ?g) total\)$/);
  if (total) return total[2] + ' ' + total[1];
  const weightLast = phrase.match(/^(?:a scoop of )?([a-z][a-z' -]+?)(?:,? | - )\(?(\d+(?:\.\d+)? ?(?:g|grams?|oz))\)?$/);
  if (weightLast) return weightLast[2] + ' ' + weightLast[1];
  return phrase;
}

// Normalize a trailing restaurant name only for a full match against its own menu.
function menuServing(phrase: string) {
  phrase = phrase.replace(/\bbk\b/, 'burger king')
    .replace(/^(?:i )?got (?:a |an )?/, '')
    .replace(/^(?:ate|had) (?=one )/, '')
    .replace(/ (?:from|at) the bell$/, ' from taco bell')
    .replace(/^(.+) (mcdonald'?s|taco bell|burger king|kfc|popeyes)$/, (_, dish, brand) =>
      /\b(?:from|at)$/.test(dish) ? dish + ' ' + brand : dish + ' from ' + brand)
    .replace(/^(\d+|one|two|three|four|five|six|seven|eight|an?) (thin (?:and|&) crispy|thin crust|pan|hand tossed|deep dish) (slices?) (?:of |from )?(?:a )?/, '$1 $3 $2 ')
    .replace(/^(\d+(?:\.\d+)?)\s*(g|grams?|oz|ounces?) (?:of )?/, '$1 $2 ')
    .replace(/^(\d+(?:\.\d+)? (?:g|grams?|oz|ounces?) )(small|medium|large) (burger king|mcdonald'?s) /, '$1$3 $2 ')
    // Compare by mass only. Without a diameter we cannot infer the size of a slice.
    .replace(/^(\d+(?:\.\d+)? (?:g|grams?|oz|ounces?) domino'?s )((?:crunchy )?thin crust )/, (_, prefix, crust) => prefix + '14 inch ' + crust)
    .replace(/^small (?:order of )?burger king fries$/, 'burger king small fries')
    .replace(/^(\d+|one|two|three|four) slices? (?:from|of) (?:a )?(\d+) inch (domino'?s) /, '$1 slices $3 $2 inch ')
    .replace(/^(?:a |one )?footlong subway /, '1 subway 12 inch ')
    .replace(/^subway (\d+) inch /, 'one subway $1 inch ')
    .replace(/^(?:a |one )?(small|medium|large) (burger king|mcdonald'?s) /, '$2 $1 ')
    .replace(/^(popeye'?s mild fried chicken), (\w+) /, '$2 $1 ');
  const tail = phrase.match(/^(.+?) (?:at|from) (mcdonald'?s|taco bell|burger king|wendy'?s|popeye'?s|kfc|subway)(.*)$/);
  if (!tail) return phrase;
  const [, dish, chain, rest] = tail;
  const parsed = dish.match(/^((?:\d+|one|two|three|four|five|six|seven|eight|nine|ten|an?) (?:piece )?)?(.+)$/);
  if (!parsed) return phrase;
  const [, count, food] = parsed;
  const weight = food.match(/^(g|grams?|oz|ounces?) (?:of )?(.+)$/);
  return (count ?? '') + (weight ? weight[1] + ' ' : '') + chain + ' ' + (weight?.[2] ?? food) + rest;
}

// Compare all variant words. Never infer a pack count from a piece count.
const snackRows = getCatalogFoods().filter(row => row.id.startsWith('snack_'));
const productKey = (s: string) => s.toLowerCase().replace(/\bsun chips\b/g, 'sunchips').replace(/\bm (?:and|&) ms?\b/g, 'm&m').replace(/\bbday\b/g, 'birthday').replace(/['’]/g, '').split(/[\s-]+/).map(w => w.replace(/s$/, '')).sort().join(' ');
const products = new Map<string, typeof snackRows[number] | null>();
for (const row of snackRows) {
  // Only the estimate path uses a shortened flavor. A collision still fails closed.
  const aliases = new Set([...row.aliases, ...(countedSnackAliases[row.id] ?? [])]);
  for (const name of row.aliases) {
    if (row.servingUnit === 'bar' && /chocolate chip cookie dough/i.test(name)) {
      aliases.add(name.replace(/chocolate chip cookie dough/i, 'cookie dough'));
    }
  }
  for (const alias of aliases) {
    const key = productKey(alias);
    products.set(key, products.has(key) && products.get(key) !== row ? null : row);
  }
}

function countedSnack(text: string) {
  // Keep number words that belong to a brand. Only consume an explicit
  // count if the remaining product has a unique full alias.
  text = normalizeSingleSnack(text).replace(/^one (.+) brand one$/, '1 one $1')
    .replace(/ (?:toasted|little ones)$/, '')
    .replace(/ wheels?$/, '')
    .replace(/^one pack (.+) one serving$/, '$1 one serving')
    .replace(/^(.+) had both (cakes|cookies|bars)$/, '2 $1 $2')
    .replace(/ (?:a |one |1 )?label serving$/, ' one serving');
  text = text.replace(/^a (.+ bar)$/, '1 $1');
  const number = /\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/g;
  const serving = text.match(/^(.+?) (?:a|one|1) (?:label )?serving$/);
  if (serving) {
    const row = products.get(productKey(serving[1]));
    return row ? { row, count:row.servingQuantity } : null;
  }
  const matches = [...text.matchAll(number)];
  if (matches.length > 1 && /^\d+ one /.test(text)) {
    const row = products.get(productKey(text.replace(/^\d+ /, '')));
    const count = Number(matches[0][0]);
    return row && row.servingUnit !== 'serving' && count > 0 && count <= 100 ? { row, count } : null;
  }
  if (!matches.length) {
    const row = products.get(productKey(text));
    if (row?.servingQuantity === 1 && row.servingUnit === 'bar') return { row, count: 1 };
  }
  if (matches.length !== 1 || /[./]|\b(?:pack|bag|box|serving)s?\b/.test(text)) return null;
  const count = parseCount(matches[0][0]);
  if (count < 1 || count > 100) return null;
  const name = text.replace(number,' ').trim().replace(/\s+/g,' ').replace(/^of those /, '').replace(/ protein bars?$/, ' bar');
  const unit = name.match(/ (cookie|waffle|cracker|piece|bar|cake|donut|candy|candie|sandwich)(?:s|es)?$/)?.[1];
  const direct = products.get(productKey(name));
  const base = unit ? name.slice(0,name.lastIndexOf(' ')) : null;
  const row = direct ?? (base ? products.get(productKey(base)) : null)
    ?? (base && unit === 'bar' && / energy$/.test(base) ? products.get(productKey(base.replace(/ energy$/, ''))) : null);
  if (!row && unit === 'cake') {
    const product = name.replace(/ cakes?$/, '');
    const byName = snackRows.filter(r => r.servingUnit === 'cake' &&
      productKey(r.canonicalName.toLowerCase().replace(r.brand?.toLowerCase() ?? '', '').trim()) === productKey(product));
    if (byName.length === 1) return { row:byName[0], count };
  }
  if (!row || row.servingUnit === 'serving' || (unit && unit !== row.servingUnit &&
      !(row.servingUnit === 'piece' && (unit.startsWith('cand') || unit === 'cracker' && /crackers?|goldfish/i.test(row.canonicalName))))) return null;
  return { row, count };
}

export function measuredItem(text: string, standalone = false): ParsedFoodItem | null {
  const clean = text.toLowerCase().trim()
    .replace(/^(?:i (?:weighed(?: out)?|snacked on|just ate)|weighed(?: out)?|snack was|about) /, '')
    .replace(/ (?:as a snack|for breakfast|for lunch|for dinner)$/, '');
  const restaurant = exactRestaurantPortion(clean);
  if (restaurant) return {
    ...restaurant, original_user_text: text, userTextSpan: text,
    ...(restaurant.unit === 'count' ? { confidence_label: 'Estimated' as const, is_trusted: false } : {}),
  };
  const each = clean.match(/^(\d+|one|two|three|four|five|six|seven|eight|nine|ten) (.+?),? (\d+(?:\.\d+)?) ?(?:g|grams?) each$/);
  if (each) {
    const count = parseCount(each[1]);
    const grams = Number(each[3]);
    const base = portionReference(count * grams + ' g ' + each[2].replace(/^(?:small|large|medium) /, ''));
    if (base && count > 0 && count <= 100) return {
      ...base, quantity: count, unit: 'piece', original_user_text: text, userTextSpan: text,
      notes: 'Estimated using ' + count + ' pieces at ' + grams + ' g each.',
    };
  }
  const serving = normalizeServing(clean);
  // Do not discard a named ingredient or change a whole egg into an egg white.
  if (/\bno yolks$/.test(clean) && !/\begg whites?\b/.test(clean)) return null;
  const sized = serving.match(/^(.+?) (?:just the )?(small|medium|large)(?: size| order)?$/);
  if (sized && detectBrands(sized[1]).some(brand => brand.kind === 'restaurant')) {
    const item = portionReference('1 ' + sized[2] + ' ' + sized[1].replace(/\bbk\b/, 'burger king'));
    if (item) return { ...item, original_user_text:text, userTextSpan:text };
  }
  const normalized = detectBrands(serving).length ? normalizeKnownFoodTypos(serving) : serving;
  const menuText = menuServing(normalized
    .replace(/\b(?:mcds?|mickey ds|mcdonals|macdonalds)\b/g, 'mcdonalds')
    .replace(/^(?:the|my) /, '')
    .replace(/\bchiken\b/g, 'chicken')
    .replace(/\b(?:add|plus) (cheese|bacon|egg)\b/g, 'with $1')
    .replace(/\b(?:mc)?flurry\b/g, 'mcflurry')
    .replace(/\b(?:regular|small|medium|large) size\b/g, size => size.split(' ')[0])
    .replace(/\bslaw\b/g, 'coleslaw')
    .replace(/ (?:just )?one (?:side|order)$/, '')
    .replace(/ no sides$/, '')
    .replace(/^(.*\bbiscuit) dry$/, '$1')
    .replace(/^(hamburger|cheeseburger) (bk|burger king|mcdonald'?s) plain just one$/, 'one $2 $1')
    .replace(/\b(?:skip|hold|without) (?:the )?/g, 'without ')
    .replace(/\bdrive[ -]thr(?:u|ough)\b\s*/g, '')
    .replace(/\bw (?!o\b)/g, 'with ')
    .replace(/^(.+?) x\s*(\d{1,2})$/, '$2 $1')
    .replace(/^(.+?) (one|two|three|four|five|six) of (?:them|em)$/, '$2 $1'))
    .replace(/^(?=(?:6|six) inch (?:subway|.+ from subway)\b)/, '1 ')
    .replace(/^(?:(an?|one|\d+) )?(mcdonald'?s )?(?:regular )?big mac with standard sauce$/, '$1 $2big mac').trim().replace(/  +/g, ' ')
    .replace(/\bmcchicken sandwich$/, 'mcchicken')
    .replace(/^(\d+|one|two|three|four|five|six|seven|eight|nine|ten) (?:piece )?(?:mcdonald'?s )?(?:chicken )?mcnuggets,? no sauce$/, '$1 mcdonalds mcnuggets')
    .replace(/^(?:(?:an?|one) )?(\d+) (?:gram|g) /, '$1 g ');
  // With no explicit count, try one documented chain serving. Keep all size,
  // preparation and exclusion words in the lookup.
  if (/^(?:mcdonald'?s|burger king|wendy'?s|kfc|popeyes|subway|taco bell)\b/.test(menuText)) {
    const item = portionReference('1 ' + menuText);
    // Leave unqualified orders to the primary catalog before trying supplemental SR data.
    if (item && (!isSupplementalMenuItem(item) || (menuText !== text && !findCatalogFoodByAlias(menuText)) || /\b(?:without|no)\b/.test(menuText))) {
      return { ...item, original_user_text: text, userTextSpan: text };
    }
  }
  if (menuText !== text) {
    const result = measuredCore(menuText, standalone);
    if (result) return { ...result, original_user_text: text, userTextSpan: text };
  }
  const core = measuredCore(text, standalone);
  if (core) return core;
  // A measured amount of a food the bundled USDA table names exactly ("90g raw red tomatoes").
  // Weights only: a volume or spoon of a solid food ("2 tbsp apple") and absurd amounts stay rejected.
  const table = /\d/.test(clean) ? usdaTableItemFor(clean, clean, text) : null;
  return table?.confidence_label === 'Matched' && WEIGHED_UNIT.test(table.unit) && (table.normalizedGrams ?? Infinity) <= 1500
    ? { ...table, original_user_text: text, userTextSpan: text } : null;
}

function measuredCore(text: string, standalone: boolean): ParsedFoodItem | null {
  const phrase = text.toLowerCase().trim().replace(/^(?:just )?(?:(?:i )?(?:had|ate|grabbed|drank)|(?:lunch|breakfast|dinner) was) /, '');
  // A leading volume belongs to the drink, not a count of cans.
  if (/^0+(?:\.0+)?\s/.test(phrase)) return null;
  const drink = phrase.match(/^(\d+(?:\.\d+)?)\s*(?:fl\s*)?oz (?:of )?(coca[ -]cola|(?:mtn|mountain) dew|monster (?:zero )?ultra white)$/);
  if (drink) {
    const ounces = Number(drink[1]);
    if (ounces <= 0 || ounces > 64) return null;
    const base = drink[2].startsWith('coca') ? portionReference('12 fl oz cola') : menuPortion(text, drink[2], 1);
    if (!base) return null;
    const size = drink[2].startsWith('monster') ? 16 : 12;
    return {
      ...scaleParsedFoodItem(base, ounces / size), quantity: ounces, unit: 'fl oz', userQuantity: ounces, userUnit: 'fl oz',
      normalizedGrams: base.normalizedGrams ? base.normalizedGrams * ounces / size : undefined,
      food_name: drink[2].startsWith('coca') ? 'Coca-Cola' : base.food_name,
      original_user_text: text, userTextSpan: text, notes: 'Assumed ' + ounces + ' fluid ounces using ' + base.food_name + '.',
    };
  }
  if (/\bjasmine rice$/.test(phrase)) {
    const rice = portionReference(phrase.replace(/jasmine rice$/, 'white rice'));
    if (rice) return { ...rice, food_name: 'Jasmine rice', original_user_text: text, userTextSpan: text };
  }
  if (/\bbaked russet potato(?:es)?$/.test(phrase)) {
    const potato = portionReference(phrase.replace('russet ', ''));
    return potato && { ...potato, food_name: potato.food_name.replace(/potato/i, 'russet potato'),
      original_user_text: text, userTextSpan: text };
  }
  const reordered = phrase.replace(/^nutter butters?,\s*(\d+) cookies?$/, '$1 nutter butter cookies')
    .replace(/^(pigs in a blanket),\s*(\d+)$/, '$2 $1')
    .replace(/^(coconut water|root beer) (\d+) ?(?:fl )?oz$/, '$2 fl oz $1');
  if (reordered !== phrase) {
    const item = measuredItem(reordered);
    return item && { ...item, original_user_text: text, userTextSpan: text };
  }
  const exact = portionReference(phrase.replace(/\bstrips? (?:of )?bacon$/, 'slices bacon')
    .replace(/^(\d+|one|two|three|four|five|six|eight|ten)\s+(?:pc|piece|count)s?\s+(?=(?:chicken )?mcnuggets?$)/, '$1 ')
    .replace(/^(\d+)\s+(?:pc|piece|count)s?\s+mcdonald'?s (?:chicken )?nuggets$/, '$1 mcdonalds mcnuggets'), !standalone);
  if (exact) return exact;
  const count = phrase.match(/^(\d+|one|two|three|four|five|six|seven|eight|nine|ten|an?) (.+)$/);
  const name = count?.[2] ?? phrase;
  const quantity = count ? parseCount(count[1]) : 1;
  const snack = countedSnack(phrase);
  if (!snack && (quantity > 20 || quantity <= 0)) return null;
  const comparison = comparisonPortion(text, name, quantity);
  if (comparison) return comparison;
  const menu = menuPortion(text, name, quantity);
  if (menu) return menu;
  // The number attached to a nugget box names its serving, not a count of boxes.
  const box = phrase.match(/^(8|eight|12|twelve)[ -](?:pc|piece|count) chick[ -]?fil[ -]?a (?:chicken )?nuggets$/);
  const alias = !standalone && mealAliases.find(([pattern]) => pattern.test(phrase));
  const id = box ? (/^(8|eight)$/.test(box[1]) ? 'chickfila_nuggets_8' : 'chickfila_nuggets_12')
    : (alias && alias[1]) || catalogNames.find(([pattern]) => pattern.test(name) || pattern.test(phrase))?.[1];
  const label = id ? findCatalogFoodById(id) : snack?.row ?? snackLabel(text);
  if (label) {
    // A count of waffles or cookies is a piece count. A pack is a whole label serving.
    const pieces = id === 'oreo_cookies' || id === 'snack_eggo_homestyle';
    const fixedServing = box || alias || catalogNames.some(([pattern, key]) => key === id && pattern.test(phrase));
    const number = !id && snack ? snack.count : fixedServing ? label.servingQuantity
      : pieces && count ? quantity : label.servingQuantity * quantity;
    const item = scaleCatalogFood(label, number, label.servingUnit);
    return { ...item, is_trusted: false, confidence_label: 'Estimated', original_user_text: text,
      userTextSpan: text, notes: 'Assumed ' + number + ' ' + label.servingUnit + (number === 1 ? '' : 's') +
        (label.servingGrams ? ' (' + Math.round(number * label.servingGrams / label.servingQuantity) + ' g)' : '') + ' of ' + label.canonicalName + '.' };
  }

  // Full aliases only. Keep the requested name when using a comparable generic product.
  if (/^in[ -]n[ -]out double[ -]double$/.test(name)) {
    // https://www.in-n-out.com/menu/nutrition-info (with onion), retrieved 2026-12-13.
    return {
      food_name: 'In-N-Out Double-Double', quantity, unit: 'burger', calories: 610 * quantity,
      protein: 34 * quantity, carbs: 42 * quantity, fat: 34 * quantity, fiber: 2 * quantity,
      sugar: 9 * quantity, sodium: 1670 * quantity, normalizedGrams: 287 * quantity,
      original_user_text: text, userTextSpan: text, source_name: 'In-N-Out nutrition information',
      source_type: 'OFFICIAL_RESTAURANT', confidence_label: 'Estimated', is_trusted: false,
      notes: 'Assumed the standard 287 g burger with onion.',
    };
  }
  if (/^(?:pb\s*&\s*j|peanut butter and jelly)(?: sandwich(?:es)?)?$/.test(name)) {
    const bread = portionReference('2 slices whole wheat bread');
    const spread = portionReference('2 tbsp peanut butter');
    const jelly = portionReference('1 tbsp jam');
    if (!bread || !spread || !jelly) return null;
    const sum = (key: 'calories' | 'protein' | 'fat' | 'carbs' | 'sodium' | 'sugar' | 'fiber') =>
      bread[key] + spread[key] + jelly[key];
    return scaleParsedFoodItem({
      food_name: 'Peanut butter and jelly sandwich', quantity: 1, unit: 'sandwich',
      calories: sum('calories'), protein: sum('protein'), carbs: sum('carbs'), fat: sum('fat'),
      fiber: sum('fiber'), sugar: sum('sugar'), sodium: sum('sodium'),
      original_user_text: text, userTextSpan: text, source_name: 'USDA SR Legacy 172688, 174266, 169641',
      source_type: 'GENERIC_REFERENCE', confidence_label: 'Estimated', is_trusted: false,
      notes: 'Assumed two slices of whole wheat bread, 2 tbsp peanut butter and 1 tbsp jam per sandwich.',
    }, quantity);
  }
  if (/^(?:taco bell )?crunch ?wrap(?: supreme)?s?(?: from taco (?:bell|hell))?$/.test(name)) {
    return scaleParsedFoodItem({
      ...crunchwrapReference, quantity: 1, unit: 'wrap',
      original_user_text: text, userTextSpan: text,
      source_type: 'GENERIC_REFERENCE', confidence_label: 'Estimated', is_trusted: false,
      notes: 'Assumed a standard beef Crunchwrap Supreme for each wrap.',
    }, quantity);
  }
  if (/^(?:whole |entire )?pack(?:age)? of maruchan (?:chicken )?ramen$/.test(name)) {
    // https://maruchan.com/products/ramen/chicken-flavor (2026-12-13), two 43 g servings.
    return {
      food_name: 'Maruchan ramen', quantity, unit: 'pack', normalizedGrams: 86 * quantity,
      calories: 380 * quantity, protein: 8 * quantity, carbs: 54 * quantity, fat: 14 * quantity,
      fiber: 2 * quantity, sugar: 2 * quantity, sodium: 1520 * quantity,
      original_user_text: text, userTextSpan: text, source_name: 'Maruchan chicken ramen label',
      source_type: 'GENERIC_REFERENCE', confidence_label: 'Estimated', is_trusted: false,
      notes: 'Assumed chicken flavor and both servings with seasoning per pack.',
    };
  }
  if (/^(?:black cherry )?white claws?$/.test(name)) {
    // https://ca.whiteclaw.com/products/black-cherry/ (2026-12-13). Alcohol contributes energy.
    return {
      food_name: 'White Claw hard seltzer', quantity, unit: 'can', calories: 100 * quantity,
      protein: 0, carbs: quantity, fat: 0, fiber: 0, sugar: quantity, sodium: 5 * quantity,
      original_user_text: text, userTextSpan: text, source_name: 'White Claw Canada Black Cherry label',
      source_type: 'GENERIC_REFERENCE', confidence_label: 'Estimated', is_trusted: false,
      notes: 'Assumed 355 mL cans using the Canadian Black Cherry label.',
    };
  }
  if (/^(?:starbucks )?(tall|grande|venti) (?:black |unsweetened )?cold brew(?: coffee)?$/.test(name)) {
    const ounces = /\btall\b/.test(name) ? 12 : /\bgrande\b/.test(name) ? 16 : 24;
    const coffee = portionReference(ounces * quantity + ' fl oz black coffee');
    if (coffee) return { ...coffee, food_name: 'Black cold brew coffee', userTextSpan: text,
      original_user_text: text, notes: 'Estimated as unsweetened black coffee at ' + ounces + ' fl oz per drink before ice.' };
  }
  if (/^(?:nalgene|bottle) of (?:plain )?water$/.test(name)) {
    return {
      food_name: 'Plain water', quantity, unit: 'bottle', calories: 0, protein: 0, fat: 0, carbs: 0,
      sodium: 0, sugar: 0, fiber: 0, source_type: 'GENERIC_REFERENCE', source_name: 'USDA SR Legacy 174158',
      confidence_label: 'Estimated', is_trusted: false, original_user_text: text, userTextSpan: text,
      notes: 'Assumed plain water. Bottle volume was not specified.',
    };
  }
  const aliases: Array<[RegExp, string, string?]> = [
    [/^nanners?$/, 'banana'],
    [/^pop[ -]?tarts?$/, 'frosted fruit toaster pastry', 'Pop-Tart'],
    [/^strawberry pop[ -]?tarts?$/, 'frosted fruit toaster pastry', 'Strawberry Pop-Tart'],
    [/^cup o(?:f)? joe black$/, 'cup black coffee'],
    [/^(?:dunkies|dunkin) glazed donuts?$|^glazed donuts? from dunkin$/, 'glazed donut', 'Dunkin glazed donut'],
    [/^(?:cans? of dr\.? pepper|dr\.? pepper 12 ?oz)$/, '12 fl oz pepper soda', 'Dr Pepper'],
    [/^(?:12 ?oz coca[ -]cola|cans? of coke)$/, '12 fl oz cola', 'Coca-Cola'],
    [/^frosted strawberry pop[ -]?tarts?$/, 'frosted fruit toaster pastry', 'Frosted strawberry Pop-Tart'],
  ];
  for (const [pattern, substitute, display] of aliases) {
    if (!pattern.test(name)) continue;
    const measured = portionReference(substitute.startsWith('12 fl oz ')
      ? (12 * quantity) + substitute.slice(2) : quantity + ' ' + substitute);
    if (measured) return { ...measured, food_name: display ?? measured.food_name, userTextSpan: text, original_user_text: text };
  }
  if (/^12 ?oz (?:light )?beers?$/.test(name)) return portionReference(quantity + ' ' + name.replace(/^12 ?oz /, ''));
  if (/^za slice, pepperoni$/.test(name)) return portionReference(quantity + ' slices pepperoni pizza');
  if (/^(?:a |one |1 )?cup (?:of )?plain pasta$/.test(phrase)) {
    const item = portionReference('1 cup cooked spaghetti');
    if (item) return { ...item, food_name: 'Cooked plain pasta', original_user_text: text, userTextSpan: text };
  }
  if (count) return null;
  const fries = phrase.match(/^(large|small|medium) (?:french )?fries from mcdonald'?s$/);
  if (fries) {
    const order = portionReference("1 " + fries[1] + " mcdonald's fries");
    return order && { ...order, original_user_text: text, userTextSpan: text };
  }
  const implicit = portionReference('1 ' + phrase);
  return implicit && { ...implicit, original_user_text: text, userTextSpan: text };
}

// Remove conversational framing only at the edges. Never strip an unknown food
// before a weight or erase preparation words inside a dish.
export function mealFragments(message: string) {
  const text = message.trim()
    .replace(/^(?:(?:chopped|garden|side) )?salad[: ,]+(?=\d+ ?(?:g|grams?)\b)/i, '')
    .replace(/ in (?:my|the) (?:bag|box|bowl) i ate them$/i, '')
    .replace(/ (?:on the way home|this time|ate it all|lol)$/i, '')
    .replace(/^(?:(?:can|could|would) (?:u|you) (?:please )?)?(?:log|track|record)(?: this)?[: ,]+/i, '')
    .replace(/^(?:got myself|stopped for|just ate|i packed) /i, '')
    .replace(/ (?:for my snack|on break|earlier today|just now|(?:before|after) (?:work|class|school)|this (?:morning|afternoon|evening)|at home|btw|pls|please|for brunch|real quick|at noon)[.!]?$/i, '')
    .replace(/^(?:oh )?i (?:forgot(?: to (?:log|add))?|also had) /i, 'add ')
    .replace(/\s+\p{Extended_Pictographic}\uFE0F?$/u, '');
  const framing = /^(?:(?:i )?(?:packed(?: lunch)?|prepped|made (?:a |a lil |a little )?snack|finished the leftovers|just put together|snacking rn|ate on the (?:bus|train)|had this at home)|(?:my |home )?(?:breakfast|lunch|dinner|meal prep)(?: was| situation)?|(?:from )?my lunchbox|post gym|at the counter i ate|homemade bowl)[: ,]+(?=\d+(?:\.\d+)?\s*(?:g|grams?|oz|ounces?)\b)/i;
  return text.replace(framing, '');
}

export function uncertainOrder(text: string) {
  if (/\b\d+(?:\.\d+)?\s*(?:g|grams?|oz|ounces?)\b/i.test(text)) return null;
  // A label serving can mean half a bar or a whole pack. Never infer
  // a piece weight from it. An explicit serving or gram amount is usable.
  if (/\b(?:pbj|pb&j)\b/i.test(text) && /\buncrustables?\b/i.test(text) && !/\b(?:grape|strawberry)\b/i.test(normalizeKnownFoodTypos(text)) && !/\bpb&?j [a-z]+$/i.test(text.trim())) {
    return 'Which Uncrustables flavor did you have, grape or strawberry?';
  }
  if (/\breese['’]?s?\b/i.test(text) && /\b(?:cups?|single bar)\b/i.test(text) && !/\b(?:packages?|packs?|servings?)\b/i.test(text)) {
    return 'How many grams or label servings did you eat? The package can contain several pieces.';
  }
  if (/\b(?:a bunch of|a handful of|some .+ out of a bowl)\b/i.test(text) &&
      /\b(?:chocolates?|cand(?:y|ies)|fries|mms|cookies?|wings?|nuggets?)\b/i.test(text)) {
    return 'About how many pieces or grams did you have?';
  }
  if (/\b(?:don'?t know|not sure|idk|no idea|can'?t remember|don'?t remember) (?:the size|how (?:big|long|much|many)|mini or)\b/i.test(text)) {
    return 'Roughly how much did you have, in pieces, cups or grams?';
  }
  if (/\b(?:i forgot the sides|maybe (?:minis?|regular|full size)|or [a-z]+ idk)\b/i.test(text) ||
      (/\b(?:idk which|i think from|one of the|thing (?:at|from))\b/i.test(text) &&
       (detectBrands(text).length || messageHasRestaurantCue(text) || messageHasPackagedBrandCue(text)))) {
    return 'Which menu item or product did you have?';
  }
  return null;
}

// Match the full chain order before a generic fallback can claim an ingredient.
// Keep ambiguous sizes and any unmatched modifiers out of this path.
export function explicitPackagedPortion(message: string): ParsedFoodItem | null {
  if (message.length > 300 || /[?;+]/.test(message)) return null;
  const unframed = message.toLowerCase().trim().replace(/[.!]$/, '');
  const plain = mealDescription(unframed).replace(/^movie snack was /, '').replace(/ after training$/, '');
  const single = normalizeSingleSnack(plain);
  const trailingCount = plain.match(/^([^,]+),\s*(\d+|one|two|three|four|five|six|seven|eight|nine|ten) (pieces?|cakes?|cookies?|waffles?|crackers?|bars?|sandwich(?:es)?)$/);
  if (single !== plain || trailingCount || (plain !== unframed && /^(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten) /.test(plain))) {
    const snack = countedSnack(trailingCount ? `${trailingCount[2]} ${trailingCount[1]} ${trailingCount[3]}` : single);
    if (snack) return { ...scaleCatalogFood(snack.row, snack.count, snack.row.servingUnit),
      original_user_text: message, userTextSpan: message };
  }
  return null;
}

/** A measured side named before the main order still belongs to the meal. */
export function restaurantOrderWithMeasuredSide(message: string): ParsedFoodItem[] | null {
  if (/[?;+]/.test(message)) return null;
  const match = measuredSideFrame(message);
  if (!match) return null;
  const side = measuredItem(match[1], true);
  if (!side || !side.normalizedGrams || side.confidence_label === 'Needs Review') return null;
  const entree = exactMenuPortion(match[2]);
  if (entree?.source_type !== 'OFFICIAL_RESTAURANT') return null;
  return [side, entree];
}

export function exactMenuPortion(message: string): ParsedFoodItem | null {
  if (message.length > 300 || /[?;+]/.test(message)) return null;
  const explicit = exactCountedMenuMention(message) ?? exactRestaurantPortion(message) ?? exactRestaurantPortion(mealDescription(message));
  if (explicit) return { ...explicit, original_user_text: message, userTextSpan: message };
  const packaged = explicitPackagedPortion(message);
  if (packaged) return packaged;
  const historicalMenu = /\b(?:mcdonald'?s|mcds|bk|burger king|wendy'?s|kfc|popeyes|subway|taco bell|pizza hut|domino'?s)\b/i.test(message);
  const text = mealDescription(message)
    .replace(/\b(?:mcds|mickey ds)\b/g, 'mcdonalds').replace(/\bbk\b/g, 'burger king')
    .replace(/\bon the way (?:back|home) from /, 'from ')
    .replace(/\bw (?=[a-z])/g, 'with ')
    .replace(/\b(?:removed|peeled off) (?:the )?skin and breading\b/, 'without skin or breading')
    .replace(/\b(?:had it )?without breading (?:or|and) skin\b/, 'without skin or breading')
    .replace(/\bleft (?:the )?skin on\b/, 'skin on')
    .replace(/^(?:from )?(?:a )?(.+?) (?:i had )?(\d+|one|two|three|four) (slices?|pieces?)$/, '$2 $3 $1')
    .replace(/^(\d+|one|two|three|four|five|six|seven|eight|nine|ten|an?) pieces? (?:of )?/, '$1 ')
    .replace(/ (?:breakfast|lunch|dinner)$/, (meal, offset, original) =>
      /\b(?:from|at) [a-z']+$/i.test(original.slice(0, offset)) ? '' : meal);
  const order = text.match(/^(?:(\d+|one|two|three|four|five|six|seven|eight|nine|ten|an?) )?(.+)$/);
  if (!order) return null;
  const [, count, food] = order;
  // A leading diameter is part of the product, not a number of orders.
  if (/^(?:inches?|in)\b/.test(food)) return null;
  const quantity = count ? parseCount(count) : 1;
  if (!(quantity > 0 && quantity <= 20)) return null;
  const product = food.replace(/^(.+) from (.+)$/, '$2 $1')
    .replace(/\bsandwiches$/, 'sandwich').replace(/(burger|taco|wrap|bowl|burrito|donut|mac)s$/, '$1');
  const canonical = count && getCatalogFoods().find(row => {
    const name = row.canonicalName.toLowerCase();
    return name === product || name + 's' === product;
  });
  if (!canonical && !historicalMenu) return null;
  const official = canonical || findCatalogFoodByAlias(product);
  // Count only complete single-serving products. Never multiply a named pack size.
  if (official && count && official.servingQuantity === 1 && /^(burger|sandwich|taco|burrito|wrap|bowl|donut)$/.test(official.servingUnit)
      && !findCatalogFoodByAlias(text)) {
    const item = scaleCatalogFood(official, quantity, official.servingUnit);
    if (item.source_type === 'OFFICIAL_RESTAURANT') return { ...item, original_user_text: message, userTextSpan: message };
  }
  if (!historicalMenu) return null;
  const row = menuReference(food);
  // "9 pieces of KFC popcorn chicken": the chain's row is one order with no piece count, so USDA's weighed piece answers it.
  const piecesOfUncountedRow = Boolean(count && row?.grams.piece && /\bpieces?\b/i.test(message)
    && official && !/^(?:piece|pieces|pc)$/.test(official.servingUnit));
  if (!row || ((official || findCatalogFoodByAlias(text)) && !piecesOfUncountedRow)) return null;
  if (row.grams.piece && !count) return null;
  const item = portionReference(quantity + ' ' + food);
  if (!item || item.sourceId !== String(row.fdcId)) return null;
  return { ...item, original_user_text: message, userTextSpan: message };
}

/** Fast path only when a counted restaurant main and each measured companion are independently sourced. */
export function countedMenuWithMeasuredSides(message: string): ParsedFoodItem[] | null {
  if (message.length > 300 || /[?]/.test(message)) return null;
  const spans = splitFoodMentionClauses(message);
  if (spans.length < 2 || spans.length > 5) return null;
  let counted = 0;
  const items: ParsedFoodItem[] = [];
  for (const span of spans) {
    const chain = exactCountedMenuMention(span);
    const measured = !chain && weighedFoods(span);
    const item = chain ?? (measured && measured.length === 1 ? measured[0] : null);
    if (!item || !item.catalog_food_id && !item.source_name?.startsWith('USDA FoodData Central')) return null;
    if (chain) counted++;
    items.push({ ...item, original_user_text:span, userTextSpan:span });
  }
  return counted && counted < items.length ? items : null;
}

// The same amount binder serves packaged and generic foods. Resolve each
// identity in isolation, or leave the complete request to the normal pipeline.
export function weighedFoods(message: string, mode: 'direct' | 'fallback' = 'fallback') {
  const rows = resolveWeighedMeal<ParsedFoodItem>(message, part => {
    const { name, quantity, unit, grams, span } = part;
    const label = snackLabel(name);
    if (label && 'servingGrams' in label && label.servingGrams && grams <= 1000) {
      const item = scaleCatalogFood(label, quantity, unit);
      if (item.quantity !== quantity || item.unit !== unit) return null;
      return { ...item, normalizedGrams: grams, original_user_text: span, userTextSpan: span };
    }
    if (label) return null;
    const item = portionReference(quantity + ' ' + unit + ' ' + name);
    if (!item) {
      // No household reference, but the bundled USDA table names this exact food ("90g raw red tomatoes"):
      // its weighed nutrients are exact, so the part stays its own row instead of sinking the whole meal.
      const table = WEIGHED_UNIT.test(unit) && grams <= 1500 ? usdaTableItemFor(name, `${quantity} ${unit} ${name}`, span) : null;
      return table?.confidence_label === 'Matched' && table.unit === unit && Math.abs(table.quantity - quantity) <= 0.01
        ? { ...table, original_user_text: span, userTextSpan: span } : null;
    }
    if (item.unit !== unit || Math.abs(item.quantity - quantity) > 0.01) return null;
    if (mode === 'direct') {
      // Only a complete reference name can skip model parsing. A regex alias
      // alone may assume a fat level, cooking method or preparation.
      const key = (s: string) => s.toLowerCase().replace(/^fresh /, '').trim();
      if (!item.source_name?.startsWith('USDA FoodData Central SR Legacy ')
          || item.confidence_label !== 'Estimated' || key(name) !== key(item.food_name)
          || findCatalogFoodByAlias(name)) return null;
    }
    return { ...item, original_user_text:span, userTextSpan:span };
  });
  // Single ingredients still get the normal provider lookup.
  if (mode === 'direct' && rows?.length === 1 && !rows[0].catalog_food_id) return null;
  return rows;
}

// Peel only unambiguous measured sides from the right. Keep compound names together.
export function measuredSides(message: string) {
  // Let the mixed-number parser own compound portions. Never peel a
  // fractional suffix off the preceding number as a separate side.
  if (/\b(?:\d+|two|three|four|five|six|seven|eight|nine|ten) and (?:a |one )?(?:half|quarter)\b/i.test(message)) {
    return { main: message, sides: [] as ParsedFoodItem[] };
  }
  const parts = message.trim()
    .replace(/\band also\b/gi, 'and')
    .replace(/,\s+(?=\d+ ?(?:g|grams?|oz) each\b)/gi, ' ')
    .replace(/,\s+(?=peeled$|lean only$|no toppings$)/i, ' ')
    .replace(/\b((?:one|a) (?:cooked |grilled |roasted )?chicken breast), (\d+ ?g) skinless\b/gi, '$2 skinless chicken breast')
    .replace(/\bone and a half\b/gi, '1.5')
    .replace(/\b((?:small |medium |large )?)(russet )?potato(es)?,\s*baked\b/gi, '$1baked $2potato$3')
    .replace(/,\s+(?=\d+ ?(?:g|grams?|oz)$)/i, ' ')
    .replace(/[.!]$/, '').split(/(,\s*(?:plus\s+|and\s+)?|\s*\+\s*|\s+(?:and|plus|alongside|then|topped with)\s+|\s+&\s+(?=\d)|\s+with\s+(?=\d|one |two |three |four |half |an? |kit kat bar\b|(?:tall|grande|venti) |(?:shake shack |single )?shackburger\b|black cherry white claw\b)|\n+)/i);
  const sides: ParsedFoodItem[] = [];
  while (parts.length > 2 && sides.length < 10) {
    const item = measuredItem(parts.at(-1)!);
    if (!item) break;
    if (parts.at(-2)?.trim().toLowerCase() === 'with' && !measuredItem(parts.at(-3)!)) break;
    sides.unshift(item);
    parts.splice(-2);
  }
  return { main: parts.join('').trim(), sides };
}
