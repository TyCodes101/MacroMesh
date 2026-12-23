import type { MealAssistantState } from '@/lib/ai/mealAssistantSchema';

/**
 * Follow-ups to a meal under review, said the way people text them, rewritten to the commands the
 * assistant already understands. Only changes the wording, never the food:
 * - "oh i forgot 93g blueberries", "i also had 52g cucumber" -> "add 93g blueberries"
 * - "scratch the red bell pepper", "take off the fries" -> "remove red bell pepper"
 * - "actually swap that for 33g dried figs" (one food logged) -> "swap <that food> for 33g dried figs"
 * Count-only edits ("one more same thing", "just two") are read by parseCountOnlyCorrection.
 */
const lead = String.raw`^(?:(?:oh|oops|wait|ah|and|btw|also|ok|okay|actually|sorry|nvm)[\s,]+)*`;
const tail = /\s+(?:pls|please|lol|too|as well|actually|btw|sorry)$/;

function tidy(text: string) {
  let out = text.trim().replace(/[.!]+$/, '');
  while (tail.test(out)) out = out.replace(tail, '');
  return out.trim();
}

export function canonicalFollowUp(message: string, state: Pick<MealAssistantState, 'currentMealItems' | 'saved' | 'pendingClarification'>): string {
  if (!state.currentMealItems.length || state.saved || state.pendingClarification) return message;
  const text = message.toLowerCase().replace(/\s+/g, ' ').trim();
  const added = text.match(new RegExp(`${lead}(?:i\\s+)?(?:(?:also|forgot(?:\\s+to\\s+(?:add|log|mention))?)\\s+(?:had|ate|drank|got)?|forgot(?:\\s+to\\s+(?:add|log|mention))?)\\s*(?:the\\s+|about\\s+(?:the\\s+)?)?(.+)$`));
  if (added && /\d|\b(?:a|an|one|two|three|some|half)\b/.test(added[1]!) && !/^(?:one more|another|a second)\b/.test(added[1]!)) return `add ${tidy(added[1]!.replace(/^add\s+/, ''))}`;
  const removed = text.match(new RegExp(`${lead}(?:scratch|take off|take out|get rid of|nix|ditch|toss|cross off|cut)\\s+(?:the\\s+)?(.+)$`));
  // "Cut the rice in half" is a smaller portion, not no rice.
  if (removed && !/\b(?:in|by) (?:half|a third|thirds|a quarter|quarters)\b|\bdown\b/.test(removed[1]!)) return `remove ${tidy(removed[1]!)}`;
  const swapped = text.match(new RegExp(`${lead}(?:swap|switch|change|replace)\\s+(?:that|it|this)(?:\\s+out)?\\s+(?:for|with)\\s+(.+)$`));
  if (swapped && state.currentMealItems.length === 1) {
    const name = state.currentMealItems[0]!.food_name.toLowerCase();
    return `swap ${name} for ${tidy(swapped[1]!)}`;
  }
  // "And make it 2 toast" changes the toast on the card. The "and" doesn't add a food.
  return message.replace(/^\s*(?:and|oh|also|then|ok|okay)\s+(?:and\s+)?(?=(?:make|change)\s+(?:it|that|the)\b)/i, '');
}
