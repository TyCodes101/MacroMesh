import { sourcedDishRow } from '@/lib/ai/sourcedDish';
import { mealDescription, readWeight } from '@/lib/nutrition/weighedFood';
import type { MealAssistantResponse } from '@/lib/ai/mealAssistantSchema';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { buildPendingReviewReply, syncPendingMealWithCurrentItems } from '@/lib/ai/mealPendingState';
import { sumNutrition } from '@/lib/nutrition';
import { restaurantMissReason } from '@/lib/nutrition/trust/restaurantIdentity';
import { isCommonFoodWord, oneFood } from '@/lib/nutrition/trust/foodVocabulary';
import { respelledNote } from '@/lib/nutrition/spokenMeal';
import { everydayFoodWords } from '@/lib/nutrition/unknownFood';
import { foodWords, readAmount, singular, usdaRowById } from '@/lib/nutrition/usdaTable';
import { plainAmounts } from '@/lib/ai/messageAmounts';
import { usdaTableItemFor } from '@/lib/nutrition/providers/usdaTable';
import { edits } from '@/lib/nutrition/foodSpelling';
import { detectBrands } from '@/lib/nutrition/trust/brandLexicon';
import { namedLabelRow } from '@/lib/nutrition/namedLabel';
import { isRestaurantPortionAside } from '@/lib/nutrition/menuPortion';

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
  'cooked', 'plain', 'fresh', 'raw', 'lean', 'whole', 'about', 'around', 'like', 'maybe', 'probably', 'roughly', 'just', 'also', 'then', 'today', 'lunch',
  'dinner', 'breakfast', 'snack',
  // Nutrition notes about a food, not foods: "a banana, 105 calories", "shake, 30g protein".
  'calories', 'calorie', 'cal', 'cals', 'kcal', 'kcals', 'protein', 'carbs', 'carb', 'fat', 'fats', 'fiber', 'sodium', 'macros',
]);

/** Words that describe a size, crust or portion, never a food: "medium hand tossed", "restaurant portion". */
const descriptorWords = new Set([
  'hand', 'tossed', 'crust', 'thin', 'thick', 'deep', 'dish', 'pan', 'stuffed', 'brooklyn', 'style', 'original', 'classic',
  'restaurant', 'portion', 'portions', 'size', 'sized', 'regular', 'extra', 'kids', 'kid', 'family', 'personal', 'jumbo', 'mini',
  'homemade', 'takeout', 'leftover', 'leftovers', 'normal', 'standard', 'usual', 'full', 'side', 'entree',
]);

/**
 * A dish the person built from listed parts ("burrito bowl with chicken, rice, beans" or "smoothie with
 * a banana and strawberries"). When the dish is logged, the parts after "with" are in it; when the parts
 * are logged, the dish word is just their name.
 */
const builtDish = /\b(bowls?|salads?|smoothies?|shakes?|omelets?|omelettes?|wraps?|poke|scrambles?|parfaits?|sandwich(?:es)?|subs?|hoagies?|pizzas?|quesadillas?|burgers?)\s+with\s+(.+)$/i;

/** Only a turn that logs food can miss one: removals, edits and questions name foods on purpose. */
const loggingIntents = new Set(['new_food_item', 'add_to_current_meal', 'clarification_answer', 'start_new_meal', 'unknown']);
const editOrQuestion = /\b(?:remove|delete|take (?:off|out)|drop|change|swap|replace|update|make (?:it|that|them)|instead of|how (?:many|much)|what|which|should|could|can i|is (?:it|that|there))\b|\?/i;

function words(text: string) {
  return text.toLowerCase().replace(/[’']s\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
}

/** Words logged under another name: "penne" is logged as pasta, a "psl" as a pumpkin spice latte. */
const sameFood: Record<string, string[]> = {
  penne: ['pasta'], spaghetti: ['pasta'], macaroni: ['pasta'], rotini: ['pasta'], linguine: ['pasta'], fettuccine: ['pasta'], noodle: ['pasta', 'noodle'],
  mac: ['macaroni'], chix: ['chicken'], psl: ['pumpkin'], oj: ['orange'], pb: ['peanut'], fry: ['fries', 'potato'], fries: ['fry', 'potato'], soda: ['cola', 'coke', 'pepsi', 'sprite'], coke: ['coca', 'cola'],
};

const stem = (word: string) => (word.length > 4 && word.endsWith('es') ? word.slice(0, -2) : word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word);

/**
 * "salad with chicken" or "celery and peanut butter" name two foods with no amount on either. Split
 * them only when every word on both sides is a common food word, so "quest cookies and cream bar"
 * and "chicken with a little sauce" stay whole. Only used to find a food no logged item covers.
 */
function splitPlainFoods(part: string, plainSplit: Set<string>): string[] {
  if (oneFood.test(part) || /\b(?:made|cooked|mixed|blended|prepared|brewed|steamed)\s+(?:with|in)\b/i.test(part)) return [part];
  const pieces = part.split(/\s+(?:with|and|n)\s+/i);
  if (pieces.length < 2) return [part];
  const plain = pieces.every((piece) => {
    // "a quarter cup of hummus", "a soft boiled egg": how much and how it's cooked don't make it a different food.
    const content = words(piece).filter((word) => word.length >= 3 && !stopWords.has(word) && !/^\d/.test(word) && !/^(?:soft|hard|boiled|quarter|third)$/.test(word));
    return content.length > 0 && content.length <= 3 && content.every((word) => isCommonFoodWord(word) || /^(?:breast|thigh|wing|drumstick|tender)s?$/.test(word) || (content.length === 1 && everydayFoodWords().has(singular(word))));
  });
  // "bowl of cheerios with milk": a serving word in front marks the first piece as its own food.
  const served = !plain && pieces.length === 2 && /^\s*(?:an?\s+)?(?:bowl|cup|plate|glass|mug)\s+of\s+[a-z]/i.test(pieces[0]!) && /\swith\s/i.test(part)
    && words(pieces[1]!).filter((word) => word.length >= 3 && !stopWords.has(word)).every((word) => isCommonFoodWord(word));
  // "2 empanadas with sour cream" logged the sour cream and said nothing about the empanadas.
  const counted = !plain && pieces.length === 2 && /^\s*\d{1,2}\s+(?:[a-z']+\s+)?[a-z']{4,}s\s*$/i.test(pieces[0]!) && words(pieces[1]!).some((word) => isCommonFoodWord(word));
  if (!plain && !served && !counted) return [part];
  for (const piece of pieces) plainSplit.add(piece.trim());
  return pieces.map((piece) => piece.trim());
}

/** "Didn't eat breakfast" and "skipped lunch" say there was no food. */
export const saysNothingEaten = (part: string) =>
  /^\s*(?:i\s+)?(?:(?:did\s*n?[o'’]?t|have\s*n?[o'’]?t)\s+(?:eat|eaten|have|had)|skipped|no)\s+(?:any\s+|my\s+)?(?:breakfast|lunch|dinner|snacks?|food|anything|much)(?:\s+(?:today|yet|this morning|tonight))?\s*$/i.test(part);

/** "Didn't eat the fries", "skipped the rice". "Left half the fries" and "didn't finish" still ate some. */
export const foodLeftOut = (part: string) =>
  /^\s*(?:(?:but|and|i|we)\s+)*(?:did\s*n?[o'’]?t\s+(?:eat|have|get|touch)|did not (?:eat|have|get|touch)|skipped|never (?:ate|had|touched)|without|minus|hold the|no(?! (?:sugar|salt) added| bake| fat| carbs?\b| cal))\s+(?!breakfast\b|lunch\b|dinner\b|all\b|much\b|the whole\b)/i.test(part);

/** "Movie night, ate 2 tacos": what comes before the eating verb sets the scene when it names an occasion and no food. */
const ateVerb = /^\s*(?:i\s+)?(?:just\s+)?(?:had|ate|drank|crushed|smashed|demolished|devoured|finished|killed|inhaled|downed|grabbed|snacked on|munched on)\b/i;
const occasion = /\b(?:morning|afternoon|evening|night|day|party|shift|trip|game|gym|workout|work|class|practice|school|weekend|holiday|birthday)$/i;
const setsTheScene = (part: string, next: string | undefined) => Boolean(next && ateVerb.test(next)) && occasion.test(part) && !amountCue.test(part)
  && !detectBrands(part).length && !words(part).some(isCommonFoodWord);

/** "So I got home", "want to log lunch" and "had a lil snack" are the story around the food. */
const storyVerb = /^\s*(?:(?:so|then|and|but|ok|okay|well|yeah|like)\s+)*(?:(?:i|we)\s+)?(?:(?:also|just|really|finally)\s+)*(?:(?:got|get|went|go|came|come|woke|left)\s+(?:up|home|back|out|to|in)\b|(?:want(?:ed)?|need(?:ed)?|have|had|going|tryn?a|gotta|wanna)\s+(?:to\s+)?(?:log|track|record|eat|add)\b|(?:was|am|m|were|felt|feeling)\s+(?:so\s+|really\s+|super\s+)?(?:hungry|starving|tired|bored|lazy|craving))/i;
const justAMeal = /^\s*(?:(?:i\s+)?(?:had|ate|have)\s+)?(?:(?:a|an|my|some)\s+)?(?:(?:lil|little|quick|small|light|big|late|early|tiny)\s+)*(?:snack|snacky|meal|bite|breakfast|lunch|dinner|treat|munchies)\s*$/i;
const clearsTheCard = /^\s*(?:start(?:ing)? over|reset|new meal|scratch (?:that|everything|all that)|clear (?:this|it|that))\s*$/i;
/** "50 pushups and a banana": the workout isn't food. */
const exercise = /^\s*(?:(?:i\s+)?(?:did|ran|walked|biked|swam)\b.*|\d+\s*(?:x\s*\d+\s*)?(?:push|sit|pull|chin)[- ]?ups?|\d+\s*(?:burpees?|squats?|lunges?|jumping jacks|reps|laps|steps|miles?(?: run)?))\s*$/i;
/** "Finally ate something" names no food. */
const ateSomething = /^\s*(?:(?:i|we)\s+)?(?:(?:finally|just|also|really)\s+)*(?:had|ate|eaten|got)\s+(?:something|smth|sum|food|lunch|dinner|breakfast)\s*$/i;
/** "One of the little frozen ones" and "a good helping" describe the food before them. */
const describesOne = /^\s*(?:(?:one|some|two|a couple)\s+)?of\s+(?:the|those|these|them)\b.*\b(?:ones?|kind|type|them)\s*$|^\s*(?:an?\s+)?(?:(?:good|big|small|huge|decent|normal|generous)\s+)*(?:helping|portion|serving)\s*$/i;
const tellsAStory = (part: string) => describesOne.test(part) || ateSomething.test(part) || storyVerb.test(part) || justAMeal.test(part) || clearsTheCard.test(part) || exercise.test(part);

/** "Before cooking" and "nothing else in it" describe the food beside them. */
const asideAboutFood = /^\s*(?:(?:weighed |measured )?(?:before|after) (?:cooking|baking|frying|boiling|draining)|(?:and )?(?:nothing|not(?:hing)? (?:much|anything)) else(?: (?:in|on|with) (?:it|them|that))?)[.!]*\s*$/i;

/** "Bannana" is the banana already logged. A word that is itself a food is never taken for a typo of another. */
function misspells(word: string, logged: string) {
  if (word.length < 5 || logged.length < 5 || isCommonFoodWord(word) || everydayFoodWords().has(singular(word))) return false;
  return edits(stem(word), logged) <= (word.length >= 8 ? 2 : 1);
}

/** Parts of the message that name a food no logged item covers, as the person wrote them. */
export function findMissingFoods(message: string, itemTexts: string[]): string[] {
  if (correctionCue.test(message)) return [];
  const body = message.replace(leadIn, '');
  const plainSplit = new Set<string>();
  // "and" only separates foods when the next part has its own amount: "quest cookies and cream bar" is one food.
  const parts = body.split(strongSeparators).flatMap((chunk) => {
    const pieces = chunk.split(wordSeparators);
    const merged: string[] = [];
    for (const piece of pieces) {
      if (merged.length && !amountCue.test(piece)) merged[merged.length - 1] += ` and ${piece}`;
      else merged.push(piece);
    }
    return merged;
  }).map((part) => part.replace(/^\s*(?:(?:and|plus|also|with)\s+|w\/\s*)/i, '').replace(/\b(?:with\s+)?no\s+[a-z]+/gi, ' ').trim()).filter(Boolean)
    .flatMap((part) => splitPlainFoods(part, plainSplit));
  if (parts.length < 2) {
    // "Large iced latte whole milk" has no separator, and the milk alone was logged as the whole drink.
    const drink = body.match(/\b(?:iced\s+)?(?:latte|cappuccino|macchiato|mocha|flat white|cortado)\b/i)?.[0];
    const onlyMilk = itemTexts.length > 0 && itemTexts.every((text) => /\bmilk\b/i.test(text));
    return drink && onlyMilk && !words(itemTexts.join(' ')).includes(words(drink).at(-1)!) ? [drink] : [];
  }
  // In a comma list ("rice, beans, chicken and guac") each entry is a food, even one bare word.
  const listed = body.split(strongSeparators).length >= 3;
  const covered = words(itemTexts.join(' ')).map(stem);
  const built = body.match(builtDish);
  const dishWord = built ? stem(built[1]!.toLowerCase()) : null;
  const dishLogged = Boolean(dishWord && covered.includes(dishWord));
  const dishParts = built ? built[2]!.toLowerCase() : '';
  const coveredCompact = covered.join('');
  return parts.filter((part, index) => {
    if (saysNothingEaten(part) || foodLeftOut(part) || tellsAStory(part) || asideAboutFood.test(part) || (index === 0 && setsTheScene(part, parts[1]))) return false;
    // A comma often separates a product from its scale reading. Keep
    // named sides ("40 g nuts after work") in the missing-food check.
    if (index && readWeight(mealDescription(part))) return false;
    if (index && /^same (?:amount|quantity|portion)$/i.test(part)) return false;
    if (index && /^\d+(?:\.\d+)?\s*(?:g|grams?|oz|ounces?) each$/i.test(part)) return false;
    const content = words(part).filter((word) => word.length >= 3 && !stopWords.has(word) && !/^\d/.test(word));
    if (!content.length) return false;
    if (content.every((word) => descriptorWords.has(word))) return false;
    // A smoothie or shake is only its blended parts: when those got logged, its name is not another food.
    // A salad or omelette has its own base, so it stays a missed food unless the greens were logged.
    if (dishWord && (/^(?:smoothie|shake)$/.test(dishWord) || (dishWord === 'salad' && covered.some((word) => /^(?:lettuce|lettuc|spinach|kale|romain|romaine|arugula|green|cabbag|cabbage)$/.test(word)))) && content.every((word) => stem(word) === dishWord || descriptorWords.has(word))) return false;
    // A part listed after "bowl with" is inside the logged bowl.
    if (dishLogged && dishParts.includes(part.toLowerCase().trim()) && !/\b(?:side|drink|soda|coke|pepsi|sprite|juice|coffee|tea|latte|beer|chips|fries|cookies?|dessert|salad|soup|rings)\b/i.test(part)) return false;
    // "nutter butters, 2 cookies" or "wings, 6 of them" restate the food before them, which had no amount;
    // "a banana and two cookies" lists a second food.
    const previous = parts[index - 1];
    if (previous && isRestaurantPortionAside(previous, part)) return false;
    if (content.every((word) => restatementWords.has(word)) && (!previous || !amountCue.test(previous))) return false;
    if (!amountCue.test(part) && content.length < 2 && !((listed || plainSplit.has(part) || /^[a-z]+$/i.test(part)) && content.every((word) => isCommonFoodWord(word) || plainSplit.has(part) || /^(?:bowl|cup|plate|glass|mug)\b/i.test(part.trim().replace(/^an?\s+/i, ''))))) return false;
    // "Chicken breast and chicken wings" logged as one breast: the shared word doesn't cover the wings.
    // The chips in fish and chips are the fried potatoes.
    if (/\bfish\s+(?:and|n|&|\+)\s+chips\b/i.test(body) && /^chips$/i.test(part.trim()) && covered.some((word) => /^(?:potato|fry|fri|fries)$/.test(word))) return false;
    const own = content.filter((word) => (isCommonFoodWord(word) || /^(?:breast|thigh|wing|drumstick|tender)s?$/.test(word)) && !descriptorWords.has(word) && !covered.includes(stem(word)));
    if (plainSplit.has(part) && itemTexts.length < parts.length && own.length && parts.some((other, at) => at !== index
      && words(other).some((word) => content.includes(word)) && words(other).filter((word) => word.length >= 3 && !stopWords.has(word)).every((word) => covered.includes(stem(word))))) return true;
    // Covered when any of its food words is in a logged item ("cooked shrimp" -> "Shrimp, cooked").
    return !content.some((word) => {
      const forms = [stem(word), ...(sameFood[word] ?? sameFood[stem(word)] ?? sameFood[word.replace(/s$/, '')] ?? [])];
      if (forms.some((form) => covered.includes(form))) return true;
      if (word.length >= 5 && coveredCompact.includes(stem(word))) return true;
      if (covered.some((logged) => misspells(word, logged))) return true;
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
export function loggedItemText(item: { food_name: string; userTextSpan?: string | null; original_user_text?: string | null; notes?: string | null }, message: string) {
  // A respelled food keeps the words as typed, so the typo isn't reported as a second, missing food.
  if (item.notes?.startsWith(respelledNote)) return `${item.food_name} ${item.original_user_text ?? ''}`;
  return [item.food_name, item.userTextSpan !== message ? item.userTextSpan : null].filter(Boolean).join(' ');
}

/** The listed foods this logging reply left out, or none when the turn isn't a plain log. */
export function missedFoodParts(response: MealAssistantResponse, message: string): string[] {
  const items = response.meal?.items ?? [];
  if (!items.length || response.next_state.pendingClarification) return [];
  // "Remove the fries and add a rum and coke": the removal happened, and the new food must not vanish quietly.
  const added = message.match(/^\s*(?:please\s+)?(?:remove|delete|take out|get rid of)\b.+?\b(?:and|then|,)\s*(?:then\s+)?add\s+([^,.?!]+?)(?:\s+(?:instead|please))?[.!]?\s*$/i)?.[1];
  if (added) {
    const logged = words(items.map((item) => loggedItemText(item, message)).join(' ')).map(stem);
    const named = words(added).filter((word) => word.length >= 3 && !stopWords.has(word));
    return named.length && !named.some((word) => [stem(word), ...(sameFood[stem(word)] ?? [])].some((form) => logged.includes(form))) ? [added.trim()] : [];
  }
  if (!loggingIntents.has(response.intent) || editOrQuestion.test(message)) return [];
  // "400 g Fish, pollock, Alaska, cooked" is one USDA food. The commas in its name don't list a second one.
  const said = foodWords(readAmount(message).name).join(' ');
  if (items.some((item) => /^\d+$/.test(item.sourceId ?? '') && foodWords(usdaRowById(Number(item.sourceId))?.n ?? '').join(' ') === said)) return [];
  return findMissingFoods(message, items.map((item) => loggedItemText(item, message)));
}

/** The note on a row that stands for a food the person named but nothing could look up yet. */
export const missedFoodNote = 'Not counted yet: I couldn\'t look this one up. Pick the food or set its calories before saving.';

export function isMissedFoodRow(item: Pick<ParsedFoodItem, 'calories' | 'review_status' | 'notes'>) {
  return item.calories === 0 && item.review_status === 'required' && (item.notes ?? '').startsWith(missedFoodNote);
}

/** A food the person named that has no source behind it: on the card, not counted, never a made-up number. */
export function notCountedRow(name: string, part: string, message: string, amount?: { quantity: number; unit: string }): ParsedFoodItem {
  return { ...missedFoodRow(name, message), ...(amount ?? {}), userTextSpan: part };
}

function missedFoodRow(part: string, message: string): ParsedFoodItem {
  const name = part.replace(/^\s*(?:a|an|some|one|1)\s+(?!(?:tbsp|tablespoon|tsp|teaspoon|cup|oz|ounce|slice)\b)/i, '').trim();
  return {
    food_name: name.charAt(0).toUpperCase() + name.slice(1),
    quantity: 1, unit: 'serving',
    calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0,
    notes: missedFoodNote,
    is_trusted: false,
    source_type: 'AI_ESTIMATE',
    source_name: 'Not looked up',
    confidence_label: 'Needs Review',
    review_status: 'required',
    match_type: 'ai_estimate',
    matched_query: null,
    original_user_text: message,
    userTextSpan: part,
    provider_used: null,
    used_ai_fallback: false,
    catalog_food_id: null,
  };
}

/** USDA's row for one food said by its own name, or null when the table can't tell which food or how much. */
export function usdaNamedRow(part: string, message: string): ParsedFoodItem | null {
  if (detectBrands(part).length) return null;
  const said = plainAmounts(part.toLowerCase());
  const item = usdaTableItemFor(said, said, message);
  return item && { ...item, original_user_text: message, userTextSpan: part };
}

/**
 * A listed food no item covers gets its own row, Needs Review and not counted, so the card can't
 * read as the whole meal: the total stays honest about what's in it and the person sees what to fix.
 * A row like that leaves once a later turn logs the food it stood for.
 */
export function noteMissingFoods(response: MealAssistantResponse, message: string): MealAssistantResponse {
  const items = response.meal?.items ?? [];
  const placeholders = items.filter(isMissedFoodRow);
  const logged = items.filter((item) => !isMissedFoodRow(item));
  const stillMissing = placeholders.filter((row) => findMissingFoods(`${row.userTextSpan ?? row.food_name}, x`, logged.map((item) => loggedItemText(item, message))).length > 0);
  // A not-counted row already on the card stands for its food, so the same words never get a second row.
  const missed = missedFoodParts({ ...response, meal: { ...response.meal, items: [...logged, ...stillMissing] } }, message)
    // A not-counted row already standing for this food (by its words or its name) covers it: never two rows for one food.
    .filter((part) => !stillMissing.some((row) => row.userTextSpan === part
      || words(row.food_name).join(' ') === words(part).filter((word) => !['a', 'an', 'some', 'the'].includes(word)).join(' ')));
  // "Burger and a Sprite": a drink with its own label is counted, not left for the person to fix.
  // So is a food USDA's own table has under exactly that name ("burger and nachos").
  const known = missed.map((part) => namedLabelRow(part) ?? sourcedDishRow(part, message) ?? usdaNamedRow(part, message));
  const labeled = known.filter((row) => row !== null);
  const missing = missed.filter((_, index) => !known[index]);
  if (!missed.length && stillMissing.length === placeholders.length) return response;
  const nextItems = [...logged, ...labeled, ...stillMissing, ...missing.map((part) => missedFoodRow(part, message))];
  const note = missing.length
    ? `I couldn't look up ${listNames(missing)}, so ${missing.length === 1 ? "it's" : "they're"} on the card as Needs Review and not counted yet. Pick ${missing.length === 1 ? 'it' : 'them'} or send ${missing.length === 1 ? 'it' : 'them'} again with an amount.`
    : '';
  // Rows only go on a meal under review that is the meal shown; otherwise the note alone says it.
  const state = response.next_state;
  const sameMeal = !state.saved && state.currentMealItems.length === items.length
    && state.currentMealItems.every((item, index) => item.food_name === items[index]?.food_name);
  if (!sameMeal) {
    if (!missed.length) return response;
    const older = `I missed ${listNames(missed)}. Send ${missed.length === 1 ? 'it' : 'them'} again and I'll add ${missed.length === 1 ? 'it' : 'them'}.`;
    const text = [response.assistant_reply, older].filter(Boolean).join(' ');
    return { ...response, assistant_reply: text, next_state: { ...state, lastAssistantReply: text } };
  }
  const synced = syncPendingMealWithCurrentItems({ ...state, currentMealItems: nextItems });
  const review = labeled.length ? buildPendingReviewReply({ ...synced, lastAssistantReply: null }) : null;
  const reply = [review ?? response.assistant_reply, note].filter(Boolean).join(' ');
  return {
    ...response,
    assistant_reply: reply,
    meal: { ...response.meal, items: nextItems, totals: sumNutrition(nextItems) },
    next_state: { ...synced, lastAssistantReply: reply },
  };
}

/** "It Was Grande Pumpkin Spice Latte From Starbucks" -> "Grande Pumpkin Spice Latte From Starbucks". */
const spokenName = (name: string) => name.replace(/^(?:(?:it|that|this)\s+(?:was|is)|it'?s|that'?s|the|i\s+had)\s+/i, '').replace(/^the\s+/i, '') || name;
const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * "it was the fairlife core power 42 gram one" answered a question and came back as two rows: the
 * Core Power shake and an estimate named after the whole sentence. A row named after the whole
 * message is only a stand-in for "I couldn't split this"; next to a row that came from the same
 * message, it double counts, so it goes.
 */
export function dropWholeMessageEstimates(response: MealAssistantResponse, message: string): MealAssistantResponse {
  const items = response.meal?.items ?? [];
  const whole = plain(message);
  const isWhole = (item: ParsedFoodItem) => item.source_type === 'AI_ESTIMATE' && plain(item.food_name) === whole && whole.split(' ').length >= 3;
  const fromMessage = items.filter((item) => !isWhole(item) && item.original_user_text === message);
  if (!fromMessage.length || !items.some(isWhole)) return response;
  // The exit check found the other row isn't the food named ("pumpkin spice latte" as a Caffe
  // Latte): then the estimate of the right food stays and the wrong row goes.
  const wrongFood = (item: ParsedFoodItem) => item.review_status === 'required' && (item.notes ?? '').includes(restaurantMissReason);
  const keep = fromMessage.every(wrongFood)
    ? items.filter((item) => !fromMessage.includes(item)).map((item) => (isWhole(item) ? { ...item, food_name: spokenName(item.food_name) } : item))
    : items.filter((item) => !isWhole(item));
  const state = response.next_state;
  const sameMeal = state.currentMealItems.length === items.length && state.currentMealItems.every((item, index) => item.food_name === items[index]?.food_name);
  if (!sameMeal) return response;
  const synced = syncPendingMealWithCurrentItems({ ...state, currentMealItems: keep });
  const reply = buildPendingReviewReply({ ...synced, lastAssistantReply: null }) ?? response.assistant_reply;
  return { ...response, assistant_reply: reply, meal: { ...response.meal, items: keep, totals: sumNutrition(keep) }, next_state: { ...synced, lastAssistantReply: reply } };
}
