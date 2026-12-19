import type { ParsedFoodItem } from '@/lib/ai/types';
import { modifierMiss, restaurantItemMiss } from '@/lib/nutrition/trust/restaurantIdentity';

/**
 * The common-food fallback finds foods by a word in the message. A word is not the food: "chicken"
 * in "chicken pot pie", "milk" in "almond milk", "rice" in "rice krispies treat" and "butter" in
 * "nutter butter cookies" name other foods. A fallback row is kept only when the words around its
 * food word don't turn it into something else; otherwise the app estimates the named food or asks.
 * Chain rows must name the item the person said (the same rule the exit check applies).
 */

/** A word after the food word that makes it a different food ("chicken pot pie", "potato salad"). */
const identityTails = new Set([
  'pie', 'pies', 'salad', 'noodle', 'noodles', 'soup', 'treat', 'treats', 'cups', 'wing', 'wings', 'curry', 'alfredo',
  'ramen', 'bar', 'bars', 'sandwich', 'sandwiches', 'cookie', 'cookies', 'cake', 'cakes', 'krispies', 'krispie', 'milk', 'chips', 'crackers',
  'nugget', 'nuggets', 'tender', 'tenders', 'strips', 'sticks', 'roll', 'rolls', 'muffin', 'muffins', 'pudding', 'shake', 'smoothie',
  'jerky', 'burrito', 'taco', 'tacos', 'wrap', 'pizza', 'casserole', 'parmesan', 'parm', 'marsala', 'masala', 'teriyaki', 'tikka',
  'enchilada', 'enchiladas', 'quesadilla', 'nachos', 'dip', 'spread', 'sauce', 'gravy', 'pot', 'stew', 'chili', 'patty', 'patties',
  'cereal', 'crisp', 'crisps', 'puffs', 'pops', 'waffle', 'waffles', 'pancake', 'pancakes', 'bread', 'bagel', 'cheesecake',
  'chocolate', 'mcnugget', 'mcnuggets',
]);
/** Foods whose fat level is said as a milk ("whole milk greek yogurt"). */
const dairyFoods = new Set(['ricotta', 'mozzarella', 'yogurt', 'yoghurt', 'cottage', 'kefir', 'skyr', 'cheese', 'feta', 'paneer']);

/** A word before the food word that makes it a different food ("almond milk", "sweet potato", "fried rice"). */
const identityHeads = new Set([
  'almond', 'oat', 'oats', 'soy', 'coconut', 'cashew', 'rice', 'chocolate', 'cocoa', 'sweet', 'nutter', 'peanut', 'apple', 'fried',
  'brown', 'wild', 'cauliflower', 'egg', 'skim', 'nonfat', 'whole', 'lowfat', 'buttermilk', 'condensed', 'evaporated', 'buffalo',
  'orange', 'general', 'tso', 'tsos', 'sesame', 'kung', 'pao', 'popcorn', 'rotisserie', 'instant', 'mashed', 'hash', 'noodle', 'noodles', 'ramen',
]);

const words = (text: string) => text.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
// "blueberries" and "blueberry", "patties" and "patty", "potatoes" and "potato" are one word.
const singular = (word: string) => (word.length > 4 && word.endsWith('ies') ? `${word.slice(0, -3)}y`
  : word.endsWith('oes') ? word.slice(0, -2) : word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word);

/** True when the message's words around this row's food word name a different food. */
export function fallbackNamesOtherFood(item: Pick<ParsedFoodItem, 'food_name' | 'source_type'>, message: string): boolean {
  const name = words(item.food_name);
  const head = name.at(-1);
  if (!head) return false;
  // Only words inside one listed food count: "burger, fries" is two foods, "chicken pot pie" is one.
  const said = message.split(/[,;+&]|\band\b|\bwith\b/i).map(words).flatMap((part) => [...part, '|']);
  const own = new Set(name.map(singular));
  // "Oatmeal" found by "oat", "Potatoes" by "potato": the word in the message that the row came from.
  const at = said.findIndex((word) => singular(word) === singular(head) || (head.startsWith(word) && word.length >= 3 && !own.has(word)));
  if (at < 0) return false;
  const next = said[at + 1];
  const previous = said[at - 1];
  if (next && identityTails.has(next) && !own.has(singular(next))) return true;
  // "whole milk ricotta", "skim milk mozzarella": the milk is the cheese's or yogurt's fat level.
  if (singular(head) === 'milk' && said.slice(at + 1, at + 4).some((word) => dairyFoods.has(singular(word)))) return true;
  // "chicken cup noodles": a container word between the food and what it really is.
  if ((next === 'cup' || next === 'pot') && said[at + 2] && identityTails.has(said[at + 2]!)) return true;
  // A named product ("Premier Protein Shake") keeps its flavor words; only a plain food can be renamed by one.
  return name.length <= 2 && Boolean(previous && identityHeads.has(previous) && !own.has(singular(previous)) && !own.has(previous));
}

export function keepNamedFallbackFoods(items: ParsedFoodItem[], message: string): ParsedFoodItem[] {
  return items.filter((item) => {
    if (item.source_type === 'OFFICIAL_RESTAURANT') {
      return !restaurantItemMiss(item.food_name, message, item.catalog_food_id) && !modifierMiss(item.food_name, message, item.catalog_food_id);
    }
    return !fallbackNamesOtherFood(item, message);
  });
}
