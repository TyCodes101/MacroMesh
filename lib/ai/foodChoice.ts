import { snackChoices } from '@/lib/nutrition/snackIdentity';
import { usdaChoices } from '@/lib/nutrition/usdaTable';
import { cleanMealFrame } from './mealFraming';
import { amountOnly, saysSize, saysUsualAmount } from './spokenPackages';
import type { MealAssistantResponse, MealAssistantState } from '@/lib/ai/mealAssistantSchema';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { brandScopedMatchKey, isPlausibleLearnedFood, learnedFoodMatchKey, shouldRememberUnderLoggedName, type LearnedFood } from '@/lib/nutrition/learnedFoods';
import { detectBrands, normalizeBrandText } from '@/lib/nutrition/trust/brandLexicon';

/**
 * "Ask, don't guess": when the record the app found may not be the food the person named, the reply
 * asks which one it was (with up to three one-tap choices) instead of presenting a guess as their food.
 * Their answer is remembered for them, so the next time they say the same words it logs right away.
 *
 * The question lives in the reply text itself, so it survives any client that echoes state back with
 * only the fields it knows. Safeguards on what gets remembered (same spirit as learned-food guards):
 * only for this person, only a database record (never an AI estimate or a still-uncertain record),
 * only plausible numbers, and only when the answer is the same kind of food they named ("quarter
 * pounder" -> McDonald's Quarter Pounder, not -> a salad).
 */

const uncertainIdentity = /may not be the food you named|may be a different (?:version|preparation|brand)|doesn't look like the item you named|check the brand and product|reported wrong|was reported|did not confirm/i;
const questionLead = "I'm not sure that's the right ";
const questionPattern = /I'm not sure that's the right (.+?)\. /;

export function isUncertainIdentity(item: Pick<ParsedFoodItem, 'confidence_label' | 'notes'>) {
  return item.confidence_label === 'Needs Review' && uncertainIdentity.test(item.notes ?? '');
}

const amountWords = /^(?:\s*(?:\d+(?:\.\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|half|some|couple of|few)\s+)+(?:(?:oz|ounces?|cups?|pieces?|pc|count|ct|slices?|orders?|servings?|bottles?|cans?|bags?|packs?|of)\s+)*/i;
const leadIn = /^\s*(?:(?:for|at)\s+(?:breakfast|lunch|dinner|a snack|snack)\s*,?\s*)?(?:i\s+)?(?:just\s+)?(?:had|ate|got|add(?:ed)?|log(?:ged)?)?\s*/i;

/** The person's own words for the uncertain food, without amounts: "2 mcdonalds hash browns" -> "mcdonalds hash browns". */
const words = (text: string | null | undefined) => new Set(normalizeBrandText(text ?? '').trim().split(' ').filter((word) => word.length > 2));

/**
 * The part of the person's message that names this food. `userTextSpan` can be rebuilt from the record
 * ("1 burger McDonald's Cheeseburger"), so it only picks which part of the message to quote.
 */
function messagePartFor(item: ParsedFoodItem, message: string) {
  const parts = message.split(/\s*(?:,|;|\+|&|\band\b|\bplus\b|\bwith\b)\s*/i).map((part) => part.trim()).filter(Boolean);
  if (parts.length <= 1) return message;
  const hints = new Set([...words(item.original_user_text), ...words(item.matched_query), ...words(item.userTextSpan), ...words(item.food_name)]);
  const scored = parts.map((part) => ({ part, score: [...words(part)].filter((word) => hints.has(word)).length }));
  const best = scored.reduce((top, next) => (next.score > top.score ? next : top));
  return best.score > 0 && scored.filter((entry) => entry.score === best.score).length === 1 ? best.part : null;
}

const sentenceWords = /\b(?:i|im|i'm|ive|i've|we|my|me|it|so|just|ate|had|got|made|make|was|were|from|for|at|and|then|also|like|because|bc|again|instead|actually|today|n)\b/i;

export function askedPhrase(item: ParsedFoodItem, message: string, itemCount: number) {
  // "10 pieces" and "a normal size" answer a question about this food; they don't name it.
  if (amountOnly(message) || saysSize(message) || saysUsualAmount(message)) return item.food_name;
  const clean = cleanMealFrame(message, true);
  const source = itemCount === 1 ? clean : messagePartFor(item, clean) ?? item.matched_query ?? item.food_name;
  const phrase = source.replace(leadIn, '').replace(amountWords, '').replace(/[.!?]+$/, '').trim();
  // "Which im so hungry just ate a bag of lays was it?" quotes a sentence, not a food.
  return !phrase || phrase.length > 60 || sentenceWords.test(phrase) ? item.food_name : phrase;
}

const servingWords = new Set(['glass', 'cup', 'cups', 'mug', 'bottle', 'can', 'black', 'plain', 'regular', 'hot', 'cold', 'small', 'medium', 'large', 'fresh', 'brewed']);

/** True when the record's name has every food word of what they said ("glass of 2% milk" -> "Milk, reduced fat (2%)"). */
function namesEveryWord(said: string, recordName: string) {
  const record = new Set([...words(recordName)].map((word) => word.replace(/s$/, '')));
  const food = [...words(said)].filter((word) => !servingWords.has(word) && !/^\d/.test(word) && !['fl', 'oz'].includes(word));
  return food.length > 0 && food.every((word) => record.has(word.replace(/s$/, '')));
}

function listOptions(options: string[]) {
  if (options.length === 1) return `Was it ${options[0]}, or something else?`;
  return `Was it ${options.slice(0, -1).join(', ')}, ${options.at(-1)}, or something else?`;
}

export type FoodChoice = { askedFor: string; options: string[] };

/** Turn 1: ask about the first uncertain food (one question at a time), never one this message isn't about. */
export function askAboutUncertainFood(response: MealAssistantResponse, message: string, settled: (item: ParsedFoodItem) => boolean = () => false): MealAssistantResponse & { food_choice?: FoodChoice } {
  const items = response.meal?.items ?? [];
  // A save already happened (or is happening): keep its acknowledgment, there's no draft left to fix.
  if (!items.length || response.next_state.pendingClarification || response.next_state.saved || response.should_save_meal) return response;
  // A quantity edit or a removal is not a new identity claim. Preserve the existing
  // review flag without asking which food "change the rice to 140g" is.
  if (response.intent === 'quantity_change' || response.intent === 'remove_item') return response;
  const target = items.find((item) => isUncertainIdentity(item) && !settled(item));
  if (!target) return response;
  const askedFor = askedPhrase(target, message, items.length);
  const current = target.food_name.toLowerCase();
  const reviewed = usdaChoices(askedFor);
  const options = reviewed.length ? reviewed.map(choice => choice.label).slice(0, 3)
    : snackChoices(askedFor) ?? (target.alternates ?? []).filter((name) => name.toLowerCase() !== current).slice(0, 3);
  // "Which 8.4 oz red bull was it?" over "Red Bull Energy Drink" has no answer to give: with no other
  // choice and a record that carries every food word they used, the row keeps its review flag and the
  // reply stays the normal review.
  if (!options.length && namesEveryWord(askedFor, target.food_name)) return response;
  const question = `${questionLead}${askedFor}. ${options.length ? listOptions(options) : `Which ${askedFor} was it?`} I'll remember your answer for next time.`;
  return {
    ...response,
    assistant_reply: question,
    next_state: { ...response.next_state, lastAssistantReply: question },
    food_choice: { askedFor, options },
  };
}

/** The phrase from the question this person is answering, if the last reply asked one. */
export function pendingChoicePhrase(state: Pick<MealAssistantState, 'lastAssistantReply'>) {
  return state.lastAssistantReply?.match(questionPattern)?.[1] ?? null;
}

const trustedLabels = new Set(['Verified', 'Matched']);

/** The remembered key keeps the brand, in its canonical spelling, so each chain's answer is its own. */
export function choiceKey(phrase: string) {
  const brand = detectBrands(phrase)[0];
  return brand ? brandScopedMatchKey(phrase, brand.canonical) : learnedFoodMatchKey(phrase);
}

/** The head-word check compares food words only, without any brand. */
function foodWordsKey(phrase: string) {
  let text = normalizeBrandText(phrase);
  for (const brand of detectBrands(phrase)) {
    for (const alias of [brand.canonical, ...brand.aliases]) text = text.split(` ${normalizeBrandText(alias).trim()} `).join(' ');
  }
  return learnedFoodMatchKey(text);
}

/**
 * Turn 2: the food they settled on, as a remembered food under the words they first used, or null when
 * it shouldn't be remembered (still uncertain, an estimate, implausible, or a different kind of food).
 */
export function chosenFoodToRemember(phrase: string, previous: ParsedFoodItem[], next: ParsedFoodItem[]): LearnedFood | null {
  const before = previous.findIndex(isUncertainIdentity);
  if (before < 0) return null;
  // Only an answer that replaced the questioned food, in place, with everything else unchanged. A
  // removal or an added item shifts positions, and the neighbour must never be remembered as the answer.
  if (next.length !== previous.length) return null;
  const candidate = next[before];
  const name = (item: ParsedFoodItem | undefined) => item?.food_name.trim().toLowerCase() ?? '';
  if (!candidate || name(candidate) === name(previous[before])) return null;
  if (next.some((item, index) => index !== before && name(item) !== name(previous[index]))) return null;
  // A USDA row is a database record even when its count uses USDA's item size (labelled Estimated).
  const usdaRecord = candidate.source_type === 'GENERIC_REFERENCE' && candidate.providerCandidateId?.startsWith('usda:') && candidate.confidence_label === 'Estimated';
  if ((!trustedLabels.has(candidate.confidence_label ?? '') && !usdaRecord) || candidate.source_type === 'AI_ESTIMATE') return null;
  if (candidate.used_ai_fallback || isUncertainIdentity(candidate)) return null;
  const key = choiceKey(phrase);
  // A reviewed answer label for these words ("hot dog" -> "Hot dog on a bun") is the same food by review.
  const reviewedAnswer = usdaChoices(phrase).some(choice => choice.label.toLowerCase() === name(candidate));
  if (!key || (!reviewedAnswer && !shouldRememberUnderLoggedName(foodWordsKey(phrase), foodWordsKey(candidate.food_name)))) return null;
  const food: LearnedFood = {
    matchKey: key,
    foodName: candidate.food_name.trim(),
    quantity: candidate.quantity,
    unit: candidate.unit?.trim() || 'serving',
    calories: candidate.calories,
    protein: candidate.protein,
    carbs: candidate.carbs,
    fat: candidate.fat,
    fiber: candidate.fiber ?? 0,
    sugar: candidate.sugar ?? 0,
    sodium: candidate.sodium ?? 0,
  };
  return isPlausibleLearnedFood(food) ? food : null;
}

export function previousItems(state: Pick<MealAssistantState, 'currentMealItems' | 'pendingMeal'>) {
  return state.pendingMeal?.items?.length ? state.pendingMeal.items : state.currentMealItems ?? [];
}
