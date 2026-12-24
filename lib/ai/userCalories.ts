import type { ParsedFoodItem } from '@/lib/ai/types';
import { cleanMealFrame } from './mealFraming';

export function titleCaseFoodLabel(value: string) {
  return value.split(/\s+/).filter(Boolean)
    .map(part => part.length <= 3 && part === part.toUpperCase() ? part : part[0].toUpperCase() + part.slice(1))
    .join(' ');
}

export function calorieOnlyItem(name: string, calories: number): ParsedFoodItem | null {
  if (!Number.isFinite(calories) || calories < 1 || calories > 3000) return null;
  return {
    food_name:titleCaseFoodLabel(name), quantity:1, unit:'serving', calories,
    protein:0, carbs:0, fat:0, fiber:0, sugar:0, sodium:0,
    notes:"Calories you gave for the whole entry. I don't know its protein, carbs or fat, so those show as 0. Edit them if you have the label.",
    is_trusted:false, source_type:'AI_ESTIMATE', source_name:'Your calories',
    confidence_label:'Estimated', match_type:'ai_estimate', matched_query:name,
    original_user_text:`${name} (${calories} kcal)`, provider_used:null,
    used_ai_fallback:false, catalog_food_id:null, confidence:0.6,
  };
}

export function statedCaloriesAnswer(question: string, message: string): ParsedFoodItem | null {
  const name = (question.match(/^I don't have nutrition for (.+?)(?: yet|, only the .+? calories)\. What is it most like/)
    ?? question.match(/^I can log (.+?), but I need a little more detail/))?.[1];
  if (!name || /\b(?:k?cals?|calories|kcal)\b|^\d+$/i.test(name)) return null;
  const text = message.toLowerCase().replace(/[^a-z0-9.~\s]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\.+$/, '');
  const match = text.match(/^(?:(?:it s|it was|its|about|around|roughly|maybe|like|~|the label says|label says|says)\s*)*(\d{1,4})\s*(?:k?cals?|calories|kcal)?(?:\s+(?:total|in total|for all of it|for the whole thing))?$/);
  // A bare "3" after "2 cookies" is a count. Only a stated unit makes a number that small calories.
  if (match && Number(match[1]) < 20 && !/k?cal/.test(text)) return null;
  return match ? calorieOnlyItem(name, Number(match[1])) : null;
}

const packCounts: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4 };

/** Use the number on calorie-labeled packs, times how many there were. Unknown macros stay unsourced. */
export function statedCaloriePack(message: string): ParsedFoodItem | null {
  if (/[?;+]/.test(message)) return null;
  const text = cleanMealFrame(message, true).replace(/^(?:(?:i|we) (?:had|ate) |(?:just )?(?:had|ate) |log )/i, '')
    .replace(/\s+for (?:breakfast|lunch|dinner|a snack)[.!]?$/i, '').replace(/[.!]$/, '');
  const match = text.match(/^(?:(an?|one|two|three|four|[1-9])\s+)?(\d{2,4})[ -](?:calorie|kcal)\s+(?:pack|packet|bag)s? of ([\p{L}'’-]+(?: [\p{L}'’-]+){0,5})$/iu);
  if (!match || /\b(?:and|or|with|without|except|plus|then|instead)\b/i.test(match[3]!)) return null;
  const count = match[1] ? packCounts[match[1].toLowerCase()] ?? Number(match[1]) : 1;
  const item = calorieOnlyItem(match[3]!, Number(match[2]) * count);
  return item && count > 1 ? { ...item, quantity: count, unit: 'pack' } : item;
}

export type FoodWithNumbers = { food: string; calories: number; macros: Partial<Record<'protein' | 'carbs' | 'fat', number>> };

/** "Protein bar, 210 calories, 20g protein": one food and the numbers the person read off it. */
export function foodWithItsNumbers(message: string): FoodWithNumbers | null {
  if (/[?;+\n]|\b(?:per|each|left|goal|budget|under|over|less than|more than|zero|low|add|make|change|remove)\b/i.test(message)) return null;
  const amount = /(?:\b(?:about|around|roughly|like|only|says?|label says|had|has|is|was|that was|which was|at)\s+)*(\d{2,4})[\s-]*(?:k?cals?|calories|calorie)\b(?!\s+(?:\w+\s+)?(?:packs?|packets?|bags?|pouch|pouches|cups?|packages?)\b)/gi;
  const calories = [...message.matchAll(amount)];
  if (calories.length !== 1) return null;
  const macros: FoodWithNumbers['macros'] = {};
  const rest = message.replace(amount, ' , ')
    .replace(/(?:\band\s+|\bwith\s+)?\b(\d{1,3}(?:\.\d)?)\s*g(?:rams?)?\s+(?:of\s+)?(protein|carbs?|fat)\b/gi, (_match, grams: string, name: string) => {
      macros[name.toLowerCase().replace(/^carb$/, 'carbs') as 'protein'] = Number(grams);
      return ' , ';
    })
    .replace(/^(?:\s|i\b|we\b|just\b|had\b|ate\b|a label\b|my\b)+/i, '')
    .replace(/[()]/g, ' ').replace(/(?:\s*,\s*|\s+(?:and|with|for|that|which|label|it)\s*(?=,|$))+/gi, ', ').replace(/^[\s,.]+|[\s,.!]+$/g, '').replace(/^(a|an|\d+)\s*,\s*/i, '$1 ').replace(/\s+/g, ' ').trim();
  // Two foods and one number: nothing says which food it belongs to.
  if (!/[a-z]{3}/i.test(rest) || /,|&|\b(?:and|with|then|today|total)\b/i.test(rest)) return null;
  return { food: rest, calories: Number(calories[0]![1]), macros };
}
