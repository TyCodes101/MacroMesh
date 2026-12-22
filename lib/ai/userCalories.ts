import type { ParsedFoodItem } from '@/lib/ai/types';
import { cleanMealFrame } from './mealFraming';

export function titleCaseFoodLabel(value: string) {
  return value.split(/\s+/).filter(Boolean)
    .map(part => part.length <= 3 && part === part.toUpperCase() ? part : part[0].toUpperCase() + part.slice(1))
    .join(' ');
}

function calorieOnlyItem(name: string, calories: number): ParsedFoodItem | null {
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
  return match ? calorieOnlyItem(name, Number(match[1])) : null;
}

/** Use the number on a calorie-labeled single pack. Unknown macros stay unsourced. */
export function statedCaloriePack(message: string): ParsedFoodItem | null {
  if (/[?;+]/.test(message)) return null;
  const text = cleanMealFrame(message, true).replace(/^(?:(?:i|we) (?:had|ate) |(?:just )?(?:had|ate) |log )/i, '')
    .replace(/\s+for (?:breakfast|lunch|dinner|a snack)[.!]?$/i, '').replace(/[.!]$/, '');
  const match = text.match(/^(?:a|one|1)\s+(\d{2,4})[ -](?:calorie|kcal)\s+(?:pack|packet|bag) of ([\p{L}'’-]+(?: [\p{L}'’-]+){0,5})$/iu);
  if (!match || /\b(?:and|or|with|without|except|plus|then|instead)\b/i.test(match[2])) return null;
  return calorieOnlyItem(match[2], Number(match[1]));
}
