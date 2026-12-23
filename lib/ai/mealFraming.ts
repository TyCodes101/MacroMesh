import { countFirst, expandFoodNicknames, normalizeMealPhrasing } from './messageAmounts';
import { spellOutNicknames, tidyMessyMeal } from './messyInput';
import { tidySpokenPackages } from './spokenPackages';
import { stripCountedLogFraming } from '@/lib/nutrition/quantityText';
import { correctMealSpelling } from '@/lib/nutrition/trust/mealSpelling';
import { correctMealFoodTypos } from '@/lib/nutrition/trust/foodVocabulary';

const amount = String.raw`(?:\d|[¼½¾⅓⅔]|(?:one|two|three|four|five|six|seven|eight|nine|ten|half|a couple|a dozen)\b)`;
const measured = String.raw`(?:\d+(?:\.\d+)?|[¼½¾⅓⅔])\s*(?:g|kg|grams?|oz|ounces?|cups?|tbsp|tsp|fl oz|tablespoons?|teaspoons?|slices?)\b`;
const lead = new RegExp(String.raw`^(?:(?:i|we)\s+)?(?:just\s+)?(?:ate|had|ordered|finished|packed|brought|grabbed|bought|logged)\s+(?:all\s+)?(?=${amount})`, 'i');
const purpose = /\s+(?:(?:to|for) (?:my )?(?:snack|breakfast|lunch|dinner) log|to (?:my )?(?:snack|breakfast|lunch|dinner)|on the way (?:back|home)|during my (?:shift|break)|between (?:meals|errands)|before (?:work|the meeting)|after (?:my|our) (?:walk|run))\s*[.!]?$/i;
// Words after the food that say when or why, never what ("... earlier", "... lol", "... for dinner").
const timeTail = /\s+(?:(?:earlier|today|tonight|yesterday|lol|lmao|haha)|(?:for|at) (?:breakfast|lunch|dinner|supper|brunch)|this (?:morning|afternoon|evening))\s*[.!]*$/i;
const sideFirst = new RegExp(String.raw`^with\s+(${measured}[^,]+),\s*(?:(?:i|we)\s+)?(?:had|ate|ordered|finished)\s+((?:${amount}).+)$`, 'i');
const sideAdd = new RegExp(String.raw`(?<=\s)n(?:\s+also)?(?=\s+${amount})`, 'gi');
const foodContext = new RegExp(String.raw`^(?:on (?:the|my) (?:side|plate) (?:i|we) (?:had|ate)|the (?:food|meal|portion) from (?:the|my) [a-z]+ (?:was|is))\s+(?=${amount})`, 'i');
const separateRole = new RegExp(String.raw`(\b(?:and|plus|with)\s+)(?:my|the) (?:main|side)\s+(?:was\s+)?(?=${amount})`, 'gi');

// One food named first, its measure last: "broccoli cheddar soup, 1 cup", "oatmeal (1 cup)".
// Read it as "1 cup broccoli cheddar soup" so the measure cannot split the name.
// Weights after a name already read right; a spoon or cup measure there split the name.
const spoonOrCup = String.raw`(?:\d+(?:\.\d+)?|[¼½¾⅓⅔])\s*(?:cups?|tbsp|tsp|tablespoons?|teaspoons?)\b`;
const trailingMeasure = new RegExp(String.raw`^([a-z][a-z'’ -]*[a-z])\s*(?:,|-|:|\()?\s*(${spoonOrCup})\s*\)?\s*[.!]*$`, 'i');

function measureFirst(text: string) {
  const match = text.match(trailingMeasure);
  // Only a bare food name: no second food, no sentence ("my serving of quinoa was 150g").
  if (!match || /\b(?:and|with|plus|or|w|i|my|me|we|our|was|were|is|are|had|have|ate|eat|of|the|a|an|some|about|around|serving|portion|plate|bowl|each|per|total|please|pls|log|track|add)\b|&/i.test(match[1]!)) return text;
  return `${match[2]} ${match[1]!.trim()}`;
}

export function measuredSideFrame(message: string) {
  return message.match(sideFirst);
}

/** Keep the entire clause unless the wording explicitly introduces a logged portion. */
export function cleanMealFrame(message: string, lookup = false) {
  const text = message.trim();
  if (text.includes('?')) return text;
  const source = measureFirst(countFirst(text)).replace(foodContext, '').replace(purpose, '').replace(sideAdd, 'and').replace(separateRole, '$1');
  const sides = measuredSideFrame(source);
  if (sides) return `${sides[2]} and ${sides[1]}`;
  if (lookup) return stripCountedLogFraming(source.replace(timeTail, '').replace(/^(?:add|log)\s+(?=\d)/i, '').replace(lead, ''));
  return source.replace(lead, '');
}

/** "2 thick slices of bread" is 2 slices. No source has a thick one, so the exit check calls the amount an estimate. */
const sliceCut = new RegExp(String.raw`(?<=(?:^|\s)(?:\d+|an?|one|two|three|four|five|six)\s+)(?:really\s+|very\s+)?(?:thick|thin)(?:[- ]cut)?\s+(?=slices?\b)`, 'gi');

/** The route retains the original user message for evidence and draft history. */
export function frameMealMessage(typed: string): string {
  const message = correctMealSpelling(spellOutNicknames(typed));
  // The measured-side resolver uses each clause's own source and amount.
  if (!message.includes('?') && measuredSideFrame(message.trim())) return message.trim();
  const clean = cleanMealFrame(tidySpokenPackages(message)).replace(sliceCut, '').replace(/^(?:the (?:entry|log) should omit|leave off|scratch|take out)\s+(?:the\s+)?(?=\p{L})/iu, 'remove ');
  return normalizeMealPhrasing(expandFoodNicknames(tidyMessyMeal(correctMealFoodTypos(clean))));
}
