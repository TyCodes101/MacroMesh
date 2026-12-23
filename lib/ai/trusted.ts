import { restaurantItemMiss } from '@/lib/nutrition/trust/restaurantIdentity';
import { checkIdentity } from '@/lib/nutrition/trust/identityGate';
import type { ParsedFoodItem, ParsedMealResponse } from '@/lib/ai/types';
import type { MealTypeValue } from '@/lib/ai/orchestrate';
import {
  type CatalogFoodRecord,
  conflictsWithMenuSize,
  findCatalogFoodMatch,
  findCatalogFoodByBestMatch,
  findCatalogFoodById,
  makeCatalogMealResponse,
  makeEstimatedItem,
  quantityMatch,
  scaleCatalogFood,
  scaleParsedFoodItem,
} from '@/lib/nutrition/catalog';

type KnownRestaurantBrand =
  | "Arby's"
  | 'Burger King'
  | "Cane's"
  | 'CAVA'
  | 'Chick-fil-A'
  | 'Chipotle'
  | "Domino's"
  | "Dunkin'"
  | 'Five Guys'
  | 'Jersey Mike\'s'
  | 'KFC'
  | "McDonald's"
  | 'Panera'
  | 'Panda Express'
  | 'Pizza Hut'
  | 'Popeyes'
  | 'Starbucks'
  | 'Subway'
  | 'Taco Bell'
  | "Wendy's"
  | 'White Castle'
  | null;

type KnownPackagedBrand =
  | 'Barebells'
  | 'Celsius'
  | 'Cheez-It'
  | 'Cheetos'
  | 'Chobani'
  | 'Clif Bar'
  | 'Coca-Cola'
  | 'Core Power'
  | 'David'
  | 'Doritos'
  | 'Dr Pepper'
  | 'Fairlife'
  | 'Gatorade'
  | 'Goldfish'
  | 'Kodiak'
  | "Lay's"
  | 'Legendary Foods'
  | 'Muscle Milk'
  | 'Nature Valley'
  | 'Oikos'
  | 'Oreo'
  | 'Pop-Tarts'
  | 'Premier Protein'
  | 'Pure Protein'
  | 'Quest'
  | 'Quaker'
  | 'RXBAR'
  | "Trader Joe's"
  | null;

function defaultConfidenceLabel(item: ParsedFoodItem): ParsedFoodItem['confidence_label'] {
  if (item.source_type === 'OFFICIAL_RESTAURANT') return 'Verified';
  if (item.source_type === 'AI_ESTIMATE') return 'Estimated';
  return 'Matched';
}

function defaultMatchType(item: ParsedFoodItem): ParsedFoodItem['match_type'] {
  if (item.source_type === 'OFFICIAL_RESTAURANT') return 'exact_restaurant';
  if (item.source_type === 'AI_ESTIMATE') return 'ai_estimate';
  return 'verified_database';
}

function detectRestaurantBrand(text: string): KnownRestaurantBrand {
  const compact = text.replace(/[^a-z0-9]+/g, '');
  if (text.includes("arby's") || text.includes('arbys') || /\barby\b/.test(text)) return "Arby's";
  if (text.includes('chipotle')) return 'Chipotle';
  if (text.includes('starbucks')) return 'Starbucks';
  if (text.includes('chick-fil-a') || text.includes('chick fil a') || text.includes('chic fil a') || compact.includes('chicfila') || compact.includes('chickfila')) return 'Chick-fil-A';
  if (text.includes("mcdonald") || text.includes('mc donald') || compact.includes('mcdonalds') || /\b(?:mcdouble|mc double|mcchicken|mc chicken|big mac|bigmac)\b/.test(text)) return "McDonald's";
  if (text.includes('panda express')) return 'Panda Express';
  if (text.includes('subway')) return 'Subway';
  if (text.includes('taco bell') || compact.includes('tacobell')) return 'Taco Bell';
  if (text.includes("wendy's") || text.includes('wendys')) return "Wendy's";
  if (text.includes('white castle') || compact.includes('whitecastle')) return 'White Castle';
  if (text.includes('cava')) return 'CAVA';
  if (text.includes('panera')) return 'Panera';
  if (text.includes('burger king') || compact.includes('burgerking')) return 'Burger King';
  if (text.includes('dominos') || text.includes("domino's")) return "Domino's";
  if (text.includes('pizza hut') || compact.includes('pizzahut')) return 'Pizza Hut';
  if (text.includes('raising canes') || text.includes("raising cane's") || text.includes('canes') || compact.includes('raisingcanes')) return "Cane's";
  if (text.includes('popeyes')) return 'Popeyes';
  if (text.includes('dunkin')) return "Dunkin'";
  if (/\bkfc\b/.test(text)) return 'KFC';
  if (text.includes('five guys') || compact.includes('fiveguys')) return 'Five Guys';
  if (text.includes('jersey mikes') || text.includes("jersey mike's") || compact.includes('jerseymikes')) return 'Jersey Mike\'s';
  // No chain named, but a menu name only one chain sells.
  if (/\b(?:mc ?nuggets?|mc ?muffins?|mc ?flurr(?:y|ies)|mc ?griddles?|mc ?crispy|fill?et ?o ?fish|quarter pounders?|mcd'?s)\b/.test(text)) return "McDonald's";
  if (/\b(?:crunch ?wraps?|chalupas?|doritos locos|quesaritos?|baja blast|bell ?grande|gordita crunch|beefy (?:5|five) layer)\b/.test(text)) return 'Taco Bell';
  if (/\b(?:baconators?|dave'?s (?:single|double|triple))\b/.test(text)) return "Wendy's";
  if (/\b(?:frappuccinos?|pink drink|dragon drink|shaken espresso|grande|venti)\b/.test(text)) return 'Starbucks';
  return null;
}

function detectPackagedBrand(text: string): KnownPackagedBrand {
  if (text.includes('core power')) return 'Core Power';
  if (text.includes('fairlife')) return 'Fairlife';
  if (text.includes('premier protein')) return 'Premier Protein';
  if (text.includes('quest')) return 'Quest';
  if (text.includes('quaker')) return 'Quaker';
  if (text.includes("trader joe's") || text.includes('trader joes')) return "Trader Joe's";
  if (text.includes('gatorade')) return 'Gatorade';
  if (text.includes('celsius')) return 'Celsius';
  if (text.includes('coke zero') || text.includes('coca cola') || text.includes('diet cooe') || text.includes('coke')) return 'Coca-Cola';
  if (text.includes('oikos')) return 'Oikos';
  if (text.includes('chobani') || text.includes('chobanni')) return 'Chobani';
  if (text.includes('kodiak') || text.includes('kodiac')) return 'Kodiak';
  if (text.includes('david') && (text.includes('sunflower') || text.includes('seeds') || text.includes('ranch'))) return 'David';
  if (text.includes('dr pepper') || text.includes('dr peper')) return 'Dr Pepper';
  if (text.includes('doritos') || text.includes('dorittos')) return 'Doritos';
  if (text.includes('cheetos') || text.includes('cheeots')) return 'Cheetos';
  if (text.includes('oreo')) return 'Oreo';
  if (text.includes("lay's") || text.includes('lays ') || text.includes('lays chips')) return "Lay's";
  if (text.includes('goldfish') || text.includes('gold fish')) return 'Goldfish';
  if (text.includes('barebells') || text.includes('barebell')) return 'Barebells';
  if (text.includes('legendary') || text.includes('legendairy')) return 'Legendary Foods';
  if (text.includes('pure protein')) return 'Pure Protein';
  if (text.includes('nature valley')) return 'Nature Valley';
  if (text.includes('pop-tart') || text.includes('pop tart') || text.includes('poptart')) return 'Pop-Tarts';
  if (text.includes('cheez')) return 'Cheez-It';
  if (text.includes('clif')) return 'Clif Bar';
  if (text.includes('rxbar') || text.includes('rx bar')) return 'RXBAR';
  if (text.includes('muscle milk') || text.includes('musclemilk')) return 'Muscle Milk';
  return null;
}

const packagedSnackRegex = /\b(rice cakes?|white cheddar rice cakes?|chips?|protein bars?|popcorn|crackers?|gummy worms?|packaged snacks?)\b/i;

function normalizeRestaurantText(text: string) {
  return text
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/\b(?:chic|chik|chik?k)\s+fil+\s+a\b/g, 'chick fil a')
    .replace(/\bsandwhich\b/g, 'sandwich')
    .replace(/\bsandwhiches\b/g, 'sandwiches');
}

function cleanSegment(segment: string) {
  return segment
    .replace(/^\s*(?:panda\s+express|five\s+guys|taco\s+bell|mcdonald'?s?|mc\s*donalds?|wendy'?s?|subway|chipotle)\s+/i, '')
    .replace(/\b(?:bigger plate|plate|combo|meal)\s*:\s*/gi, '')
    .replace(/^\s*(i(?:'ve|ve)?\s+(?:also\s+)?(?:got|had|ate|drank)|also\s+add|throw\s+in|plus|add|got|had|ate|drank|with|and|also|only|a|an)\s+/i, '')
    .replace(/\s+(?:from|at)\s+(?:arby'?s?|arbys|white\s+castle|taco\s*bell|tacobell|mc\s*donald'?s?|mcdonalds|chic?k\s*fil\s*a|chipotle|starbucks|subway|wendy'?s?|wendys|burger\s*king|panda\s+express|domino'?s?|pizza\s+hut|raising\s+cane'?s?|canes|popeyes|panera|dunkin|kfc|five\s+guys|jersey\s+mike'?s?)\b/gi, '')
    .replace(/\b(?:bigger plate|plate|meal|combo)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitRestaurantSegments(text: string) {
  const normalized = normalizeRestaurantText(text)
    .replace(/\b(sliders?)\s*,\s*(?:(?:i\s+)?(?:had|ate)\s+)?(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)\s+of\s+them\b/gi, '$1 x $2')
    .replace(/\b(arby'?s?|arbys|white castle|subway|chipotle|chic?k fil a|mcdonald'?s?|mcdonalds|taco bell|wendy'?s?|wendys|panera|starbucks|burger king)\s*,\s*/g, '$1 ');
  const modifierProtectedText = normalized
    .replace(/\b(extra\s+(?:grilled\s+)?onions?)\s+and\s+((?:extra\s+)?(?:grilled\s+)?mushrooms?)\b/g, '$1 $2')
    .replace(/\b(extra\s+(?:grilled\s+)?mushrooms?)\s+and\s+((?:extra\s+)?(?:grilled\s+)?onions?)\b/g, '$1 $2');
  const keepBeforeWith = /\b(?:footlong|sub|sandwich|burger|mcdouble|mc double|mcchicken|mc chicken|big mac|bigmac|whopper|baconator|taco|crunchwrap|slider|roast beef)\b/.test(modifierProtectedText);
  const sourceText = modifierProtectedText.includes(' with ') && !keepBeforeWith
    ? modifierProtectedText.split(' with ').slice(1).join(' with ')
    : modifierProtectedText.replace(/\bwith\b/g, ',');

  return sourceText
    .replace(/\band\b/g, ',')
    .split(',')
    .map(cleanSegment)
    .filter(Boolean);
}

function splitGenericSegments(text: string) {
  return text
    .toLowerCase()
    .replace(/^\s*(i had|i ate|had|ate)\s+/i, '')
    .replace(/\band\b/g, ',')
    .split(',')
    .map(cleanSegment)
    .filter(Boolean);
}

const countWordMap: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

function extractRestaurantItemQuantity(segment: string) {
  const sliderMatch = segment.match(/\bsliders?\s+x\s*(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)\b/i) ?? segment.match(/\b(\d+(?:\.\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten)\b\s+(?:(?:white\s+castle|original)\s+)*sliders?\b/i);
  if (sliderMatch) return countWordMap[sliderMatch[1].toLowerCase()] ?? (Number(sliderMatch[1]) || 1);
  const match = segment.match(/\b(\d+(?:\.\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten)\b\s+(?:soft\s+|spicy\s+|crunchy\s+|chicken\s+|potato\s+|pepperoni\s+|turkey\s+|orange\s+|mac\s+and\s+cheese\s+|big\s+mac\s+|mcchicken\s+|caniac\s+){0,6}(?:tacos?|sandwich(?:es)?|burgers?|nuggets?|lattes?|subs?|footlongs?|bowls?|combos?|slices?|pizzas?|servings?|orders?)\b/i);
  // Otherwise a count that opens the item ("2 chalupas", "two egg mcmuffins") is how many, unless it
  // is part of the menu name ("10 piece mcnuggets", "beefy 5 layer burrito", "20 oz").
  const leading = match ?? segment.trim().match(/^(\d+|two|three|four|five|six|seven|eight|nine|ten)\s+(?!(?:-?\s*)?(?:piece|pieces|pc|pcs|count|ct|pk|pack|layer|oz|ounce|ounces|fl|inch|in|g|gram|grams|ml|percent)\b)[a-z]/i);
  if (!leading) return 1;
  const raw = (leading[1] ?? '1').toLowerCase();
  return countWordMap[raw] ?? (Number(raw) || 1);
}

function extractExplicitGramQuantity(segment: string) {
  const match = segment.match(/\b(\d+(?:\.\d+)?)\s*(?:g|gram|grams)\b/i);
  if (!match) return null;
  const grams = Number(match[1]);
  return Number.isFinite(grams) && grams > 0 ? grams : null;
}

function scaleRestaurantCatalogFoodForSegment(food: CatalogFoodRecord, segment: string) {
  const grams = extractExplicitGramQuantity(segment);
  if (!grams) {
    return scaleCatalogFood(food, extractRestaurantItemQuantity(segment), food.servingUnit);
  }

  const servingGrams = 'servingGrams' in food ? Number(food.servingGrams) : null;
  if (food.servingUnit === 'g' || (servingGrams !== null && Number.isFinite(servingGrams) && servingGrams > 0)) {
    return scaleCatalogFood(food, grams, 'g');
  }

  const standardServing = scaleCatalogFood(food, 1, food.servingUnit);
  return {
    ...standardServing,
    quantity: grams,
    unit: 'g',
    is_trusted: false,
    confidence_label: 'Needs Review' as const,
    match_type: 'fuzzy_restaurant' as const,
    notes: [
      standardServing.notes,
      `User requested ${grams} g, but the local restaurant catalog does not include a gram weight for this serving. Review serving size before saving.`,
    ].filter(Boolean).join(' '),
  };
}

function scaleItems(items: ParsedFoodItem[], factor: number) {
  if (factor === 1) {
    return items;
  }

  return items.map((item) => scaleParsedFoodItem(item, factor));
}

function removeCheeseModifier(item: ParsedFoodItem): ParsedFoodItem {
  return {
    ...item,
    food_name: /\bwithout cheese\b/i.test(item.food_name) ? item.food_name : `${item.food_name} without cheese`,
    calories: Math.max(0, item.calories - 50),
    protein: Math.max(0, item.protein - 3),
    carbs: Math.max(0, item.carbs - 2),
    fat: Math.max(0, item.fat - 4),
    sodium: Math.max(0, item.sodium - 180),
    notes: [item.notes, 'Adjusted for no cheese by subtracting one standard American cheese slice.'].filter(Boolean).join(' '),
  };
}

type RestaurantModifierDelta = Partial<Pick<ParsedFoodItem, 'calories' | 'protein' | 'carbs' | 'fat' | 'fiber' | 'sugar' | 'sodium'>>;

function applyModifierDelta(item: ParsedFoodItem, delta: RestaurantModifierDelta): ParsedFoodItem {
  return {
    ...item,
    calories: Math.max(0, Math.round((item.calories + (delta.calories ?? 0)) * 100) / 100),
    protein: Math.max(0, Math.round((item.protein + (delta.protein ?? 0)) * 100) / 100),
    carbs: Math.max(0, Math.round((item.carbs + (delta.carbs ?? 0)) * 100) / 100),
    fat: Math.max(0, Math.round((item.fat + (delta.fat ?? 0)) * 100) / 100),
    fiber: Math.max(0, Math.round((item.fiber + (delta.fiber ?? 0)) * 100) / 100),
    sugar: Math.max(0, Math.round((item.sugar + (delta.sugar ?? 0)) * 100) / 100),
    sodium: Math.max(0, Math.round((item.sodium + (delta.sodium ?? 0)) * 100) / 100),
  };
}

function applyFiveGuysModifierGraph(item: ParsedFoodItem, segment: string): ParsedFoodItem {
  const modifiers: string[] = [];
  let next = item;

  if (/\bbacon\s+cheeseburger\b/.test(segment) && !/\bbacon\b/i.test(next.food_name)) {
    next = applyModifierDelta(next, { calories: 80, protein: 6, fat: 7, sodium: 260 });
    modifiers.push('add bacon');
  }

  if (/\b(?:no|without|hold)\s+bun\b|\blettuce\s+wrap(?:ped)?\b/.test(segment)) {
    next = applyModifierDelta(next, { calories: -220, protein: -7, carbs: -39, fat: -3, fiber: -2, sugar: -7, sodium: -330 });
    modifiers.push('no bun');
  }

  if (/\bextra\s+grilled\s+onions?\b/.test(segment)) {
    next = applyModifierDelta(next, { calories: 20, carbs: 4, sodium: 10 });
    modifiers.push('extra grilled onions');
  }

  if (/\bextra\s+(?:grilled\s+)?mushrooms?\b|\bmushrooms?\b/.test(segment)) {
    next = applyModifierDelta(next, { calories: 15, protein: 1, carbs: 2, sodium: 10 });
    modifiers.push(/\bextra\s+(?:grilled\s+)?mushrooms?\b/.test(segment) ? 'extra mushrooms' : 'mushrooms');
  }

  if (!modifiers.length) {
    return next;
  }

  const displayName = modifiers.includes('add bacon') && /\bcheeseburger\b/i.test(next.food_name)
    ? next.food_name.replace(/\bCheeseburger\b/i, 'Bacon Cheeseburger')
    : next.food_name;
  const modifierText = modifiers.join(', ');

  return {
    ...next,
    food_name: displayName,
    notes: [
      next.notes,
      `Base item matched to Five Guys official nutrition. Estimated modifier deltas applied for: ${modifierText}. Review before saving.`,
    ].filter(Boolean).join(' '),
    is_trusted: false,
    source_type: 'AI_ESTIMATE',
    source_name: 'Five Guys official nutrition + estimated modifiers',
    confidence_label: 'Needs Review',
    match_type: 'fuzzy_restaurant',
    provider_used: 'local-verified-catalog',
    used_ai_fallback: true,
  };
}

function extractMealPortionFactor(text: string) {
  if (/\bhalf\b/.test(text)) return 0.5;
  return 1;
}

function matchChipotleSegment(segment: string, factor: number): ParsedFoodItem[] {
  if (segment.includes('white rice') || segment === 'rice') {
    const food = findCatalogFoodById('chipotle_white_rice');
    return food ? scaleItems([scaleCatalogFood(food, 1, 'serving')], factor) : [];
  }
  if (segment.includes('double chicken')) {
    const food = findCatalogFoodById('chipotle_chicken');
    return food ? scaleItems([scaleCatalogFood(food, 2, 'serving')], factor) : [];
  }
  if (segment.includes('chicken')) {
    const food = findCatalogFoodById('chipotle_chicken');
    return food ? scaleItems([scaleCatalogFood(food, 1, 'serving')], factor) : [];
  }
  if (segment.includes('steak')) {
    const food = findCatalogFoodById('chipotle_steak');
    return food ? scaleItems([scaleCatalogFood(food, 1, 'serving')], factor) : [];
  }
  if (segment.includes('cheese')) {
    const food = findCatalogFoodById('chipotle_cheese');
    return food ? scaleItems([scaleCatalogFood(food, 1, 'serving')], factor) : [];
  }
  if (segment.includes('corn')) {
    const food = findCatalogFoodById('chipotle_corn_salsa');
    return food ? scaleItems([scaleCatalogFood(food, 1, 'serving')], factor) : [];
  }
  if (segment.includes('lettuce')) {
    const food = findCatalogFoodById('chipotle_lettuce');
    return food ? scaleItems([scaleCatalogFood(food, 1, 'serving')], factor) : [];
  }
  if (segment.includes('green salsa') || segment.includes('tomatillo')) {
    const food = findCatalogFoodById('chipotle_green_salsa');
    return food ? scaleItems([scaleCatalogFood(food, 1, 'serving')], factor) : [];
  }

  return [];
}

function matchStarbucksSegment(segment: string, factor: number): ParsedFoodItem[] {
  if (segment.includes('bacon gouda')) {
    const food = findCatalogFoodById('starbucks_bacon_gouda');
    return food ? scaleItems([scaleCatalogFood(food, 1, 'sandwich')], factor) : [];
  }

  // Every drink has a row per size. A drink said without a size is the Grande, the size the
  // menu shows first. Flavored lattes (chai, matcha, pumpkin...) are their own menu items and are
  // left to the menu name match, never logged as a plain latte.
  const size = segment.match(/\b(tall|grande|venti)\b/)?.[1] ?? 'grande';
  if (segment.includes('pink drink')) {
    const food = findCatalogFoodById(`starbucks_pink_drink_${size}`);
    return food ? scaleItems([scaleCatalogFood(food, 1, food.servingUnit)], factor) : [];
  }

  if (/\b(?:caff[eè] )?lattes?\b/.test(segment) && !/\b(?:chai|matcha|london|fog|pumpkin|gingerbread|sugar cookie|pistachio|lavender|cinnamon|caramel|vanilla|brul[eé]e|tiramisu|pecan|coconut|protein|oat|almond|soy|blonde|mocha|eggnog|chestnut|toffee|honey)\b/.test(segment)) {
    const iced = /\biced\b/.test(segment);
    const food = findCatalogFoodById(`starbucks_${iced ? 'iced_' : ''}latte_${size}`);
    return food ? scaleItems([scaleCatalogFood(food, 1, food.servingUnit)], factor) : [];
  }

  return [];
}

// The count on the menu picks the row: "12 ct grilled nuggets" is not the 8 count.
function chickFilANuggetCount(segment: string) {
  const count = segment.match(/\b(\d+)\s*(?:-?\s*(?:count|ct|pc|pcs|piece|pieces))?\s+(?:[a-z]+\s+){0,2}nugg/)?.[1]
    ?? segment.match(/\bnugg\w*\s+(\d+)\s*(?:count|ct|pc|pcs|piece|pieces)?\b/)?.[1];
  return count ? Number(count) : null;
}

function matchChickFilASegment(segment: string, factor: number): ParsedFoodItem[] {
  const one = (id: string, quantity: number, unit: string) => {
    const food = findCatalogFoodById(id);
    return food ? scaleItems([scaleCatalogFood(food, quantity, unit)], factor) : [];
  };
  if (segment.includes('nugget') || segment.includes('nuggest')) {
    const count = chickFilANuggetCount(segment);
    if (segment.includes('grilled')) {
      if (count === 12) return one('chickfila_grilled_nuggets_12', 1, 'order');
      return count === null || count === 8 ? one('chickfila_grilled_nuggets_8', 8, 'count') : [];
    }
    if (count === 5) return one('chickfila_nuggets_5', 1, 'order');
    if (count === 12) return one('chickfila_nuggets_12', 12, 'count');
    // Another count (30, or a number of orders) is left to the menu name match.
    return count === null || count === 8 ? one('chickfila_nuggets_8', 8, 'count') : [];
  }

  if (segment.includes('fries')) {
    if (segment.includes('large')) return one('chickfila_waffle_fries_large', 1, 'large order');
    if (segment.includes('small')) return one('chickfila_waffle_fries_small', 1, 'small order');
    return one('chickfila_waffle_fries', 1, 'medium order');
  }

  // Only the plain sandwich is the classic one. A spicy, deluxe, grilled or breakfast
  // sandwich has its own menu row.
  if (segment.includes('sandwich') && !/\b(?:spicy|deluxe|grilled|club|egg|biscuit|muffin)\b/.test(segment)) {
    return one('chickfila_sandwich', 1, 'sandwich');
  }

  return [];
}

// "10 piece mcnuggets", "a 20 pc", "6 nuggets": the count picks the menu row.
function mcNuggetCount(segment: string) {
  const count = segment.match(/\b(\d+)\s*(?:-?\s*(?:count|ct|pc|pcs|piece|pieces))?\s+(?:[a-z]+\s+){0,2}(?:mc\s*)?nugg/)?.[1]
    ?? segment.match(/\b(?:mc\s*)?nugg\w*\s+(\d+)\s*(?:count|ct|pc|pcs|piece|pieces)?\b/)?.[1];
  return count ? Number(count) : null;
}

function matchMcDonaldsSegment(segment: string, factor: number): ParsedFoodItem[] {
  const one = (id: string, unit: string) => {
    const food = findCatalogFoodById(id);
    return food ? scaleItems([scaleCatalogFood(food, 1, unit)], factor) : [];
  };
  const noCheese = /\b(?:no|without|hold)\s+cheese\b/.test(segment);
  const burger = (id: string) => {
    const food = findCatalogFoodById(id);
    if (!food) return [];
    const item = scaleCatalogFood(food, 1, 'burger');
    return scaleItems([noCheese ? removeCheeseModifier(item) : item], factor);
  };

  if (segment.includes('big mac') || segment.includes('bigmac')) return burger('mcdonalds_big_mac');

  // A spicy or deluxe chicken sandwich, or a breakfast item, has its own menu row.
  if ((segment.includes('mcchicken') || segment.includes('mc chicken')) && !/\b(?:spicy|deluxe)\b/.test(segment)) {
    return one('mcdonalds_mcchicken', 'sandwich');
  }

  if (segment.includes('mcdouble') || segment.includes('mc double')) return burger('mcdonalds_mcdouble');

  // Only the plain cheeseburger: a double cheeseburger or a bacon one is another menu row.
  if (segment.includes('cheeseburger') && !/\b(?:double|triple|bacon|quarter)\b/.test(segment)) return burger('mcdonalds_cheeseburger');

  if (/\bnugg/.test(segment)) {
    const count = mcNuggetCount(segment);
    // Another count is left to the menu name match.
    return count !== null && [4, 6, 10, 20].includes(count) ? one(`mcdonalds_nuggets_${count}`, 'order') : [];
  }

  if ((segment.includes('fries') || /\bfry\b/.test(segment)) && !/\b(?:hash|nacho|curly|cheese)\b/.test(segment)) {
    if (segment.includes('large')) return one('mcdonalds_fries_large', 'large order');
    if (segment.includes('small')) return one('mcdonalds_fries_small', 'small order');
    return one('mcdonalds_fries', 'medium order');
  }

  // The soft drink row is a regular medium soda. A diet or zero sugar soda, a shake or a
  // coffee drink is not that row.
  if ((segment.includes('coke') || segment.includes('sprite') || /\b(?:soda|soft drink|drink)\b/.test(segment))
    && !/\b(?:diet|zero|shake|coffee|frappe|smoothie|juice|milk|water|tea)\b/.test(segment)) {
    // The row is a medium. A small or large soda has no row, so it is left to the estimate.
    return /\b(?:small|large|kids?)\b/.test(segment) ? [] : one('mcdonalds_soft_drink', 'medium');
  }

  return [];
}

function matchRestaurantAlias(segment: string, brand: Exclude<KnownRestaurantBrand, null>, factor: number) {
  const food = findCatalogFoodByBestMatch(segment, brand);
  if (!food) return [];

  const item = scaleRestaurantCatalogFoodForSegment(food, segment);
  const modifiedItem = brand === 'Five Guys' ? applyFiveGuysModifierGraph(item, segment) : item;

  return scaleItems([modifiedItem], factor);
}

function matchRestaurantSegment(segment: string, brand: Exclude<KnownRestaurantBrand, null>, factor: number) {
  let matchedItems: ParsedFoodItem[] = [];

  if (brand === 'Chipotle') matchedItems = matchChipotleSegment(segment, factor);
  else if (brand === 'Starbucks') matchedItems = matchStarbucksSegment(segment, factor);
  else if (brand === 'Chick-fil-A') matchedItems = matchChickFilASegment(segment, factor);
  else if (brand === "McDonald's") matchedItems = matchMcDonaldsSegment(segment, factor);
  if (matchedItems.length) {
    return matchedItems;
  }

  // A Chipotle bowl, burrito or taco order is built from its parts. A best-name match on the whole
  // order picks one random component ("a chipotle bowl" -> Chipotle steak), so don't guess one.
  if (brand === 'Chipotle' && /\b(?:bowls?|burritos?|tacos?|salads?|quesadillas?)\b/.test(segment)) {
    return [];
  }

  // Menu items with no sourced row of their own. A best-name match would pick a longer menu item
  // that only contains the word ("wendys fries" -> Baconator Fries, "wendys chili" -> Chili Cheese
  // Fries, "starbucks cold brew" -> Vanilla Sweet Cream Cold Brew), so leave them to the estimate.
  if (brand === "Wendy's" && (
    (/\b(?:fries|fry)\b/.test(segment) && !/\b(?:baconator|chili|cheese)\b/.test(segment))
    || (/\bchili\b/.test(segment) && !/\b(?:fries|fry|potato)\b/.test(segment))
    || /\bfrost(?:y|ies)\b/.test(segment)
    || (/\bsalads?\b/.test(segment) && !/\btaco\b/.test(segment)))) {
    return [];
  }
  // A size the soda row doesn't have ("a large coke") is not the medium row.
  if (brand === "McDonald's" && /\b(?:coke|sprite|soda|soft drink|dr pepper|fanta)\b/.test(segment) && !/\b(?:diet|zero)\b/.test(segment)
    && /\b(?:small|large|kids?)\b/.test(segment)) {
    return [];
  }
  // "kfc 3 piece" or "2 piece extra crispy" is a mix of pieces, not one named piece.
  if (brand === 'KFC' && /\b(?:\d+|two|three|four|five|six|eight|ten|twelve)\s*-?\s*(?:pieces?|pc|pcs)\b/.test(segment) && !/\b(?:breasts?|drumsticks?|legs?|thighs?|wings?|tenders?|nuggets?|strips?)\b/.test(segment)) {
    return [];
  }
  // Only a category word ("a taco bell burrito", "mcdonalds breakfast", "kfc chicken") names no menu item.
  const said = segment.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/)
    .filter((word) => word && !/^(?:\d+|a|an|the|one|two|some|of|from|at|my|i|had|ate|got|and|with|small|medium|large|regular)$/.test(word));
  if (said.length && said.every((word) => /^(?:burgers?|burritos?|breakfast|lunch|dinner|meals?|combos?|food|sandwich(?:es)?|chicken|drinks?|coffee|dessert|snacks?|sides?|wraps?|salads?|sausage|bacon|eggs?|cheese)$/.test(word))) {
    return [];
  }
  if (brand === 'Starbucks' && /\b(?:cold brew|iced coffee|americano|brewed coffee|pike place|drip coffee|black coffee)\b/.test(segment)
    && !/\b(?:sweet cream|vanilla|caramel|mocha|chocolate|pumpkin|pistachio|frappuccino)\b/.test(segment)) {
    return [];
  }

  return matchRestaurantAlias(segment, brand, factor);
}

function extractPackagedQuantity(segment: string, unit: string) {
  const quantityReadySegment = segment.replace(/\b\d+(?:\.\d+)?\s*(?:g|gram|grams)\b/g, '').trim();
  const wordQuantityMatch = quantityReadySegment.match(/\b(a|an|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:[a-z]+\s+){0,4}(?:servings?|bags?|packs?|bottles?|shakes?|cans?|cups?|cakes?|cookies?|bars?)\b/i);
  // A digit counts the same way a word does ("2 premier protein shakes" is two, like "two premier protein
  // shakes"), but never a size inside the name ("a 12 oz can", "a 20 count bag").
  const digitQuantityMatch = quantityReadySegment.match(/(?<![\d.])(\d+(?:\.\d+)?)\s+((?:[a-z&'-]+\s+){1,4})(?:servings?|bags?|packs?|bottles?|shakes?|cans?|cups?|cakes?|cookies?|bars?)\b/i);
  const digitQuantity = digitQuantityMatch && !/\b(?:oz|ounces?|fl|fluid|ml|millilit(?:er|re)s?|cl|centilit(?:er|re)s?|l|lit(?:er|re)s?|g|grams?|kg|kilograms?|lbs?|pounds?|count|ct|pack|calories?|cal|kcal|percent)\b/i.test(digitQuantityMatch[2] ?? '')
    ? Number(digitQuantityMatch[1]) : null;
  const wordQuantity = (wordQuantityMatch ? countWordMap[wordQuantityMatch[1]?.toLowerCase() ?? ''] : null) ?? digitQuantity;

  if (unit === 'bar') {
    if (wordQuantity) return wordQuantity;
    return quantityMatch(quantityReadySegment, /(\d+(?:\.\d+)?)\s*(?:quest\s+)?(?:bar|bars)/, 1);
  }

  if (unit === 'bottle') {
    if (wordQuantity) return wordQuantity;
    return quantityMatch(quantityReadySegment, /(\d+(?:\.\d+)?)\s*(?:bottle|bottles|shake|shakes)/, 1);
  }

  if (unit === 'can') {
    if (wordQuantity) return wordQuantity;
    return quantityMatch(quantityReadySegment, /(\d+(?:\.\d+)?)\s*(?:can|cans)/, 1);
  }

  if (unit === 'cup') {
    if (wordQuantity) return wordQuantity;
    return quantityMatch(quantityReadySegment, /(\d+(?:\.\d+)?)\s*(?:cup|cups)/, 1);
  }

  if (unit === 'cake') {
    if (wordQuantity) return wordQuantity;
    return quantityMatch(quantityReadySegment, /(\d+(?:\.\d+)?)\s+(?:[a-z]+\s+){0,4}(?:rice cake|rice cakes|cake|cakes)/, 1);
  }

  if (unit === 'serving') {
    if (wordQuantity) return wordQuantity;
    return quantityMatch(quantityReadySegment, /(\d+(?:\.\d+)?)\s*(?:serving|servings|bag|bags|pack|packs)/, /\b(?:whole|entire)\s+bag\b/.test(quantityReadySegment) ? 1 : 1);
  }

  if (unit === 'cookie') {
    if (wordQuantity) return wordQuantity;
    return quantityMatch(quantityReadySegment, /(\d+(?:\.\d+)?)\s*(?:cookie|cookies)/, 1);
  }

  if (wordQuantity) return wordQuantity;
  return quantityMatch(quantityReadySegment, /(\d+(?:\.\d+)?)/, 1);
}

function buildPackagedMatchNotes(segment: string, foodName: string) {
  if (/\b\d+(?:\.\d+)?\s*(?:g|gram|grams)\b/.test(segment)) {
    return `Estimated as ${foodName}. Adjust if needed.`;
  }

  if (segment.includes('white cheddar') || segment.includes('quaker') || segment.includes('fairlife') || segment.includes('core power') || segment.includes('premier protein')) {
    return `Matched to ${foodName}. Adjust if your exact product or flavor differs.`;
  }

  return `Matched to ${foodName}.`;
}

function getPackagedBrandCandidates(brand: Exclude<KnownPackagedBrand, null>, segment: string) {
  const hasProteinSignal = /\b(?:26|42)\s*(?:g|gram|grams)\b/.test(segment);
  const mentionsCorePower = segment.includes('core power') || segment.includes('elite');

  if (brand === 'Fairlife' && (hasProteinSignal || mentionsCorePower)) {
    return ['Fairlife', 'Core Power'] as const;
  }

  if (brand === 'Core Power') {
    return ['Core Power'] as const;
  }

  return [brand] as const;
}

function looksLikePackagedSnack(segment: string) {
  return packagedSnackRegex.test(segment) || Boolean(detectPackagedBrand(segment));
}

function normalizePackagedSearch(segment: string) {
  return segment
    .replace(/\bwhich\s+are\b/g, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*[-–]\s*\d+(?:\.\d+)?\s*(?:cals?|calories?)\s*(?:each)?\b/g, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*(?:cals?|calories?)\s*(?:each)?\b/g, ' ')
    .replace(/^\s*(?:\d+(?:\.\d+)?|a|an|one|two|three|four|five|six)\s+/i, '')
    .replace(/\beach\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchPackagedSegment(segment: string): ParsedFoodItem[] {
  if (!looksLikePackagedSnack(segment)) {
    return [];
  }

  const brand = detectPackagedBrand(segment);
  const packagedSearch = normalizePackagedSearch(segment);
  const candidateMatches = [
    ...(brand ? getPackagedBrandCandidates(brand, packagedSearch).map((candidateBrand) => findCatalogFoodMatch(packagedSearch, candidateBrand)) : []),
  ].filter((candidate): candidate is NonNullable<ReturnType<typeof findCatalogFoodMatch>> => Boolean(candidate));

  const match = candidateMatches.sort((left, right) => right.score - left.score)[0] ?? findCatalogFoodMatch(packagedSearch) ?? null;

  if (!match) {
    return [];
  }
  // Alias overlap isn't identity: "quest chocolate chip cookie dough bar" contains the cookie's alias.
  // Only the form and flavor rules here: typo'd queries ("diet cooe") fail word coverage but are the product.
  const identity = checkIdentity({ query: packagedSearch, recordName: match.food.canonicalName, recordBrand: match.food.brand });
  if (identity.violations.some((violation) => /, you said /.test(violation.detail))) {
    return [];
  }

  const food = match.food;
  const quantity = extractPackagedQuantity(segment, food.servingUnit);
  const scaled = scaleCatalogFood(food, quantity, food.servingUnit);

  return [
    {
      ...scaled,
      notes: buildPackagedMatchNotes(segment, food.canonicalName),
      source_name: match.exactProduct || match.exactAlias
        ? `${scaled.source_name ?? 'Branded nutrition reference'} · high-confidence product match`
        : scaled.source_name,
      confidence_label: match.exactProduct || match.exactAlias ? 'Verified' : 'Matched',
      match_type: match.exactProduct || match.exactAlias ? 'exact_branded' : 'fuzzy_branded',
      matched_query: food.canonicalName,
      used_ai_fallback: false,
    },
  ];
}

function matchGenericSegment(segment: string): ParsedFoodItem[] {
  const items: ParsedFoodItem[] = [];
  const packagedItems = matchPackagedSegment(segment);
  if (packagedItems.length) {
    return packagedItems;
  }

  if (segment.includes('alfredo')) {
    const chicken = findCatalogFoodById('generic_grilled_chicken_breast');
    const pasta = findCatalogFoodById('generic_cooked_pasta');

    if (chicken) items.push(scaleCatalogFood(chicken, 4, 'oz'));
    if (pasta) items.push(scaleCatalogFood(pasta, 1.5, 'cup'));

    items.push(
      makeEstimatedItem(
        'Alfredo sauce',
        1,
        'serving',
        { calories: 220, protein: 4, carbs: 6, fat: 20, fiber: 0, sugar: 2, sodium: 420 },
        'Estimated fallback for homemade Alfredo sauce'
      )
    );

    return items;
  }

  if (segment.includes('protein shake')) {
    const whey = findCatalogFoodById('generic_whey_protein');
    const almondMilk = segment.includes('almond milk') ? findCatalogFoodById('generic_almond_milk') : null;
    if (whey) items.push(scaleCatalogFood(whey, 1, 'scoop'));
    if (almondMilk) items.push(scaleCatalogFood(almondMilk, 1, 'cup'));
    return items;
  }

  if (segment.includes('egg')) {
    const egg = findCatalogFoodById('generic_large_egg');
    if (egg) {
      items.push(scaleCatalogFood(egg, quantityMatch(segment, /(\d+(?:\.\d+)?)\s*(?:scrambled\s+)?(?:egg|eggs)/, 1), 'egg'));
    }
  }

  if (segment.includes('toast') || segment.includes('bread')) {
    const bread = findCatalogFoodById('generic_bread');
    if (bread) {
      const quantity = quantityMatch(segment, /(\d+(?:\.\d+)?)\s*(?:slice|slices)\s+(?:of\s+)?(?:toast|bread)/, segment.includes('toast') ? 2 : 1);
      items.push(scaleCatalogFood(bread, quantity, 'slice'));
    }
  }

  if (segment.includes('rice') && !segment.includes('rice cake')) {
    const rice = findCatalogFoodById('generic_cooked_white_rice');
    if (rice) {
      if (/scoop|scoops/.test(segment)) {
        const scoops = quantityMatch(segment, /(\d+(?:\.\d+)?)\s*(?:scoop|scoops)\s+(?:of\s+)?(?:white\s+)?rice/, 1);
        items.push(scaleCatalogFood(rice, scoops * 0.5, 'cup'));
      } else if (/cup|cups/.test(segment)) {
        items.push(scaleCatalogFood(rice, quantityMatch(segment, /(\d+(?:\.\d+)?)\s*(?:cup|cups)\s+(?:of\s+)?(?:white\s+)?rice/, 1), 'cup'));
      }
    }
  }

  if (segment.includes('chicken') && !segment.includes('sandwich')) {
    const chicken = findCatalogFoodById('generic_grilled_chicken_breast');
    if (chicken && (items.length === 0 || /grilled|homemade|oz|ounce|ounces/.test(segment))) {
      items.push(scaleCatalogFood(chicken, quantityMatch(segment, /(\d+(?:\.\d+)?)\s*(?:oz|ounce|ounces)\s+(?:of\s+)?(?:grilled\s+)?chicken/, 4), 'oz'));
    }
  }

  if (segment.includes('pasta')) {
    const pasta = findCatalogFoodById('generic_cooked_pasta');
    if (pasta) {
      const quantity = /cup|cups/.test(segment)
        ? quantityMatch(segment, /(\d+(?:\.\d+)?)\s*(?:cup|cups)\s+(?:of\s+)?pasta/, 1)
        : 1.5;
      items.push(scaleCatalogFood(pasta, quantity, 'cup'));
    }
  }

  if ((segment.includes('oats') || segment.includes('oatmeal')) && !segment.includes('quaker oats') && !segment.includes('rice cake')) {
    const oats = findCatalogFoodById('generic_oats');
    if (oats) items.push(scaleCatalogFood(oats, quantityMatch(segment, /(\d+(?:\.\d+)?)\s*(?:cup|cups)\s+(?:of\s+)?(?:oats|oatmeal)/, 0.5), 'cup'));
  }

  if (segment.includes('banana')) {
    const banana = findCatalogFoodById('generic_banana');
    if (banana) items.push(scaleCatalogFood(banana, quantityMatch(segment, /(\d+(?:\.\d+)?)\s*(?:banana|bananas)/, 1), 'banana'));
  }

  if (segment.includes('apple')) {
    const apple = findCatalogFoodById('generic_apple');
    if (apple) items.push(scaleCatalogFood(apple, quantityMatch(segment, /(\d+(?:\.\d+)?)\s*(?:apple|apples)/, 1), 'apple'));
  }

  if (segment.includes('rice cake')) {
    const riceCake = findCatalogFoodById('generic_rice_cake');
    if (riceCake) items.push(scaleCatalogFood(riceCake, quantityMatch(segment, /(\d+(?:\.\d+)?)\s*(?:rice cake|rice cakes)/, 1), 'cake'));
  }

  if (segment.includes('bagel')) {
    const bagel = findCatalogFoodById('generic_bagel');
    if (bagel) items.push(scaleCatalogFood(bagel, quantityMatch(segment, /(\d+(?:\.\d+)?)\s*(?:bagel|bagels)/, 1), 'bagel'));
  }

  // Only the cookie itself: "quest cookies and cream" and "quest chocolate chip cookie dough bar" are bars.
  if (segment.includes('quest') && /\bcookies?\b/.test(segment) && !/\bbars?\b/.test(segment)
    && !/\bcookies?\s*(?:and|&|n|'n)\s*cream\b|\bcookie dough\b/.test(segment)) {
    const cookie = findCatalogFoodById('quest_chocolate_chip_cookie');
    if (cookie) items.push(scaleCatalogFood(cookie, extractPackagedQuantity(segment, 'cookie'), 'cookie'));
  }

  if (segment.includes('protein bar')) {
    const proteinBar = findCatalogFoodById('generic_protein_bar');
    if (proteinBar) items.push(scaleCatalogFood(proteinBar, quantityMatch(segment, /(\d+(?:\.\d+)?)\s*(?:protein bar|protein bars)/, 1), 'bar'));
  }

  if (segment.includes('greek yogurt') || (/\byogurt\b/.test(segment) && !detectPackagedBrand(segment))) {
    const greekYogurt = findCatalogFoodById('generic_greek_yogurt');
    if (greekYogurt) {
      const grams = extractExplicitGramQuantity(segment);
      if (grams) {
        const standardServing = scaleCatalogFood(greekYogurt, 1, 'cup');
        items.push({
          ...standardServing,
          quantity: grams,
          unit: 'g',
          is_trusted: false,
          confidence_label: 'Needs Review',
          match_type: 'generic_estimate',
          notes: [
            standardServing.notes,
            `User requested ${grams} g, but the local generic yogurt reference is cup-based. Review serving size before saving.`,
          ].filter(Boolean).join(' '),
        });
      } else {
        items.push(
          scaleCatalogFood(
            greekYogurt,
            quantityMatch(segment, /(\d+(?:\.\d+)?)\s*(?:greek\s+)?(?:yogurt|yogurts|cup|cups|container|containers)/, 1),
            'cup',
          ),
        );
      }
    }
  }

  if (segment.includes('cheese')) {
    const cheese = findCatalogFoodById('generic_cheese');
    if (cheese) items.push(scaleCatalogFood(cheese, quantityMatch(segment, /(\d+(?:\.\d+)?)\s*(?:slice|slices)\s+(?:of\s+)?cheese/, 1), 'slice'));
  }

  if (segment.includes('corn') && segment.includes('cob')) {
    const corn = findCatalogFoodById('generic_corn_on_the_cob');
    if (corn) items.push(scaleCatalogFood(corn, quantityMatch(segment, /(\d+(?:\.\d+)?)\s*(?:corn|cobs?|ears?)/, 1), 'ear'));
    if (segment.includes('butter')) {
      const butter = findCatalogFoodById('generic_butter');
      if (butter) items.push(scaleCatalogFood(butter, 1, 'tbsp'));
    }
  }

  return items;
}

function estimateFallbackSegment(segment: string): ParsedFoodItem | null {
  if (segment.includes('alfredo')) {
    return makeEstimatedItem(
      'Alfredo sauce',
      1,
      'serving',
      { calories: 220, protein: 4, carbs: 6, fat: 20, fiber: 0, sugar: 2, sodium: 420 },
      'Estimated fallback for homemade Alfredo sauce'
    );
  }

  if (segment.includes('hash brown')) {
    return makeEstimatedItem(
      'Hash browns',
      1,
      'serving',
      { calories: 180, protein: 2, carbs: 24, fat: 8, fiber: 2, sugar: 0, sodium: 320 },
      'Estimated fallback for unmatched side item'
    );
  }

  if (segment.includes('chips')) {
    return makeEstimatedItem(
      'Chips',
      1,
      'serving',
      { calories: 160, protein: 2, carbs: 15, fat: 10, fiber: 1, sugar: 1, sodium: 170 },
      'Estimated fallback for unmatched snack item'
    );
  }

  if (segment.includes('fries') || segment.includes('fry')) {
    const isMedium = segment.includes('medium');
    return makeEstimatedItem(
      isMedium ? 'Medium fries' : 'Fries',
      1,
      isMedium ? 'medium order' : 'order',
      { calories: isMedium ? 350 : 320, protein: isMedium ? 5 : 4, carbs: isMedium ? 48 : 43, fat: isMedium ? 16 : 15, fiber: 5, sugar: 0, sodium: isMedium ? 520 : 470 },
      'Estimated fallback for unmatched restaurant fries'
    );
  }

  if (segment.includes('cookie')) {
    return makeEstimatedItem(
      'Cookie',
      1,
      'cookie',
      { calories: 190, protein: 2, carbs: 27, fat: 8, fiber: 1, sugar: 16, sodium: 140 },
      'Estimated fallback for unmatched dessert item'
    );
  }

  return null;
}

function sizeConflictsWithMessage(item: { catalog_food_id?: string | null }, message: string) {
  const food = item.catalog_food_id ? findCatalogFoodById(item.catalog_food_id) : null;
  return Boolean(food && conflictsWithMenuSize(message, food));
}

const pluralMenuWords = /\b(donut|doughnut|bagel|munchkin|muffin|croissant|sub|footlong|sandwich|wrap|latte|coffee|slice|cheesecake)(?:e?s)\b/g;

// "2 boston kreme donuts from dunkin" or "medium iced coffee with cream and sugar from dunkin"
// names one menu item. Try the whole phrase as an exact menu alias before splitting it on
// "and"/"with", which would turn one item into fragments or duplicate rows.
const leadIn = /^\s*(?:(?:i|we)\s+(?:just\s+)?(?:had|ate|got|ordered|picked\s+up|grabbed|bought)|log|add|track)\s+/;
const leadingCountPattern = /^\s*(?:(?:(?:i|we)\s+(?:just\s+)?(?:had|ate|got|ordered|picked\s+up|grabbed|bought)|log|add|track)\s+)?(\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten)\s+/;
// "for lunch", "at home", "this afternoon" say when or where, not what.
const whenTail = /\s+(?:for\s+(?:breakfast|brunch|lunch|dinner|a\s+snack|snack)|today|tonight|yesterday|this\s+(?:morning|afternoon|evening)|at\s+(?:home|work|school)|after\s+(?:work|school|the\s+gym))\s*$/;
function withoutWhen(text: string) {
  let rest = text;
  while (whenTail.test(rest)) rest = rest.replace(whenTail, '');
  return rest;
}

function leadingCount(text: string) {
  const countMatch = text.match(leadingCountPattern);
  return countMatch ? countWordMap[countMatch[1]!] ?? (Number(countMatch[1]) || 1) : 1;
}

function matchWholeRestaurantItem(text: string, brand: Exclude<KnownRestaurantBrand, null>, mealType: MealTypeValue) {
  const countMatch = text.match(leadingCountPattern);
  const quantity = leadingCount(text);
  const rest = withoutWhen(countMatch ? text.slice(countMatch[0].length) : text.replace(leadIn, ''));
  const cleaned = withoutWhen(cleanSegment(rest));
  const candidates = [...new Set([rest, cleaned].flatMap(candidate => [candidate.trim(), candidate.replace(pluralMenuWords, '$1').trim()]))].filter(Boolean);
  for (const candidate of candidates) {
    const match = findCatalogFoodMatch(candidate, brand);
    if (!match?.exactAlias || conflictsWithMenuSize(text, match.food)) continue;
    const item = scaleCatalogFood(match.food, quantity, match.food.servingUnit);
    return makeCatalogMealResponse(mealType, [{ ...item, used_ai_fallback: false }], 0.9);
  }
  return null;
}

export function getTrustedCatalogEstimate(text: string, mealType: MealTypeValue): ParsedMealResponse | null {
  // "cookies and cream" is one flavor, not two foods to split on "and".
  const normalized = normalizeRestaurantText(text).replace(/\bcookies?\s*(?:and|&|n|'n)\s*cream\b/g, 'cookies n cream');
  if (/\bdavid\b/.test(normalized) && /\branch\b/.test(normalized) && /\b(?:flavou?r|sunflower|seeds?)\b/.test(normalized)) {
    const davidSeeds = findCatalogFoodById('david_sunflower_seeds');
    if (davidSeeds) {
      const unit = /\b(?:whole|entire)\s+bag\b|\bbag\b/.test(normalized) ? 'bag' : 'serving';
      return makeCatalogMealResponse(mealType, [{ ...scaleCatalogFood(davidSeeds, 1, unit), used_ai_fallback: false }], 0.9);
    }
  }

  const restaurantBrand = detectRestaurantBrand(normalized);
  const segments = restaurantBrand ? splitRestaurantSegments(normalized) : splitGenericSegments(normalized);
  // Only step in where the split would break one item apart or lose its count.
  const splitLosesItem = segments.length > 1 || (segments.length === 1 && leadingCount(normalized) !== extractRestaurantItemQuantity(segments[0]!));
  const wholeItem = restaurantBrand && splitLosesItem ? matchWholeRestaurantItem(normalized, restaurantBrand, mealType) : null;
  if (wholeItem) return wholeItem;
  const items: ParsedFoodItem[] = [];
  const portionFactor = restaurantBrand ? extractMealPortionFactor(normalized) : 1;

  for (const segment of segments) {
    let matchedItems = restaurantBrand
      ? matchRestaurantSegment(segment, restaurantBrand, portionFactor).filter(item =>
          // A neighboring side cannot borrow the sandwich name from the full message.
          (segments.length === 1 || !item.catalog_food_id || !restaurantItemMiss(item.food_name, segment, item.catalog_food_id))
          // A fragment ("subway steak") cannot pick a size the message rules out ("footlong").
          && !sizeConflictsWithMessage(item, normalized))
      : matchGenericSegment(segment);
    // Handle a separate, plain egg portion without treating an egg sandwich as generic.
    if (restaurantBrand && segments.length > 1 && !matchedItems.length && /^(?:\d+(?:\.\d+)?\s+)?(?:scrambled\s+)?eggs?$/.test(segment.trim())) {
      matchedItems = matchGenericSegment(segment);
    }
    if (matchedItems.length) {
      items.push(...matchedItems.map((item) => ({
        ...item,
        confidence_label: (item.confidence_label ?? defaultConfidenceLabel(item)) as ParsedFoodItem['confidence_label'],
        match_type: (item.match_type ?? defaultMatchType(item)) as ParsedFoodItem['match_type'],
      }) as ParsedFoodItem));
      // "a burrito and chips": chips said beside the menu item. The chip in "chocolate chip cookie" is not a side.
      if (restaurantBrand && /\bchips?\b/.test(segment.replace(/\b(?:chocolate|mint|peanut butter|toffee|cookie)\s+chips?\b/g, ''))
        && !matchedItems.some((item) => /\bchips?\b/i.test(item.food_name))) {
        const chips = estimateFallbackSegment('chips');
        if (chips) items.push(chips);
      }

      continue;
    }

    const fallbackItem = estimateFallbackSegment(segment);
    if (fallbackItem) {
      items.push(fallbackItem);
    }
  }

  const sourceBackedItemCount = items.filter((item) => item.is_trusted || /official nutrition/i.test(item.source_name ?? '')).length;
  if (!sourceBackedItemCount) {
    return null;
  }

  const confidenceScore = sourceBackedItemCount === items.length && items.every((item) => item.is_trusted) ? 0.9 : 0.78;
  return makeCatalogMealResponse(mealType, items, confidenceScore);
}
