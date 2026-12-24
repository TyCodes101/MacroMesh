import { MENU_SCAN_LIMITS, modelDishSchema, modelMenuSchema, type ModelDish } from './types';

export class MenuParseError extends Error {
  constructor(readonly code: 'NOT_A_MENU' | 'NO_DISHES' | 'BAD_OUTPUT', message: string) {
    super(message);
  }
}

export type ParsedMenu = {
  restaurant: string | null;
  dishes: Array<ModelDish & { name: string; description: string | null; section: string | null }>;
  /** The menu probably has more dishes than these: the answer hit its length limit or the dish limit. */
  more: boolean;
};

function cleanText(value: string | null | undefined, max: number) {
  if (!value) return null;
  // Strip control characters and collapse whitespace; menu photos are untrusted text.
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;
  return Array.from(cleaned).slice(0, max).join('');
}

/** Some menus print the whole recipe as the name. Cut it between words, not inside one. */
function shortName(value: string) {
  const name = cleanText(value, 400);
  if (!name || Array.from(name).length <= MENU_SCAN_LIMITS.maxDishNameChars) return name;
  const cut = Array.from(name).slice(0, MENU_SCAN_LIMITS.maxDishNameChars).join('');
  const end = Math.max(cut.lastIndexOf(','), cut.lastIndexOf(' '));
  return (end > 20 ? cut.slice(0, end) : cut).replace(/(?:[\s,&–—-]|\s(?:and|with|in|of|or))+$/i, '');
}

function finite(value: number) {
  return Number.isFinite(value) && value >= 0;
}

function plausibleEstimate(estimate: NonNullable<ModelDish['estimate']>, dishText: string) {
  const { kcal, proteinG, carbsG, fatG } = estimate;
  if (![kcal, proteinG, carbsG, fatG].every(finite)) return false;
  if (kcal < 5 || kcal > MENU_SCAN_LIMITS.maxDishKcal) return false;
  // Macro energy should be in the same ballpark as the stated calories (alcohol and rounding aside).
  const macroKcal = proteinG * 4 + carbsG * 4 + fatG * 9;
  return macroKcal <= kcal * 1.6 + 40 && (macroKcal >= kcal * 0.45 - 40 || (kcal <= 900 && alcoholicDrink.test(dishText)) || (kcal <= 400 && proteinG <= 3 && fatG <= 1 && drinkPortion.test(estimate.portion ?? '')));
}

/** Wine, beer and cocktails get most of their calories from alcohol, which no macro shows. */
const alcoholicDrink = /\b(?:wines?|beers?|ales?|lagers?|ipas?|stouts?|pilsners?|ciders?|seltzers?|cocktails?|margaritas?|martinis?|mojitos?|sangrias?|mimosas?|daiquiris?|spritz|negroni|manhattan|old fashioned|mules?|merlot|cabernet|pinot|chardonnay|sauvignon|riesling|malbec|syrah|zinfandel|ros[eé]|prosecco|champagne|sake|soju|whiske?y|bourbon|scotch|vodka|tequila|mezcal|rum|gin|brandy|cognac|liqueurs?|spirits)\b/i;
/** "Muscat Blanc" or "ScissorTail" says nothing about wine, but a portion of one glass does. */
const drinkPortion = /\b(?:glass|flute|pint|shot|draft|bottle|can)\b/i;

const nonDishPattern = /^(?:appetizers?|entrees?|mains?|sides?|desserts?|drinks?|beverages?|menu|specials?|add[- ]ons?|kids|sauces?)$/i;

/**
 * "Fried" under Plaice and under Skate are two dishes, and so are pancakes with syrup and pancakes with bacon.
 * Anything less clear is the same dish read twice.
 */
function sameDish(a: ParsedMenu['dishes'][number], b: ParsedMenu['dishes'][number]) {
  if (a.section && b.section && a.section.toLowerCase() !== b.section.toLowerCase()) return false;
  return !(a.description && b.description && a.description !== b.description && a.estimate && b.estimate && a.estimate.kcal !== b.estimate.kcal);
}

/** The complete dishes in an answer that stopped part way through (a long menu) or came wrapped in other text. */
function completeDishes(raw: string) {
  const start = raw.search(/"dishes"\s*:\s*\[/);
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let end = -1;
  for (let index = raw.indexOf('[', start) + 1; index < raw.length; index += 1) {
    const char = raw[index];
    if (inString) {
      if (char === '\\') index += 1;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) end = index;
    }
  }
  return end < 0 ? null : `${raw.slice(raw.indexOf('{'), end + 1)}]}`;
}

function readJson(raw: string): { json: unknown; cut: boolean } {
  try {
    return { json: JSON.parse(raw), cut: false };
  } catch {
    // Try what was complete before giving up.
  }
  try {
    const complete = completeDishes(raw);
    // Text after the closing brace is only wrapping. No closing brace means the answer ran out.
    if (complete) return { json: JSON.parse(complete), cut: !/\]\s*\}[^{}]*$/.test(raw) };
  } catch {
    // Nothing usable.
  }
  throw new MenuParseError('BAD_OUTPUT', 'Could not read that menu. Try another photo.');
}

/**
 * Turns raw model JSON into a bounded, de-duplicated dish list. Anything malformed is dropped
 * rather than repaired, so a bad read can't turn into a confident-looking number.
 */
export function parseMenuModelOutput(raw: string | null | undefined): ParsedMenu {
  const { json, cut } = readJson(raw ?? '');
  const parsed = modelMenuSchema.safeParse(json);
  if (!parsed.success) throw new MenuParseError('BAD_OUTPUT', 'Could not read that menu. Try another photo.');
  if (!parsed.data.isMenu) {
    throw new MenuParseError('NOT_A_MENU', "That photo doesn't look like a menu. Try a clear, straight-on shot of the dishes.");
  }

  const seen = new Map<string, ParsedMenu['dishes']>();
  const dishes: ParsedMenu['dishes'] = [];
  for (const candidate of parsed.data.dishes) {
    if (dishes.length >= MENU_SCAN_LIMITS.maxDishes) break;
    const dish = modelDishSchema.safeParse(candidate);
    if (!dish.success) continue;
    const name = shortName(dish.data.name);
    if (!name || name.length < 2 || nonDishPattern.test(name)) continue;
    const key = name.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
    const section = cleanText(dish.data.section, 40);
    const description = cleanText(dish.data.description, MENU_SCAN_LIMITS.maxDescriptionChars);
    const estimate = dish.data.estimate && plausibleEstimate(dish.data.estimate, `${name} ${dish.data.section ?? ''} ${dish.data.description ?? ''}`) ? dish.data.estimate : null;
    const entry = {
      ...dish.data,
      name,
      description,
      section,
      estimate,
    };
    const sameName = seen.get(key) ?? [];
    if (!key || sameName.some((other) => sameDish(other, entry))) continue;
    seen.set(key, [...sameName, entry]);
    dishes.push(entry);
  }

  if (!dishes.length) {
    throw new MenuParseError('NO_DISHES', "I couldn't make out any dishes. Try moving closer so the dish names are sharp.");
  }

  return { restaurant: cleanText(parsed.data.restaurant, 60), dishes, more: cut || parsed.data.dishes.length >= MENU_SCAN_LIMITS.maxDishes };
}
