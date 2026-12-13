import guide from '@/data/dominos-us.json';
import type { ParsedFoodItem } from '@/lib/ai/types';
import type { MealAssistantItem } from '@/lib/ai/mealAssistantSchema';

/**
 * "3 slices of Domino's pizza with pepperoni, green peppers and sausage" is one pizza with three toppings.
 * The parser sometimes reads the topping list as three pizzas and gives each one the full slice count
 * (3 pepperoni + 3 green pepper + 3 sausage slices = 9 slices). When the message names one pizza and the
 * parser returned several pizzas that differ only by topping, they are merged back into one pizza item.
 *
 * The merged estimate is the lightest pizza plus what each heavier topping adds over it, so a topping is
 * counted once and the crust and cheese are not counted three times.
 */

const pizzaWord = /\bpizzas?\b/g;
// Separate pizzas the person meant on purpose: "3 slices each", "a pepperoni pizza and a sausage pizza".
const separatePizzas = /\beach\b|\bper\s+pizza\b|\b(?:two|three|four|2|3|4)\s+(?:different\s+)?(?:kinds?|types?)\b/;
const fillerWords = new Set(['pizza', 'pizzas', 'slice', 'slices', 'of', 'with', 'and', 'a', 'the', 'topping', 'toppings', 'large', 'medium', 'small', 'personal']);

function words(text: string) {
  return text.toLowerCase().replace(/[’']/g, '').match(/[a-z]+/g) ?? [];
}

function singular(word: string) {
  return word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word;
}

function brandKey(item: MealAssistantItem) {
  return words(item.brand ?? '').map(singular).join(' ');
}

function isPizza(item: MealAssistantItem) {
  return item.action === 'add' && /\bpizzas?\b/i.test(item.name);
}

// The words that tell one parsed pizza from another: "Domino's Sausage Pizza" -> ["sausage"].
function toppingWords(item: MealAssistantItem) {
  const brand = new Set(words(item.brand ?? '').map(singular));
  return words(item.name)
    .map(singular)
    .filter((word) => !fillerWords.has(word) && !brand.has(word) && word !== 'domino');
}

function toppingLabel(item: MealAssistantItem) {
  const brand = new Set(words(item.brand ?? '').map(singular));
  return item.name
    .split(/\s+/)
    .filter((word) => {
      const key = singular(word.toLowerCase().replace(/[’']/g, '').replace(/[^a-z]/g, ''));
      return key && !fillerWords.has(key) && !brand.has(key) && key !== 'domino';
    })
    .join(' ')
    .toLowerCase();
}

function joinList(parts: string[]) {
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

function sameAmount(a: MealAssistantItem, b: MealAssistantItem) {
  return a.quantity === b.quantity && (a.unit ?? '').toLowerCase().replace(/s$/, '') === (b.unit ?? '').toLowerCase().replace(/s$/, '');
}

type Estimate = NonNullable<MealAssistantItem['estimate']>;

function mergeEstimates(estimates: Estimate[]): Estimate {
  const combine = (values: number[]) => {
    const base = Math.min(...values);
    return Math.round((base + values.reduce((sum, value) => sum + (value - base), 0)) * 10) / 10;
  };
  const grams = estimates.every((estimate) => estimate.grams != null)
    ? combine(estimates.map((estimate) => estimate.grams as number))
    : null;
  return {
    grams,
    calories: Math.round(combine(estimates.map((estimate) => estimate.calories))),
    protein: combine(estimates.map((estimate) => estimate.protein)),
    carbs: combine(estimates.map((estimate) => estimate.carbs)),
    fat: combine(estimates.map((estimate) => estimate.fat)),
  };
}

export function mergeSplitPizzaToppings(message: string, items: MealAssistantItem[]): MealAssistantItem[] {
  const text = message.toLowerCase();
  if ((text.match(pizzaWord) ?? []).length !== 1 || separatePizzas.test(text)) return items;

  const pizzas = items.filter(isPizza);
  if (pizzas.length < 2) return items;
  const [first] = pizzas;
  if (!pizzas.every((pizza) => brandKey(pizza) === brandKey(first) && sameAmount(pizza, first))) return items;

  // Every parsed pizza must be told apart by a topping the person actually named.
  const messageWords = new Set(words(text).map(singular));
  const toppings = pizzas.map(toppingWords);
  if (toppings.some((list) => !list.length || !list.every((word) => messageWords.has(word)))) return items;
  if (new Set(toppings.map((list) => list.join(' '))).size !== pizzas.length) return items;

  const labels = pizzas.map(toppingLabel);
  const estimates = pizzas.map((pizza) => pizza.estimate).filter((estimate): estimate is Estimate => Boolean(estimate));
  const merged: MealAssistantItem = {
    ...first,
    name: `pizza with ${joinList(labels)}`,
    modifiers: [...new Set(pizzas.flatMap((pizza) => pizza.modifiers ?? []))],
    databaseName: null,
    estimate: estimates.length === pizzas.length ? mergeEstimates(estimates) : null,
  };

  const firstIndex = items.indexOf(first);
  return items.flatMap((item, index) => {
    if (index === firstIndex) return [merged];
    return pizzas.includes(item) ? [] : [item];
  });
}

// The guide gives single-topping portions only. Multiple toppings are estimated.
export function dominosSlice(text: string, count: (word: string) => number): ParsedFoodItem | null {
  const normalized = text.toLowerCase().replace(/['\u2019]/g, '').replace(/-/g, ' ').trim().replace(/[.!]$/, '');
  const match = normalized.match(/^(?:i (?:ate|had) |log )?(\d+|one|two|three|four|five|six|seven|eight|a) slices? of dominos (?:(small|medium|large|extra large) )?(?:(hand tossed|handmade pan|crunchy thin)(?: crust)? )?(?:(cheese|pepperoni) )?pizza(?: with (.+))?$/);
  if (!match || separatePizzas.test(normalized)) return null;
  const [, raw, size, crust, style, toppings] = match;
  const quantity = count(raw);
  const key = [size ?? 'medium', crust ?? 'hand tossed'].join(' ');
  const row = guide.rows[key as keyof typeof guide.rows];
  // A quarter or third of a pie is a nutrition serving, not a reliable slice count.
  if (!row || row.fraction !== '1/8' || quantity <= 0 || quantity > 16) return null;
  const aliases: Record<string, string> = {
    sausage: 'italian sausage', chicken: 'premium chicken', jalapenos: 'jalapeno peppers',
    tomatoes: 'diced tomatoes', 'green pepper': 'green peppers', onion: 'onions',
  };
  const names = [...(style === 'pepperoni' ? [style] : []), ...(toppings?.split(/,\s*(?:and )?|\s+and\s+/) ?? [])]
    .map(name => aliases[name] ?? name);
  if (names.some(name => !Object.hasOwn(row.toppings, name)) || new Set(names).size !== names.length) return null;
  const totals = [...(names.length ? row.toppedBase : row.cheese)];
  for (const name of names) {
    const values = row.toppings[name as keyof typeof row.toppings];
    values.forEach((value, i) => { totals[i] += value; });
  }
  const [, calories, protein, carbs, fat, fiber, sugar, sodium] = totals.map(n => Math.round(n * quantity * 100) / 100);
  const estimated = !size || !crust || names.length > 1 || (!style && !toppings);
  return {
    food_name: "Domino's " + key + ' pizza with ' + (names.join(', ') || 'cheese'),
    quantity, unit: 'slice', calories, protein, carbs, fat, fiber, sugar, sodium,
    source_type: 'OFFICIAL_RESTAURANT', source_name: "Domino's US Guide March 2025 p. " + row.page,
    confidence_label: estimated ? 'Estimated' : 'Matched',
    match_type: estimated ? 'fuzzy_restaurant' : 'exact_restaurant',
    is_trusted: !estimated, original_user_text: text,
    notes: (estimated ? 'Estimated using ' : 'Based on ') + key + ', regular sauce and cheese, one eighth per slice.'
      + (names.length > 1 ? ' Used single-topping portions for each topping.' : ''),
  };
}
