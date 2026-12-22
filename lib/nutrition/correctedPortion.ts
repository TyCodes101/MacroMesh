import { exactWeight } from './exactWeight';
import { measuredItem } from './portionReference';

// Only repair a dropped letter, repeated key or adjacent swap in this vocabulary.
// Never edit a number, pick a nearest product or accept a partial phrase.
const words = new Set((
  'almond almonds bacon bagel blueberries bean beans bread butter burrito carrots chicken classic crackers ' +
  'cucumber drink elite fries french goldfish grape grapes hash hummus kitkat latte mcdonald mcdonalds mcmuffin ' +
  'oatmeal orange original pepper pineapple popped popcorn quarter express subway gatorade costco oreos ' +
  'potato power rxbar scrambled single sliced slices ' +
  'snack supreme teaspoons tortillas turkey unsweetened valley waffles water wheat whole whoppers ' +
  'bananas banana strawberries broccoli cooked salmon chocolate avocado sandwich cheese yogurt ' +
  'chickpeas spaghetti cashews coffee potatoes oranges breakfast raspberry pancakes tomatoes'
).split(' '));

const repairs = new Map<string, string | null>();
function register(variant: string, word: string) {
  if (variant.length < 4 || words.has(variant)) return;
  repairs.set(variant, repairs.has(variant) && repairs.get(variant) !== word ? null : word);
}
for (const word of words) {
  for (let i = 0; i < word.length; i++) {
    const left = word.slice(0, i);
    const right = word.slice(i + 1);
    register(left + right, word);
    register(left + word[i] + word[i] + right, word);
    if (right) register(left + right[0] + word[i] + right.slice(1), word);
  }
}

export function correctedPortion(text: string) {
  if (text.length > 100) return null;
  let changes = 0;
  const corrected = text.replace(/\b[a-z]{4,}\b/gi, token => {
    const replacement = repairs.get(token.toLowerCase());
    if (!replacement) return token;
    changes++;
    return replacement;
  });
  // The chain sandwich resolver already handles spelling and preserves official evidence.
  if (changes !== 1 || /\b(?:chicken sandwich|mcchicken)\b/i.test(corrected)) return null;
  // The right spelling reads the exact USDA name first, so a typo has to land on the same record.
  const item = exactWeight(corrected) ?? measuredItem(corrected);
  if (!item) return null;
  return {
    ...item, original_user_text: text, userTextSpan: text,
    notes: 'Read "' + text + '" as "' + corrected + '". ' + (item.notes ?? ''),
  };
}
