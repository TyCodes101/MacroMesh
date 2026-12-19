import type { MealAssistantResponse, MealAssistantState } from '@/lib/ai/mealAssistantSchema';

/**
 * "no i meant an english muffin" or "it was a turkey burger" corrects the meal under review. When
 * nothing on the card changed, a reply that reads "Updated" or just shows the card again tells the
 * person the fix landed when it didn't. Then the reply says so and asks which food it was about.
 * It never changes an item.
 */
const correctionCue = /^\s*(?:(?:no|nope|nah|oops|sorry|wait|well|oh|ok|okay)[\s,.!]+)*(?:actually|i meant|it was|that was|they were|it'?s|its|make (?:it|that)|should be|change (?:it|that) to)\b/i;
const notACorrection = /\b(?:remove|delete|take (?:off|out)|add|also|and i had|plus|save|log it|looks good|that'?s (?:it|all|right|correct))\b|\?$/i;

const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const sameItems = (a: MealAssistantState['currentMealItems'], b: MealAssistantState['currentMealItems']) =>
  a.length === b.length && a.every((item, i) => plain(item.food_name) === plain(b[i]!.food_name)
    && item.quantity === b[i]!.quantity && Math.round(item.calories) === Math.round(b[i]!.calories));

export function flagIgnoredCorrection(response: MealAssistantResponse, message: string, before: MealAssistantState): MealAssistantResponse {
  const prior = before.saved ? [] : before.currentMealItems;
  if (!prior.length || !correctionCue.test(message) || notACorrection.test(message)) return response;
  if (response.should_ask_clarification || response.next_state.pendingClarification) return response;
  const after = response.next_state.currentMealItems;
  if (!sameItems(prior, after)) return response;
  const said = message.replace(correctionCue, '').replace(/^[\s,.!]*(?:(?:the|a|an)\s+)?/i, '').replace(/[.!]+$/, '').trim();
  const shown = prior.map((item) => item.food_name).join(', ');
  const reply = `I couldn't switch that${said ? ` to ${said}` : ''}, so nothing changed and the card still shows ${shown}. Tap the food on the card to change it.`;
  return { ...response, assistant_reply: reply, next_state: { ...response.next_state, lastAssistantReply: reply } };
}
