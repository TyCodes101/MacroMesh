import { normalizeQuantityNotation } from '@/lib/nutrition/quantityText';
import type { NormalizedFoodQuery } from '@/lib/nutrition/types';

const quantityWords: Record<string, number> = {
  half: 0.5,
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
};

const brandHints: Array<{ pattern: RegExp; brand: string; naturalUnit?: string }> = [
  { pattern: /\barby'?s\b|\barbys\b|\barby\b/, brand: "Arby's" },
  { pattern: /\bmcdonalds\b/, brand: "McDonald's" },
  { pattern: /\bmcd\b/, brand: "McDonald's" },
  { pattern: /\bburger king\b|\bburgerking\b/, brand: 'Burger King' },
  { pattern: /\btaco bell\b/, brand: 'Taco Bell' },
  { pattern: /\bchipotle\b/, brand: 'Chipotle' },
  { pattern: /\bchick fil a\b|\bchic fil a\b|\bchickfila\b|\bchicfila\b/, brand: 'Chick-fil-A' },
  { pattern: /\bsubway\b/, brand: 'Subway' },
  { pattern: /\bwhite castle\b|\bwhitecastle\b/, brand: 'White Castle' },
  { pattern: /\blittle caesars\b/, brand: 'Little Caesars' },
  { pattern: /\bstarbucks\b/, brand: 'Starbucks' },
  { pattern: /\bwendys\b|\bwendy s\b/, brand: "Wendy's" },
  { pattern: /\bdunkin\b/, brand: 'Dunkin' },
  { pattern: /\bpanda express\b/, brand: 'Panda Express' },
  { pattern: /\bqdoba\b/, brand: 'Qdoba' },
  { pattern: /\bfive guys\b|\bfiveguys\b/, brand: 'Five Guys' },
  { pattern: /\bculver'?s\b|\bculvers\b/, brand: "Culver's" },
  { pattern: /\bpanera\b/, brand: 'Panera' },
  { pattern: /\bpopeyes\b/, brand: 'Popeyes' },
  { pattern: /\bkfc\b/, brand: 'KFC' },
  { pattern: /\bdomino'?s\b|\bdominos\b/, brand: "Domino's" },
  { pattern: /\bpizza hut\b|\bpizzahut\b/, brand: 'Pizza Hut' },
  { pattern: /\braising cane'?s\b|\braising canes\b/, brand: "Raising Cane's" },
  { pattern: /\bjersey mike'?s\b|\bjersey mikes\b/, brand: "Jersey Mike's" },
  { pattern: /\btexas roadhouse\b/, brand: 'Texas Roadhouse' },
  { pattern: /\bfairlife\b/, brand: 'Fairlife' },
  { pattern: /\bcore power\b/, brand: 'Core Power' },
  { pattern: /\bquest\b/, brand: 'Quest' },
  { pattern: /\bpremier protein\b/, brand: 'Premier Protein' },
  { pattern: /\bquaker(?: oats)?\b/, brand: 'Quaker' },
  { pattern: /\btrader joe'?s\b|\btrader joes\b/, brand: "Trader Joe's" },
  { pattern: /\bchobani\b/, brand: 'Chobani' },
  { pattern: /\bkodiak\b/, brand: 'Kodiak' },
  { pattern: /\bgatorade\b/, brand: 'Gatorade' },
  { pattern: /\bnature valley\b/, brand: 'Nature Valley' },
  { pattern: /\bmuscle milk\b|\bmusclemilk\b/, brand: 'Muscle Milk' },
  { pattern: /\bbarebells?\b/, brand: 'Barebells' },
  { pattern: /\bgt'?s\b|\bgt s\b/, brand: "GT's" },
  { pattern: /\blesser\s*evil\b/, brand: 'LesserEvil' },
  { pattern: /\bdavid\b/, brand: 'David' },
  { pattern: /\bdoritos\b/, brand: 'Doritos' },
  { pattern: /\bcheetos\b|\bcheeots\b/, brand: 'Cheetos' },
  { pattern: /\bcoca cola\b|\bdiet coke\b|\bcoke zero\b|\bcoke\b/, brand: 'Coca-Cola' },
  { pattern: /\bgoldfish\b|\bgold fish\b/, brand: 'Goldfish' },
  { pattern: /\bcheez it\b|\bcheezit\b/, brand: 'Cheez-It' },
  { pattern: /\bskittles?\b/, brand: 'Skittles', naturalUnit: 'pack' },
  { pattern: /\bsnickers?\b/, brand: 'Snickers', naturalUnit: 'bar' },
  { pattern: /\bmms?\b|\bm and ms?\b/, brand: "M&M's", naturalUnit: 'pack' },
  { pattern: /\bben\s*(?:and|&)\s*jerrys\b|\bben jerrys\b/, brand: "Ben & Jerry's" },
];

// Note: keep ingredient words (ex: butter, oil, cream, jelly, ranch) out of this list,
// otherwise we can accidentally drop meaningful add-ons like "baked potato with butter".
// Preparation words are identity constraints, not conversational filler. Losing
// "cooked" here allowed raw rice to outrank cooked rice downstream.
const fillerRegex = /\b(?:which|that|are|is|were|was|they|them|the|a|an|my|had|ate|drank|log|add|track|please|snack|breakfast|lunch|dinner|with|and|for|about|around|roughly|like|or|did|have|i|it|no|not|actually|sorry|correction|meant|just|each|cal|cals|calorie|calories)\b/g;

const compoundFoodDefinitions = [
  { pattern: /\bcottage cheese\b/, baseSearch: 'cottage cheese', matched: 'Cottage Cheese', unitHint: null },
  { pattern: /\bwhite cheddar rice cakes?\b/, baseSearch: 'white cheddar rice cake', matched: 'White cheddar rice cakes', unitHint: 'cake' },
  { pattern: /\brice cakes?\b/, baseSearch: 'rice cake', matched: 'Rice cakes', unitHint: 'cake' },
  { pattern: /\bprotein bars?\b/, baseSearch: 'protein bar', matched: 'Protein bar', unitHint: 'bar' },
  { pattern: /\bchicken sandwich\b/, baseSearch: 'chicken sandwich', matched: 'Chicken sandwich', unitHint: 'sandwich' },
  { pattern: /\bpeanut butter\b/, baseSearch: 'peanut butter', matched: 'Peanut butter', unitHint: null },
  { pattern: /\bice cream\b/, baseSearch: 'ice cream', matched: 'Ice cream', unitHint: null },
  { pattern: /\bgrilled chicken(?: breast)?\b/, baseSearch: 'grilled chicken breast', matched: 'Grilled chicken breast', unitHint: 'breast' },
  { pattern: /\bhash browns?\b/, baseSearch: 'hash brown', matched: 'Hash browns', unitHint: null },
  { pattern: /\bfrench fries\b|\bfries\b/, baseSearch: 'french fries', matched: 'French fries', unitHint: null },
  { pattern: /\bmac(?: and| n)? cheese\b/, baseSearch: 'mac and cheese', matched: 'Mac and cheese', unitHint: null },
  { pattern: /\bpopcorn\b/, baseSearch: 'popcorn', matched: 'Popcorn', unitHint: null },
  { pattern: /\bcrackers?\b/, baseSearch: 'cracker', matched: 'Crackers', unitHint: null },
  { pattern: /\bchips\b/, baseSearch: 'chips', matched: 'Chips', unitHint: null },
];

function cleanupFreeText(text: string) {
  return normalizeQuantityNotation(text)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/(\d)\.(?=\d)/g, '$1~')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/\bchipolte\b/g, 'chipotle')
    .replace(/\bkit\s+katt\b/g, 'kit kat')
    .replace(/\bchiken\b/g, 'chicken')
    .replace(/\bmcdonlads\b/g, 'mcdonalds')
    .replace(/\bcheeots\b/g, 'cheetos')
    .replace(/\bskitles\b/g, 'skittles')
    .replace(/\bprotien\b/g, 'protein')
    .replace(/\bmcdoublee\b/g, 'mcdouble')
    .replace(/\bpremeir\b/g, 'premier')
    .replace(/\bdorittos\b/g, 'doritos')
    .replace(/\bchoclate\b/g, 'chocolate')
    .replace(/\bnuggest\b/g, 'nuggets')
    .replace(/\bsandwhich\b/g, 'sandwich')
    .replace(/\bsandwhiches\b/g, 'sandwiches')
    .replace(/\b(?:chic|chik|chik?k)\s+fil+\s+a\b/g, 'chick fil a')
    .replace(/\b(?:chicfila|chikfila|chickfilla)\b/g, 'chickfila')
    .replace(/\bchees\b/g, 'cheese')
    .replace(/\bcotaage\b/g, 'cottage')
    .replace(/\bcotage\b/g, 'cottage')
    .replace(/\bcottagee\b/g, 'cottage')
    .replace(/\bm\s*[\/&]?\s*m'?s?\b/g, 'mms')
    .replace(/\bceasers\b/g, 'caesars')
    .replace(/\bcaesers\b/g, 'caesars')
    .replace(/\btacobell\b/g, 'taco bell')
    .replace(/\bmc\s*double\b/g, 'mcdouble')
    .replace(/\bmcdonalds?\b/g, 'mcdonalds')
    .replace(/[^a-z0-9~\n]+/g, ' ')
    .replace(/~/g, '.')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\s+/g, ' ')
    .trim();
}

function titleCase(text: string) {
  return text
    .split(' ')
    .map((word) => (word ? word[0].toUpperCase() + word.slice(1) : word))
    .join(' ');
}

function extractConversationParts(text: string) {
  const lower = text.toLowerCase().replace(/[’']/g, '');
  const extracted: string[] = [];
  let base = lower;

  for (const label of ['additional detail', 'correction']) {
    const regex = new RegExp(`${label}:\\s*([^\\n]+)`, 'g');
    base = base.replace(regex, (_match, detail: string) => {
      extracted.push(detail.trim());
      return ' ';
    });
  }

  return {
    base: cleanupFreeText(base),
    details: extracted.map((detail) => cleanupFreeText(detail)).filter(Boolean),
  };
}

/** Names that start with a number: "five guys cheeseburger" is one burger, not five. */
export const numberInName = /^(?:five guys|3 musketeers|three musketeers|(?:5|five) hour|7 ?up|7 eleven|100 grand)\b/;

function extractQuantity(text: string) {
  if (numberInName.test(text)) return { quantity: 1, remainder: text };
  const measurementMatch = text.match(/^(?:(?:a|an|one)\s+)?(\d+(?:\.\d+)?)\s*(?:g|grams?|oz|ounces?|ml|milliliters?|cups|cup(?!\s+noodles?\b)|tbsp|tablespoons?|tsp|teaspoons?|scoops?)\s+(?!of$)(.+)$/);
  if (measurementMatch) {
    return {
      quantity: Number(measurementMatch[1]),
      remainder: measurementMatch[2].trim(),
      consumedMeasure: true,
    };
  }

  const numericMatch = text.match(/^(\d+(?:\.\d+)?)\s+(?!percent\b)(.+)$/);
  if (numericMatch) {
    return {
      quantity: Number(numericMatch[1]),
      remainder: numericMatch[2].trim(),
    };
  }

  const wordMatch = text.match(/^(half|a|an|one|two|three|four|five|six)\s+(.+)$/);
  if (wordMatch) {
    return {
      quantity: quantityWords[wordMatch[1]] ?? 1,
      remainder: wordMatch[2].trim(),
    };
  }

  return { quantity: 1, remainder: text };
}

function normalizeQuantityUnit(unit: string | undefined) {
  const normalized = unit?.trim().toLowerCase();
  if (!normalized) {
    return null;
  }

  if (normalized === 'g' || normalized === 'gram' || normalized === 'grams') return 'g';
  if (normalized === 'oz' || normalized === 'ounce' || normalized === 'ounces') return 'oz';
  if (normalized === 'slice' || normalized === 'slices') return 'slice';
  if (normalized === 'piece' || normalized === 'pieces') return 'piece';
  if (normalized === 'cake' || normalized === 'cakes') return 'cake';
  if (normalized === 'bar' || normalized === 'bars') return 'bar';
  if (normalized === 'bottle' || normalized === 'bottles') return 'bottle';
  if (normalized === 'egg' || normalized === 'eggs') return 'egg';
  if (normalized === 'cup' || normalized === 'cups') return 'cup';
  if (normalized === 'tbsp' || normalized === 'tablespoon' || normalized === 'tablespoons') return 'tbsp';
  if (normalized === 'tsp' || normalized === 'teaspoon' || normalized === 'teaspoons') return 'tsp';
  if (normalized === 'scoop' || normalized === 'scoops') return 'scoop';
  if (normalized === 'milliliter' || normalized === 'milliliters' || normalized === 'ml') return 'ml';
  if (normalized === 'small' || normalized === 'medium' || normalized === 'large') return normalized;

  return normalized;
}

function extractQuantityUnit(text: string) {
  if (/\b(?:(?:\d+(?:\.\d+)?|a|an|one|two|three|four|five|six)\s+)?(?:small|medium|large)\s+eggs?\b/.test(text)) {
    return 'egg';
  }
  const match = text.match(/\b(?:\d+(?:\.\d+)?|half|a|an|one|two|three|four|five|six)\s*(g|grams?|oz|ounces?|ml|milliliters?|slices?|pieces?|cakes?|bars?|bottles?|eggs?|cups|cup(?!\s+noodles?\b)|tbsp|tablespoons?|tsp|teaspoons?|scoops?|small|medium|large)\b/);
  if (match) return normalizeQuantityUnit(match[1]);
  return normalizeQuantityUnit(text.match(/\b(small|medium|large)\b/)?.[1]);
}

function extractRequestedModifiers(text: string) {
  const normalized = text.toLowerCase().replace(/\s+/g, ' ').trim();
  const modifiers: string[] = [];
  const modifierPattern = /\b(no|without|extra|light)\s+(.+?)(?=\s+\b(?:no|without|extra|light|with|and|plus|but)\b|$)/g;

  for (const match of normalized.matchAll(modifierPattern)) {
    const prefix = match[1] === 'without' ? 'no' : match[1];
    const target = match[2]
      ?.replace(/\b(?:please|added|on it|on the side)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (prefix && target) modifiers.push(`${prefix} ${target}`);
  }

  if (/\bgrilled\b.*\bnot\s+fried\b/.test(normalized)) {
    modifiers.push('grilled not fried');
  }
  if (/\blettuce\s+wrapped\b/.test(normalized)) {
    modifiers.push('lettuce wrapped');
  }
  if (/\bhalf\s+(?:the\s+)?dressing\b/.test(normalized)) {
    modifiers.push('half dressing');
  }
  if (/\bsugar[\s-]+free\b/.test(normalized)) {
    modifiers.push('sugar free');
  }
  if (/\blow[\s-]+fat\b/.test(normalized)) {
    modifiers.push('low fat');
  }

  return [...new Set(modifiers)];
}

function singularize(text: string) {
  return text
    .replace(/\bmcdoubles\b/g, 'mcdouble')
    .replace(/\bcrunchy tacos\b/g, 'crunchy taco')
    .replace(/\btacos\b/g, 'taco')
    .replace(/\brace cakes\b/g, 'rice cake')
    .replace(/\bridge cakes\b/g, 'rice cake')
    .replace(/\brice cakes\b/g, 'rice cake')
    .replace(/\bprotein bars\b/g, 'protein bar')
    .replace(/\bhash browns\b/g, 'hash brown')
    .replace(/\beggs\b/g, 'egg')
    .replace(/\bcrackers\b/g, 'cracker')
    .replace(/\bburgers\b/g, 'burger')
    .replace(/\bshakes\b/g, 'shake');
}

function detectBrandHint(text: string) {
  return brandHints.find((entry) => entry.pattern.test(text))?.brand ?? null;
}

function detectBrandNaturalUnit(text: string) {
  return brandHints.find((entry) => entry.pattern.test(text))?.naturalUnit ?? null;
}

function buildBrandedPackagedSearch(text: string) {
  const hasQuest = /\bquest\b/.test(text);
  const hasProteinChips = /\bprotein\b/.test(text) && /\bchips?\b/.test(text);

  if (hasQuest && (hasProteinChips || /\bchips?\b/.test(text))) {
    const flavor = /\b(?:bbq|barbecue)\b/.test(text)
      ? 'bbq'
      : /\bnacho\b/.test(text)
        ? 'nacho cheese'
        : null;
    const parts = ['quest', flavor, 'protein chips'].filter(Boolean);
    return {
      searchText: parts.join(' '),
      matchedQuery: titleCase(parts.join(' ')).replace(/Bbq/, 'BBQ'),
      unitHint: 'bag' as const,
    };
  }

  const hasRiceCakes = /\brice cake\b/.test(text);
  const hasWhiteCheddar = /\bwhite cheddar\b/.test(text);
  const hasQuaker = /\bquaker(?: oats)?\b/.test(text);
  const quakerSearchName = /\bquaker\s+oats\b/.test(text) ? 'quaker oats' : 'quaker';

  if (hasRiceCakes) {
    const parts = [hasQuaker ? quakerSearchName : null, hasWhiteCheddar ? 'white cheddar' : null, 'rice cake'].filter(Boolean);
    return {
      searchText: parts.join(' '),
      matchedQuery: titleCase(parts.join(' ')).replace(/Quaker Oats/, 'Quaker Oats').replace(/Rice Cake$/, 'Rice cakes'),
      unitHint: 'cake' as const,
    };
  }

  const hasProteinBar = /\bprotein bar\b/.test(text);
  if (hasProteinBar) {
    const brand = detectBrandHint(text);
    const descriptor = text
      .replace(/\b(?:protein\s+bars?|bars?)\b/g, ' ')
      .replace(brand ? new RegExp(`\\b${brand.replace(/[^a-z0-9]+/gi, '\\s+')}\\b`, 'i') : /$^/, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const brandedProteinBar = [brand?.toLowerCase() ?? null, descriptor || null, 'protein bar'].filter(Boolean).join(' ');
    return {
      searchText: brandedProteinBar,
      matchedQuery: titleCase(brandedProteinBar),
      unitHint: 'bar' as const,
    };
  }

  return null;
}

const genericCompoundWords = new Set([
  'some', 'small', 'medium', 'large', 'big', 'little', 'side', 'order', 'bag', 'bowl', 'cup', 'cups', 'plate',
  'serving', 'servings', 'handful', 'piece', 'pieces', 'slice', 'slices', 'scoop', 'scoops', 'bar', 'bars',
  'tbsp', 'tablespoon', 'tablespoons', 'tsp', 'g', 'oz', 'of', 'plain', 'regular', 'normal', 'few', 'couple', 'potato', 'salted', 'unsalted',
]);

function detectCompoundFood(text: string) {
  const brandedPackaged = buildBrandedPackagedSearch(text);
  if (brandedPackaged) {
    return brandedPackaged;
  }

  for (const definition of compoundFoodDefinitions) {
    const match = text.match(definition.pattern);
    if (match) {
      // "peter pan peanut butter" and "stacys pita chips" name a product: search all of it, not "peanut butter".
      const leftover = `${text.slice(0, match.index)} ${text.slice((match.index ?? 0) + match[0].length)}`
        .split(' ')
        .filter((word) => word && !genericCompoundWords.has(word) && !/^\d/.test(word));
      if (leftover.length) {
        const searchText = text.replace(definition.pattern, definition.baseSearch).replace(/\s+/g, ' ').trim();
        return { searchText, matchedQuery: titleCase(searchText), unitHint: definition.unitHint };
      }
      return {
        searchText: definition.baseSearch,
        matchedQuery: definition.matched,
        unitHint: definition.unitHint,
      };
    }
  }

  return null;
}

function canonicalize(text: string) {
  // "mike and ikes", "mike n ike", "mikeandikes": the candy, not Jersey Mike's.
  if (/\bmikes?\s*(?:and|&|n)?\s*ikes?\b/.test(text)) {
    return {
      searchText: 'mike and ike candy',
      matchedQuery: 'Mike and Ike Candy',
      unitHint: 'box',
    };
  }

  if (/\bpeanut butter\b/.test(text) && /\bjelly\b/.test(text)) {
    return {
      searchText: 'peanut butter and jelly sandwich',
      matchedQuery: 'Peanut Butter and Jelly Sandwich',
      unitHint: 'sandwich',
    };
  }

  if (text === 'mcdouble' || text === 'mcdonalds mcdouble') {
    return {
      searchText: 'mcdonalds mcdouble',
      matchedQuery: "McDonald's McDouble",
      unitHint: 'burger',
    };
  }

  if (text === 'taco bell taco' || text === 'taco bell crunchy taco') {
    return {
      searchText: 'taco bell crunchy taco',
      matchedQuery: 'Taco Bell Crunchy Taco',
      unitHint: 'taco',
    };
  }

  if (text === 'chipotle bowl' || text === 'chipotle burrito bowl') {
    return {
      searchText: 'chipotle bowl',
      matchedQuery: 'Chipotle bowl',
      unitHint: 'bowl',
    };
  }

  if (/\bfootlong\b/.test(text)) {
    return {
      searchText: text,
      matchedQuery: titleCase(text),
      unitHint: 'footlong',
    };
  }

  const compoundFood = detectCompoundFood(text);
  if (compoundFood) {
    return compoundFood;
  }

  const brandNaturalUnit = detectBrandNaturalUnit(text);
  if (brandNaturalUnit) {
    return {
      searchText: text,
      matchedQuery: titleCase(text),
      unitHint: brandNaturalUnit,
    };
  }

  return {
    searchText: text,
    matchedQuery: titleCase(text),
    unitHint: null,
  };
}

function buildNormalizedSearchText(base: string, details: string[]) {
  const detailText = details.join(' ');
  const combined = [base, detailText]
    .filter(Boolean)
    .join(' ')
    .replace(/\b(?:no|without|extra|light)\s+(?:cheese|mayo|mayonnaise|bun|rice|sauce|dressing|ketchup|pickles?|onions?|mushrooms?|sugar)\b/g, ' ')
    .replace(/\bhalf\s+(?:the\s+)?dressing\b/g, ' ')
    .replace(/\b(\d+(?:\.\d+)?)\s*(?:g|gram|grams)\s+(?=[a-z])/g, '$1 ')
    .replace(/\b(\d+(?:\.\d+)?)\s*(?:piece|pieces)\s+(?=[a-z])/g, '$1 ')
    .replace(/\b\d+(?:\.\d+)?\s*[-–]\s*\d+(?:\.\d+)?\b/g, ' ')
    .replace(fillerRegex, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return singularize(combined);
}

// Keep "of" until serving detection so "bowl of oatmeal" has an explicit
// portion cue while "glass noodles" keeps its food name.
const leadingMeasurePattern = /^(?:cups?|slices?|pieces?|bowls?|glass(?:es)?|plates?|servings?|scoops?|handfuls?|tbsp|tablespoons?|tsp|teaspoons?)\s+(?:(of)\s+)?(?=(?!of\b)[a-z])/;
const noodleNamePattern = /^(?:cup|glass)\s+noodles?\b/;

function stripLeadingMeasure(remainder: string, hasQuantity: boolean) {
  const match = remainder.match(leadingMeasurePattern);
  if (!match || (!match[1] && (!hasQuantity || noodleNamePattern.test(remainder)))) return remainder;
  return remainder.slice(match[0].length).trim();
}

export function normalizeFoodQuery(text: string): NormalizedFoodQuery {
  const { base, details } = extractConversationParts(text);
  const normalizedText = [base, ...details].filter(Boolean).join(' ').trim();
  const searchText = buildNormalizedSearchText(base, details);
  const { quantity, remainder, consumedMeasure } = extractQuantity(searchText);
  const food = consumedMeasure ? remainder : stripLeadingMeasure(remainder, remainder !== searchText);
  const canonical = canonicalize(food.replace(/\bof\b/g, ' ').replace(/\s+/g, ' ').trim());

  return {
    rawText: text,
    normalizedText,
    searchText: canonical.searchText,
    matchedQuery: canonical.matchedQuery,
    quantity,
    quantityUnit: extractQuantityUnit(normalizedText),
    unitHint: canonical.unitHint,
    brandHint: detectBrandHint(canonical.searchText) ?? detectBrandHint(normalizedText),
    requestedModifiers: extractRequestedModifiers(normalizedText),
  };
}
