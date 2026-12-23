import type { ParsedFoodItem } from '@/lib/ai/types';
import { detectChipotleBowlEstimate, isSeparateChipotleSide, normalizeFoodText } from '@/lib/nutrition/knownFoodFallback';

/**
 * "Burrito from Chipotle, chicken, white rice, black beans, cheese" is one burrito. The parser sometimes sizes
 * the finished burrito and then every filling again, which nearly doubles the meal. This keeps one row for it:
 * Chipotle's own menu servings when the order is a Chipotle bowl or burrito, or else one estimate.
 */
const wrapped = /\b(burritos?|wraps?|quesadillas?|chimichangas?)\b/;
const filling = /^(?:chicken|steak|beef|pork|carnitas?|barbacoa|sofritas?|tofu|turkey|ham|sausages?|bacon|eggs?|rice|beans?|cheese|cheddar|salsa|guac(?:amole)?|avocado|sour|cream|lettuce|fajitas?|vegg(?:ies?)|vegetables?|corn|queso|pico|gallo|tomato(?:es)?|onions?|peppers?|potato(?:es)?|spinach)$/;
const describes = /^(?:a|an|and|with|of|de|the|chipotle|white|brown|black|pinto|refried|grilled|ground|shredded|cooked|fresh|red|green|bell|hot|mild|medium|double|extra|based|tomato|mexican|cilantro|lime|scrambled|fried|jack|monterey|sauteed|roasted)$/;
/** An unwrapped tortilla has about 300 calories. An estimate under this is the wrap alone, so its fillings do belong beside it. */
const SHELL = { calories: 300, protein: 8, carbs: 50, fat: 8 };

const words = (text: string) => normalizeFoodText(text).split(' ').filter(Boolean);
const isFilling = (item: ParsedFoodItem) => {
  const said = words(item.food_name);
  return said.some((word) => filling.test(word)) && said.every((word) => filling.test(word) || describes.test(word));
};
const partial = /\b(?:half|quarter|third|split|shared|most of|part of|leftover)\b|\d\s*\/\s*\d/i;

export function foldDishFillings(items: ParsedFoodItem[], message: string): ParsedFoodItem[] {
  return foldChipotleOrder(items, message) ?? foldWrap(items, message);
}

function foldChipotleOrder(items: ParsedFoodItem[], message: string) {
  const dishes = items.filter((item) => /\bchipotle\b/i.test(item.food_name) && /\b(?:bowl|burrito)\b/i.test(item.food_name));
  const dish = dishes[0];
  if (dishes.length !== 1 || !dish || dish.quantity !== 1 || dish.source_type !== 'AI_ESTIMATE' || partial.test(message)) return null;
  const inside = items.filter((item) => item !== dish && isFilling(item) && !isSeparateChipotleSide(item, message));
  // The rows spell out what the person shortened ("blk beans"), so the order is read from both.
  const order = detectChipotleBowlEstimate(`${[dish, ...inside].map((item) => item.food_name).join(' ')} ${message}`);
  if (!order || !/ with .+,/.test(order.food_name)) return null;
  const [name, listed] = order.food_name.split(' with ');
  return items.flatMap((item) => (item === dish
    ? [{ ...order, original_user_text: message, userTextSpan: `${dish.userTextSpan ?? name} ${listed}` }]
    : inside.includes(item) ? [] : [item]));
}

function foldWrap(items: ParsedFoodItem[], message: string) {
  const text = normalizeFoodText(message.replace(/\bw\/\s*/gi, 'with ').replace(/[,;+&]/g, ' and '));
  const found = text.match(wrapped);
  if (!found) return items;
  // "Burrito and rice" orders rice on the side. Only "burrito with rice" or "burrito tofu beans rice" lists what's inside.
  const rest = text.slice(found.index! + found[0].length).trim().split(/\b(?:plus|side|sides|on the side)\b/)[0]!;
  if (/^(?:and|n)\b/.test(rest)) return items;
  const listed = new Set(words(rest));
  const dishes = items.filter((item) => wrapped.test(item.food_name.toLowerCase()));
  const dish = dishes[0];
  if (dishes.length !== 1 || !dish || dish.quantity !== 1 || dish.source_type !== 'AI_ESTIMATE' || dish.calories <= SHELL.calories) return items;
  const inside = items.filter((item) => item !== dish && isFilling(item)
    && words(item.food_name).some((word) => filling.test(word) && (listed.has(word) || listed.has(word.replace(/s$/, '')) || listed.has(`${word}s`))));
  if (!inside.length) return items;
  const sum = (key: 'calories' | 'protein' | 'carbs' | 'fat') => Math.round(SHELL[key] + inside.reduce((total, item) => total + item[key], 0));
  const built = sum('calories') > dish.calories ? { calories: sum('calories'), protein: sum('protein'), carbs: sum('carbs'), fat: sum('fat') } : {};
  const names = inside.map((item) => item.food_name.toLowerCase()).join(', ');
  return items.flatMap((item) => (item === dish
    ? [{ ...dish, ...built, notes: [dish.notes, `Includes the ${names}.`].filter(Boolean).join(' '), userTextSpan: `${dish.userTextSpan ?? found[0]} ${rest}` }]
    : inside.includes(item) ? [] : [item]));
}
