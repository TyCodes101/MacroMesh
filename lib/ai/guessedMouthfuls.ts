import type { MealAssistantResponse } from '@/lib/ai/mealAssistantSchema';
import { plainNumbers } from '@/lib/ai/spokenAmounts';
import type { ParsedFoodItem } from '@/lib/ai/types';

const mouthful = /(?:\S+\s+){0,3}?(?:sips?|bites?|bitefuls?|mouthfuls?|forkfuls?)\s+(?:of|from)\s+(?:\S+\s+){1,3}/gi;

/**
 * "Two bites of steak" is read as 30 g and "a sip of beer" as 1 fl oz. Nobody weighed those, so the
 * row they became can't say Matched, however good the food record is. It never raises a label.
 */
export function mouthfulsAreGuesses(response: MealAssistantResponse, typed: string): MealAssistantResponse {
  const amounts = new Set([...`${typed} `.matchAll(mouthful)].flatMap(([said]) =>
    said === plainNumbers(said) ? [] : [...plainNumbers(said).matchAll(/([\d.]+) (g|fl oz)\b/g)].map(([, count, unit]) => `${Number(count)} ${unit}`)));
  if (!amounts.size) return response;
  const guessed = (item: ParsedFoodItem): ParsedFoodItem =>
    (item.confidence_label === 'Matched' || item.confidence_label === 'Verified') && amounts.has(`${item.quantity} ${item.unit?.replace(/^grams?$/i, 'g').replace(/^fluid ounces?$/i, 'fl oz')}`)
      ? { ...item, confidence_label: 'Estimated', is_trusted: false } : item;
  const items = response.meal.items.map(guessed);
  if (items.every((item, i) => item === response.meal.items[i])) return response;
  const reply = response.assistant_reply.replace(/\bGeneric reference\./, 'Estimated.');
  return { ...response, assistant_reply: reply, meal: { ...response.meal, items },
    next_state: { ...response.next_state, currentMealItems: response.next_state.currentMealItems.map(guessed), lastAssistantReply: reply } };
}
