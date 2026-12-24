import { milkInItsDrink, plainNumbers } from '@/lib/ai/spokenAmounts';

const bullet = /^\s*(?:[-–—*•·▪◦]\s*|\[[ x]?\]\s*)/i;
const numbered = /^\s*(\d{1,2})[.)]\s+/;
const mealHeader = /^(?:for\s+)?(breakfast|lunch|dinner|supper|brunch|snacks?)\s*[:-]?$/i;
const mealStart = /^(?:for\s+)?(?:breakfast|lunch|dinner|supper|brunch|snacks?)\b/i;
const mealLine = /^(?:for\s+)?(?:breakfast|lunch|dinner|supper|brunch|snacks?)\s*[:-]\s*\S/i;
// A pasted nutrition label keeps its lines: each one is a number about the same food.
const labelLine = /\b(?:calories|cals?|kcal|protein|carbs?|carbohydrates?|fat|fib(?:er|re)|sugars?|sodium|cholesterol|serving size|servings? per|nutrition facts|per serving|ingredients)\b/i;
const notFood = /^(?:how|what|why|when|where|who|is|are|can|should|would|did|do|add|also|and|plus|remove|delete|no|not|actually|change|make|swap|replace|undo|save|log|thanks|only|just)\b/i;

/**
 * People list a meal one food per line, often with bullets. That is the same list as "2 eggs, toast, coffee",
 * so every later reader sees commas. Anything else that uses several lines is returned as typed.
 */
export function foodListOnOneLine(message: string) {
  if (message.includes('?') || !/[\n;]/.test(message)) return message;
  let lines = message.split(/\r?\n|;/).map((line) => line.trim()).filter(Boolean);
  if (lines.length < 2) return message;
  const header = lines[0]!.match(mealHeader)?.[1];
  if (header) lines = lines.slice(1);
  if (lines.filter((line) => bullet.test(line)).length > 1) lines = lines.map((line) => line.replace(bullet, ''));
  else if (lines.length > 1 && lines.every((line, index) => Number(line.match(numbered)?.[1]) === index + 1)) lines = lines.map((line) => line.replace(numbered, ''));
  lines = lines.map((line) => line.replace(/[\s,.]+$/, '')).filter(Boolean);
  if (!lines.length || lines.some((line) => line.length > 70 || line.endsWith(':') || (mealStart.test(line) && !mealLine.test(line)) || labelLine.test(line) || notFood.test(line))) return message;
  return `${header ? `${header}: ` : ''}${lines.join(', ')}`;
}

const labelNames: Array<[RegExp, string]> = [[/^(?:calories|calorie|cals?|kcal)$/i, 'calories'], [/^p(?:rotein)?$/i, 'protein'], [/^c(?:arbs?|arbohydrates?)?$/i, 'carbs'], [/^f(?:at)?$/i, 'fat']];
const labelWord = String.raw`(?:calories|calorie|cals?|kcal|(?:total\s+)?(?:protein|carbs?|carbohydrates?|fat)|[pcf](?=\s*:?\s*\d))`;
const gap = String.raw`[\s,;:=-]*`;
const nameFirst = new RegExp(String.raw`^(.*?[a-z].*?)[\s,;:-]+(${labelWord}${gap}\d.*)$`, 'is');
const labelPair = new RegExp(String.raw`^${gap}(${labelWord})${gap}(\d+(?:\.\d+)?)\s*(?:g|grams?|k?cals?|calories)?(?![a-z\d])`, 'i');
const numberFirst = /^(?:about\s+)?\d+(?:\.\d+)?\s*(?:g|grams?)?\s*(?:of\s+)?(?:calories|cals?|kcal|protein|carbs?|fat)$/i;

/** "quest bar, calories 190, protein 21g" is a label read out name first. It becomes "quest bar 190 calories, 21g protein". */
export function labelNumbersFirst(message: string) {
  if (message.includes('?')) return message;
  const lines = message.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length > 1 && !/\d/.test(lines[0]!) && lines.slice(1).every((line) => numberFirst.test(line))) return `${lines[0]} ${lines.slice(1).join(', ')}`;
  const [, name, label] = message.trim().match(nameFirst) ?? [];
  // A number in the name ("6 oz chicken, protein 40") may be an amount that the label isn't about.
  if (!name || !label || /\d|\b(?:make|change|set|add|is|was|had|goal|target|left|need|want|only|high|low)\b/i.test(name)) return message;
  const found = new Map<string, string>();
  let rest = label;
  for (let pair = rest.match(labelPair); pair; pair = rest.match(labelPair)) {
    const nutrient = labelNames.find(([word]) => word.test(pair![1]!.replace(/^total\s+/i, '')))![1];
    if (found.has(nutrient)) return message;
    found.set(nutrient, pair[2]!);
    rest = rest.slice(pair[0].length);
  }
  if (rest.replace(/[\s,;.]+/g, '') || !found.has('calories')) return message;
  const macros = ['protein', 'carbs', 'fat'].filter((nutrient) => found.has(nutrient)).map((nutrient) => `, ${found.get(nutrient)}g ${nutrient}`);
  return `${name.trim()} ${found.get('calories')} calories${macros.join('')}`;
}

/** "190 cal 21 protein, 4 carb" and "30g pro" are grams of each, written short. */
export function shortMacros(message: string) {
  if (!/\d\s*(?:k?cals?|calories)\b/i.test(message) || message.includes('?')) return message;
  return message.replace(/(\d+(?:\.\d+)?)\s*g?\s*(pro|prot|protein|carbs?|fat)\b(?!\s+(?:bar|shake|powder|cookies?|chips|pancakes?|free))/gi, (_all, grams: string, word: string) => `${grams}g ${/^p/i.test(word) ? 'protein' : /^c/i.test(word) ? 'carbs' : 'fat'}`);
}

/** "1 and 1/2 cups" was read as the half alone. */
const mixedNumber = (message: string) => message.replace(/\b(\d+) and (?:an? )?(\d\/\d)\b/g, '$1 $2');

// "And take off the banana" took it off and then added a banana. The "and" only leads in to the change.
const editLeadIn = /^\s*(?:(?:and|also|then|plus|oh|btw)[\s,]+)+(?=(?:(?:please|pls|can you|could you)\s+)?(?:remove|delete|drop|take (?:off|out|away|the)|scratch|get rid of|swap|switch|change|replace|undo|no (?!i\b|wait\b|sorry\b))\b)/i;

export const readableMessage = (typed: string) => foodListOnOneLine(shortMacros(labelNumbersFirst(milkInItsDrink(plainNumbers(mixedNumber(typed)))))).replace(editLeadIn, '');
