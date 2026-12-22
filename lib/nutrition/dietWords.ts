import { splitFoods } from '@/lib/nutrition/trust/foodVocabulary';

/**
 * A diet word changes the recipe: vegan cheese is not cheddar and gluten free bread is not white
 * bread. Each rule says which records contain what the diet leaves out, and which words show that
 * a record already is that version.
 */
const RULES: Array<{ said: RegExp; contains: RegExp; already: RegExp }> = [
  {
    said: /\b(?:vegan|plant based)\b/,
    contains: /\b(?:meat|beef|chicken|pork|turkey|bacon|ham|sausage|fish|tuna|shrimp|hamburger|cheeseburger|burger|hot dog|pepperoni|lasagna|cheese|cheddar|mozzarella|milk|yogurt|ice cream|butter|cream|egg|omelet|pizza|mayonnaise|whey)\b/,
    already: /\b(?:vegan|plant based|meatless|vegetarian|veggie|soy|tofu|almond|oat|coconut|cashew|nondairy|non dairy|peanut butter|black bean|imitation)\b/,
  },
  {
    said: /\b(?:vegetarian|veggie|meatless)\b/,
    contains: /\b(?:meat|beef|chicken|pork|turkey|bacon|ham|sausage|fish|tuna|shrimp|hamburger|cheeseburger|hot dog|pepperoni)\b/,
    already: /\b(?:vegan|plant based|meatless|vegetarian|veggie|vegetables?|soy|tofu|no meat|without meat|imitation)\b/,
  },
  {
    said: /\bgluten free\b/,
    contains: /\b(?:bread|toast|bagel|bun|roll|pasta|spaghetti|macaroni|noodles?|pizza|cookies?|brownies?|cake|cupcake|muffin|pancakes?|waffles?|crackers?|pretzels?|flour tortilla|wrap|cereal|croissant|donut|doughnut|pie|beer|sandwich)\b/,
    already: /\b(?:gluten free|rice noodles?|corn)\b/,
  },
  {
    said: /\b(?:dairy free|non dairy|nondairy)\b/,
    contains: /\b(?:cheese|cheddar|mozzarella|milk|yogurt|ice cream|butter|cream|creamer|pizza|pudding)\b/,
    already: /\b(?:dairy free|non dairy|nondairy|soy|almond|oat|coconut|cashew|rice milk|vegan|sorbet|peanut butter)\b/,
  },
  {
    said: /\bsugar free\b/,
    contains: /\b(?:candy|candies|syrup|gelatin|jello|pudding|cookies?|chocolate|gum|soda|cola|jam|jelly|ice cream|energy drink|creamer|cake|brownies?)\b/,
    already: /\b(?:sugar free|sugarfree|no sugar|zero|diet|dietetic|unsweetened|low calorie|artificially sweetened)\b/,
  },
  {
    said: /\b(?:keto|low carb)\b/,
    contains: /\b(?:bread|toast|bagel|bun|pasta|pizza|cookies?|brownies?|cake|muffin|pancakes?|waffles?|crackers?|tortillas?|wrap|cereal|ice cream|granola|bar)\b/,
    already: /\b(?:keto|low carb|lower carb|reduced carb|carb balance)\b/,
  },
  { said: /\bcauliflower crust\b/, contains: /\bpizza\b/, already: /\bcauliflower\b/ },
];

const plain = (text: string) => ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;

/** True when a diet word in what was said about this food rules the record out. */
export function dietConflict(said: string, recordName: string) {
  const record = plain(recordName);
  const names = record.trim().split(' ').filter(word => word.length > 2);
  const parts = splitFoods(said, /\s*(?:[,;&+]|\band\b|\bwith\b|\bplus\b)\s*/i).map(plain);
  // "A vegan burger and milk" says nothing about the milk.
  const about = parts.length === 1 ? parts : parts.filter(part => names.some(name => part.includes(` ${name.replace(/s$/, '')}`)));
  return RULES.some(rule => rule.contains.test(record) && !rule.already.test(record) && about.some(part => rule.said.test(part)));
}
