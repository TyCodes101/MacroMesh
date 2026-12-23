import data from "./food-icons.json";

export type FoodIconShape =
  | ["path", string, string]
  | ["line", string, string, number]
  | ["ellipse", number, number, number, number, string]
  | ["rect", number, number, number, number, number, string];

type FoodIcon = {
  tile: string;
  /** The lowest point of the drawing on its 40-unit grid. */
  base: number;
  words: string[];
  shapes: FoodIconShape[];
};

/** The iPhone app bundles the same file, so both apps draw and match icons the same way. */
export const foodIcons = data.icons as unknown as Record<string, FoodIcon>;

const separators = new Set(data.separators);
const longestPhrase = 4;

const tokenize = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’.®™]/g, "")
    .match(/[a-z0-9]+|[&,]/g) ?? [];

const phrases = new Map<string, string>();
for (const [icon, { words }] of Object.entries(foodIcons)) {
  for (const word of words) phrases.set(tokenize(word).join(" "), icon);
}

/**
 * Picks a picture for the main food in a name. English puts the main food last ("banana bread", "milk chocolate"),
 * so the last match before "with", "and" or a comma wins. A name we don't recognize gets a plain plate.
 */
export function foodIconFor(name: string): string {
  const tokens = tokenize(name);
  let match = data.fallback;
  for (let index = 0; index < tokens.length; ) {
    let length = Math.min(longestPhrase, tokens.length - index);
    while (length > 0 && !phrases.has(tokens.slice(index, index + length).join(" "))) length -= 1;
    if (length > 0) {
      match = phrases.get(tokens.slice(index, index + length).join(" "))!;
      index += length;
    } else {
      if (separators.has(tokens[index]) && index > 0) break;
      index += 1;
    }
  }
  return match;
}

/**
 * One picture for each kind of food eaten, oldest first, for a shelf with room for `limit`.
 * `foods` lists the newest first. Foods without a picture are left out unless nothing else was eaten.
 */
export function shelfIcons(foods: string[], limit = 12): string[] {
  const icons = [...new Set(foods.map(foodIconFor))];
  const drawn = icons.filter((icon) => icon !== data.fallback);
  return (drawn.length ? drawn : icons).slice(0, limit).reverse();
}
