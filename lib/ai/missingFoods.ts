import type { MealAssistantResponse } from '@/lib/ai/mealAssistantSchema';

/**
 * A meal that silently drops a food the person listed ("4 oz ground turkey, a Core Power shake,
 * 6 oz shrimp" logged as just the shake) shows a total that looks complete but isn't. This finds
 * listed foods that no logged item covers and says so in the reply, so the person can add them.
 * It never removes or changes an item.
 *
 * Only a part of the message that reads like its own food counts: it has an amount ("6 oz",
 * "a", "two cups") or at least two words, so "mac and cheese" or "sweet and sour" don't split.
 */

const leadIn = /^(?:\s*(?:breakfast|lunch|dinner|snack)\s*:)?(?:\s*(?:for|at)\s+(?:breakfast|lunch|dinner|brunch|a\s+snack|snack)\s*,?\s*)?(?:\s*(?:breakfast|lunch|dinner|snack)\s+(?:was|is)\s*:?)?\s*(?:i\s+)?(?:just\s+)?(?:had|ate|eaten|drank|log(?:ged)?|add(?:ed)?|also|then|plus)?\s*:?/i;
const strongSeparators = /\s*(?:,|;|\+|\s&\s)\s*/;
const wordSeparators = /\s+(?:and then|and|plus|also)\s+/i;
const correctionCue = /^\s*(?:sorry|oops|no wait|wait|actually|no)\b|\bnot\b|\binstead\b/i;
/** Words that restate the food before them ("nutter butters, 2 cookies", "wings, 6 of them"). */
const restatementWords = new Set(['them', 'it', 'those', 'these', 'each', 'cookie', 'cookies', 'bar', 'bars', 'piece', 'pieces']);
const amountCue = /\d|\b(?:a|an|one|two|three|four|five|six|seven|eight|nine|ten|half|some|couple)\b/i;
const stopWords = new Set([
  'a', 'an', 'the', 'of', 'some', 'my', 'with', 'and', 'or', 'i', 'had', 'ate', 'have', 'was', 'for', 'from', 'at', 'in', 'on',
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'half', 'couple', 'few',
  'oz', 'ounce', 'ounces', 'fl', 'cup', 'cups', 'c', 'tbsp', 'tablespoon', 'tablespoons', 'tsp', 'teaspoon', 'teaspoons',
  'g', 'gram', 'grams', 'lb', 'lbs', 'pound', 'ml', 'liter', 'piece', 'pieces', 'pc', 'count', 'ct', 'slice', 'slices',
  'small', 'medium', 'large', 'big', 'bowl', 'plate', 'glass', 'can', 'bottle', 'bag', 'pack', 'serving', 'servings',
  'cooked', 'plain', 'fresh', 'raw', 'lean', 'whole', 'about', 'around', 'like', 'just', 'also', 'then', 'today', 'lunch',
  'dinner', 'breakfast', 'snack',
  // Nutrition notes about a food, not foods: "a banana, 105 calories", "shake, 30g protein".
  'calories', 'calorie', 'cal', 'cals', 'kcal', 'kcals', 'protein', 'carbs', 'carb', 'fat', 'fats', 'fiber', 'sodium', 'macros',
]);

/** Only a turn that logs food can miss one: removals, edits and questions name foods on purpose. */
const loggingIntents = new Set(['new_food_item', 'add_to_current_meal', 'clarification_answer', 'start_new_meal', 'unknown']);
const editOrQuestion = /\b(?:remove|delete|take (?:off|out)|drop|change|swap|replace|update|make (?:it|that|them)|instead of|how (?:many|much)|what|which|should|could|can i|is (?:it|that|there))\b|\?/i;

function words(text: string) {
  return text.toLowerCase().replace(/[’']s\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
}

/** Words logged under another name: "penne" is logged as pasta, a "psl" as a pumpkin spice latte. */
const sameFood: Record<string, string[]> = {
  penne: ['pasta'], spaghetti: ['pasta'], macaroni: ['pasta'], rotini: ['pasta'], linguine: ['pasta'], fettuccine: ['pasta'], noodle: ['pasta', 'noodle'],
  psl: ['pumpkin'], oj: ['orange'], pb: ['peanut'], fry: ['fries', 'potato'], fries: ['fry', 'potato'], soda: ['cola', 'coke', 'pepsi', 'sprite'], coke: ['coca', 'cola'],
};

const stem = (word: string) => (word.length > 4 && word.endsWith('es') ? word.slice(0, -2) : word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word);

/** Parts of the message that name a food no logged item covers, as the person wrote them. */
export function findMissingFoods(message: string, itemTexts: string[]): string[] {
  if (correctionCue.test(message)) return [];
  const body = message.replace(leadIn, '');
  // "and" only separates foods when the next part has its own amount: "quest cookies and cream bar" is one food.
  const parts = body.split(strongSeparators).flatMap((chunk) => {
    const pieces = chunk.split(wordSeparators);
    const merged: string[] = [];
    for (const piece of pieces) {
      if (merged.length && !amountCue.test(piece)) merged[merged.length - 1] += ` and ${piece}`;
      else merged.push(piece);
    }
    return merged;
  }).map((part) => part.replace(/^\s*(?:and|plus|also)\s+/i, '').replace(/\b(?:with\s+)?no\s+[a-z]+/gi, ' ').trim()).filter(Boolean);
  if (parts.length < 2) return [];
  const covered = words(itemTexts.join(' ')).map(stem);
  const coveredCompact = covered.join('');
  return parts.filter((part, index) => {
    const content = words(part).filter((word) => word.length >= 3 && !stopWords.has(word) && !/^\d/.test(word));
    if (!content.length) return false;
    // "nutter butters, 2 cookies" or "wings, 6 of them" restate the food before them, which had no amount;
    // "a banana and two cookies" lists a second food.
    const previous = parts[index - 1];
    if (content.every((word) => restatementWords.has(word)) && (!previous || !amountCue.test(previous))) return false;
    if (!amountCue.test(part) && content.length < 2) return false;
    // Covered when any of its food words is in a logged item ("cooked shrimp" -> "Shrimp, cooked").
    return !content.some((word) => {
      const forms = [stem(word), ...(sameFood[word] ?? sameFood[stem(word)] ?? sameFood[word.replace(/s$/, '')] ?? [])];
      if (forms.some((form) => covered.includes(form))) return true;
      if (word.length >= 5 && coveredCompact.includes(stem(word))) return true;
      // "nugget" inside "mcnuggets", "strawberr" inside "strawberries".
      return covered.some((logged) => logged.length >= 4 && (word.includes(logged) || logged.includes(stem(word)) && stem(word).length >= 4));
    });
  });
}

function listNames(parts: string[]) {
  const names = parts.map((part) => part.replace(/^(?:\s*(?:a|an|some)\s+)/i, '').trim());
  return names.length === 1 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

/** Only the item's own name and the words it was parsed from; original_user_text can be the whole message. */
export function loggedItemText(item: { food_name: string; userTextSpan?: string | null }, message: string) {
  return [item.food_name, item.userTextSpan !== message ? item.userTextSpan : null].filter(Boolean).join(' ');
}

/** The listed foods this logging reply left out, or none when the turn isn't a plain log. */
export function missedFoodParts(response: MealAssistantResponse, message: string): string[] {
  const items = response.meal?.items ?? [];
  if (!items.length || response.next_state.pendingClarification) return [];
  if (!loggingIntents.has(response.intent) || editOrQuestion.test(message)) return [];
  return findMissingFoods(message, items.map((item) => loggedItemText(item, message)));
}

export function noteMissingFoods(response: MealAssistantResponse, message: string): MealAssistantResponse {
  const missing = missedFoodParts(response, message);
  if (!missing.length) return response;
  const note = `I missed ${listNames(missing)}. Send ${missing.length === 1 ? 'it' : 'them'} again and I'll add ${missing.length === 1 ? 'it' : 'them'}.`;
  const reply = [response.assistant_reply, note].filter(Boolean).join(' ');
  return { ...response, assistant_reply: reply, next_state: { ...response.next_state, lastAssistantReply: reply } };
}
