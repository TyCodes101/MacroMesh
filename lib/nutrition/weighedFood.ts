import { normalizeLeadingDecimalText, normalizeQuantityNotation, stripCountedLogFraming } from './quantityText';

export type Weight = { quantity: number; unit: 'g' | 'oz'; grams: number };
export type WeighedFood = Weight & { name: string; span: string };

const mass = /(?<![\w./-])(\d+(?:\.\d+)?)\s*(kilograms?|kg|grams?|g|ounces?|oz|pounds?|lbs?)\b/gi;

function weight(value: string, raw: string): Weight {
  const n = Number(value);
  const unit = /^(?:oz|ounce|lb|pound)/i.test(raw) ? 'oz' : 'g';
  const quantity = n * (/^k/i.test(raw) ? 1000 : /^(?:lb|pound)/i.test(raw) ? 16 : 1);
  return { quantity, unit, grams: unit === 'oz' ? quantity * 28.349523125 : quantity };
}

export function readWeight(text: string) {
  const normalized = normalizeQuantityNotation(normalizeLeadingDecimalText(text.trim())).trim();
  const match = [...normalized.matchAll(mass)][0];
  return match && match[0] === normalized ? weight(match[1], match[2]) : null;
}

// Remove framing at the edges only. Anything unrecognized must still match
// the record, including preparation, size, negations and product variants.
export function mealDescription(text: string) {
  return stripCountedLogFraming(text.toLowerCase().trim()).replace(/[.!]+$/, '')
    .replace(/^(?:(?:(?:for|at) (?:(?:my|a) )?(?:breakfast|brunch|lunch|dinner|snack)|on my break|today|after work|this morning|this afternoon)[, ]+)?(?:(?:can|could) you |please )?(?:(?:i |we )?(?:just )?(?:had|ate|finished|got|ordered|grabbed|picked up|weighed(?: out)?|logged|packed)|(?:my )?(?:breakfast|lunch|dinner|snack|portion) (?:was|is)|log|add|record|track)[: ,]+/, '')
    .replace(/^(?:i did |just )?(?:an? )?order of /, '')
    .replace(/^just (?:a|an) /, 'one ')
    .replace(/^(?:around|about|roughly|approximately) (?=\d)/, '')
    .replace(/(?: (?:please|pls|today|tonight|this (?:morning|afternoon|evening)|after (?:work|practice|school)|(?:right )?before (?:work|practice|class|school)|to go|this time|on my drive home|watching tv|at home|just now|(?:for|with|in) (?:my |a )?(?:lunch|dinner|breakfast|snack)))+$/, '')
    .trim();
}

// Bind a single prefix or suffix. Never salvage a partial identity by
// stripping words between the amount and the name.
export function weighedFood(span: string): WeighedFood | null {
  const text = normalizeQuantityNotation(normalizeLeadingDecimalText(mealDescription(span))).trim();
  if (/^\d+(?:\.\d+)?\s*[-–]\s*\d/.test(text)) return null;
  const matches = [...text.matchAll(mass)];
  if (matches.length !== 1) return null;
  const m = matches[0];
  const before = text.slice(0, m.index).trim();
  const after = text.slice(m.index + m[0].length).trim();
  let name: string;
  if (!before) name = after.replace(/^of\s+/, '');
  else if (/^(?:\)|total|in total|altogether)?$/.test(after)) {
    name = before.replace(/[, :(-]+$/, '')
      .replace(/\s+(?:weighed|weighing|was|weighs|at|about|around)$/, '');
  } else return null;
  if (!name || /\b(?:each|per|protein|carbs?|fat|sugar|fiber)$/i.test(name)) return null;
  return { name, span, ...weight(m[1], m[2]) };
}

// Find a unique complete partition. A separator inside a product name
// ("salt and vinegar") is never enough on its own to split a meal.
export function resolveWeighedMeal<T>(text: string, resolve: (part: WeighedFood) => T | null): T[] | null {
  if (text.includes('?') || text.length > 600 || !/\d|[¼½¾]/.test(text)) return null;
  const parts = text.split(/(\s*(?:,\s*(?:and |plus )?|\+|;|\n)\s*|\s+(?:and|plus|with|alongside|&)\s+)/i);
  if (parts.length > 23) return null;
  const memo = new Map<number, T[][]>();
  function parse(start: number): T[][] {
    if (start >= parts.length) return [[]];
    const cached = memo.get(start);
    if (cached) return cached;
    const solutions: T[][] = [];
    for (let end = start; end < parts.length && solutions.length < 2; end += 2) {
      const span = parts.slice(start, end + 1).join('');
      const part = weighedFood(span);
      if (!part || part.grams <= 0 || part.grams > 2000) continue;
      const item = resolve(part);
      if (item) for (const tail of parse(end + 2)) solutions.push([item, ...tail]);
    }
    memo.set(start, solutions);
    return solutions;
  }
  const solutions = parse(0);
  return solutions.length === 1 ? solutions[0] : null;
}
