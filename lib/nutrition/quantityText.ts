/**
 * Rewrites quantity notation that would otherwise be misread once punctuation is stripped:
 * - "1/2 cup" -> "0.5 cup", "1 1/2 cups" -> "1.5 cups", "½" -> "0.5"
 * - "93/7 ground beef" -> "93 percent lean ground beef" (lean/fat ratios add up to 100)
 * - "2% milk" -> "2 percent milk"
 * - "1/2 c rice" -> "0.5 cup rice"
 *
 * Without this, "1/2 cup rice" became 1 cup of "2 cup rice", "2% milk" became two milks and
 * "80/20 ground beef" became 80 servings.
 * - "100 calorie pack of almonds" -> "1 pack of almonds" (the calorie number names the pack; it was read as 100 packs)
 */
const unicodeFractions: Record<string, number> = {
  '½': 0.5,
  '⅓': 1 / 3,
  '⅔': 2 / 3,
  '¼': 0.25,
  '¾': 0.75,
  '⅕': 0.2,
  '⅛': 0.125,
  '⅜': 0.375,
  '⅝': 0.625,
  '⅞': 0.875,
};

function formatQuantity(value: number) {
  return String(Math.round(value * 1000) / 1000);
}

const packCountWords: Record<string, string> = { a: '1', an: '1', one: '1', two: '2', three: '3', four: '4' };

export function normalizeQuantityNotation(text: string) {
  return text
    // "100 calorie pack", "two 90-cal snack bags": the calorie number is part of the product's name, not a count.
    .replace(/\b(?:(a|an|one|two|three|four|\d{1,2})\s+)?\d{2,4}\s*-?\s*(?:calories?|cals?|kcals?)\s+(?=(?:snack\s+|mini\s+)?(?:packs?|packets?|bags?|pouch(?:es)?|cups?|bars?|packages?)\b)/gi,
      (_match, count?: string) => `${count ? packCountWords[count.toLowerCase()] ?? count : '1'} `)
    .replace(/\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+and\s+(?:a\s+|one\s+)?(half|quarter)\b/gi,
      (_, whole: string, fraction: string) => {
        const words = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
        const count = Number(whole) || words.indexOf(whole.toLowerCase()) + 1;
        return formatQuantity(count + (fraction.toLowerCase() === 'half' ? 0.5 : 0.25));
      })
    // Mixed unicode fractions: "1½" or "1 ½"
    .replace(/(\d+)\s*([½⅓⅔¼¾⅕⅛⅜⅝⅞])/g, (_match, whole: string, fraction: string) =>
      ` ${formatQuantity(Number(whole) + unicodeFractions[fraction])} `)
    .replace(/[½⅓⅔¼¾⅕⅛⅜⅝⅞]/g, (fraction) => ` ${formatQuantity(unicodeFractions[fraction])} `)
    // Lean/fat ratios such as 80/20, 93/7, 90/10.
    .replace(/\b(\d{2})\s*\/\s*(\d{1,2})\b(?=\s*(?:lean\s+)?(?:ground|beef|turkey|chicken|pork|burger|patt|mince|lean|meat|%|$))/gi, (match, lean: string, fat: string) =>
      Number(lean) + Number(fat) === 100 ? `${lean} percent lean` : match)
    // Mixed numbers: "1 1/2"
    .replace(/\b(\d+)\s+(\d)\s*\/\s*(\d{1,2})\b/g, (match, whole: string, numerator: string, denominator: string) => {
      const top = Number(numerator);
      const bottom = Number(denominator);
      if (!bottom || top >= bottom) return match;
      return formatQuantity(Number(whole) + top / bottom);
    })
    // Simple fractions: "1/2", "3/4"
    .replace(/(^|[^\d/])(\d{1,2})\s*\/\s*(\d{1,2})(?![\d/])/g, (match, prefix: string, numerator: string, denominator: string) => {
      const top = Number(numerator);
      const bottom = Number(denominator);
      if (!bottom || bottom > 16 || top > bottom * 4) return match;
      return `${prefix}${formatQuantity(top / bottom)}`;
    })
    .replace(/(\d+(?:\.\d+)?)\s*%/g, '$1 percent')
    // "1/2 c rice", "2c milk": a c right after a number is a cup.
    .replace(/(\d)\s*c\b(?![-'’])/gi, '$1 cup');
}

export function parseCount(value: string) {
  const normalized = value.trim().toLowerCase();
  const fractionMap: Record<string, number> = {
    half: 0.5,
    'a half': 0.5,
    quarter: 0.25,
    'a quarter': 0.25,
    'three quarters': 0.75,
    'three quarter': 0.75,
  };
  const wordMap: Record<string, number> = {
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

  if (fractionMap[normalized] !== undefined) {
    return fractionMap[normalized];
  }

  if (wordMap[normalized] !== undefined) {
    return wordMap[normalized];
  }

  const numeric = Number(normalized);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : 1;
}

export function normalizeLeadingDecimalText(value: string) {
  return value.replace(/(^|\s)\.(\d+)/g, (_match, prefix: string, digits: string) => `${prefix}0.${digits}`);
}

export function normalizeQuantityUnit(unit: string | null | undefined) {
  if (!unit) {
    return null;
  }

  const normalized = unit.toLowerCase().trim();
  if (/^(?:\d+(?:\.\d+)?\s+)?(?:g|gram|grams)$/.test(normalized)) {
    return 'g';
  }

  if (/^(?:\d+(?:\.\d+)?\s+)?(?:oz|ounce|ounces|onz|onzs)$/.test(normalized)) {
    return 'oz';
  }

  if (normalized === 'g' || normalized === 'gram' || normalized === 'grams') {
    return 'g';
  }

  if (normalized === 'oz' || normalized === 'ounce' || normalized === 'ounces') {
    return 'oz';
  }

  if (normalized === 'cup' || normalized === 'cups') {
    return 'cup';
  }

  if (normalized === 'tbsp' || normalized === 'tablespoon' || normalized === 'tablespoons') {
    return 'tbsp';
  }

  if (normalized === 'tsp' || normalized === 'teaspoon' || normalized === 'teaspoons') {
    return 'tsp';
  }

  if (normalized === 'slice' || normalized === 'slices') {
    return 'slice';
  }

  if (normalized === 'piece' || normalized === 'pieces') {
    return 'piece';
  }

  if (normalized === 'serving' || normalized === 'servings') {
    return 'serving';
  }

  if (normalized === 'cake' || normalized === 'cakes') {
    return 'cake';
  }

  if (normalized === 'egg' || normalized === 'eggs') {
    return 'egg';
  }

  if (normalized === 'bottle' || normalized === 'bottles') {
    return 'bottle';
  }

  if (normalized === 'can' || normalized === 'cans') {
    return 'can';
  }

  if (normalized === 'scoop' || normalized === 'scoops') {
    return 'scoop';
  }

  if (normalized === 'bowl' || normalized === 'bowls') {
    return 'bowl';
  }

  if (normalized === 'bar' || normalized === 'bars') {
    return 'bar';
  }

  if (normalized === 'muffin' || normalized === 'muffins') {
    return 'muffin';
  }

  if (normalized === 'burger' || normalized === 'burgers') {
    return 'burger';
  }

  if (normalized === 'pack' || normalized === 'packs' || normalized === 'packet' || normalized === 'packets') {
    return 'pack';
  }

  return normalized;
}
/** Narrow wrappers around an explicit quantity, shared by parsing and the trust check. */
export function stripCountedLogFraming(message: string): string {
  if (message.includes('?')) return message;
  const amount = String.raw`(?=\d|(?:one|two|three|four|five|six|seven|eight|nine|ten|half|a couple)\b)`;
  const prefix = new RegExp(
    String.raw`^(?:my order was |(?:breakfast|lunch|dinner|snack) order:\s*|(?:my )?(?:snack|lunch|dinner|breakfast) portion was |(?:i )?measured(?: out)? |(?:(?:i|we) )?(?:finished|ate) all |put down )${amount}`,
    'i',
  );
  const putDown = new RegExp(String.raw`^put ${amount}(.+?) down(?= for (?:breakfast|lunch|dinner|snack)\b|[.!]?$)`, 'i');
  return message.replace(prefix, '').replace(putDown, '$1')
    .replace(/^(?:(?:add|also had) )?a dozen (?!(?:and|or)\b)/i, match => match.replace(/a dozen/i, '12'));
}
