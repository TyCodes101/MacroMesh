/**
 * Packages the way people say them: the food first and the count after it ("cookie dough bites the candy,
 * 2 boxes of it then a bag of popcorn"), and the answers people give when they don't know a printed size
 * ("just a normal size", "regular", "idk").
 */
const count = String.raw`(?:\d+|an?|one|two|three|four|five|six|seven|eight|nine|ten|half an?)`;
const container = String.raw`(?:box(?:es)?|bags?|packs?|packets?|packages?|cans?|bottles?|cups?|bowls?|bars?|slices?|pieces?|servings?|sleeves?|tubs?|cartons?|plates?|scoops?)`;

// "X the candy": the kind of food, said so it isn't taken for something else. The name is X.
// "Remove the chips" and "I ate the cereal" name the food itself.
const kindAfterName = /(?<=[a-z])(?<!\b(?:remove|delete|drop|scratch|skip|cancel|off|out|add|log|save|change|swap|switch|replace|make|only|just|also|actually|not|no|for|to|from|with|of|and|or|on|in|all|had|have|ate|eat|drank|drink|finished|was|were|is|forgot|like|then|plus|half|instead)) the (?:candy|candies|snack|chips|cereal|drink|soda|bar)(?=\s*(?:[,.;!]|$)|\s+(?:and|then|plus|with)\b)/gi;
const then = /(?:\s*,\s*|\s+)(?:and\s+)?then\s+(?:i\s+(?:had|ate|drank)\s+)?(?=\S)/gi;
// The food is one clause with no amount of its own, so "2 boxes of it" can only mean that food.
const countAfterName = new RegExp(
  String.raw`(^|[,;]\s*|\band\s+|\b(?:had|ate|drank)\s+)((?:some\s+)?[a-z][a-z'’&-]*(?:\s+[a-z'’&-]+){0,6}?)\s*(?:,|-|\s)\s*(?:(?:like|about|i had|i ate)\s+)?(${count}\s+${container})\s+of\s+(?:it|them|those|that|these)\b`,
  'gi',
);

export function tidySpokenPackages(message: string) {
  if (message.includes('?')) return message;
  return message
    .replace(kindAfterName, '')
    .replace(countAfterName, (whole, before: string, food: string, amount: string) => {
      const lead = food.match(/^(?:i\s+)?(?:just\s+)?(?:had|ate|drank)\s+/i)?.[0] ?? '';
      const name = food.slice(lead.length).replace(/^some\s+/i, '');
      return !name || new RegExp(String.raw`\b(?:and|with|then|${count.slice(3, -1)})\b`, 'i').test(name) ? whole : `${before}${lead}${amount} of ${name}`;
    })
    .replace(then, ' and ');
}

const leadingPackage = /^(?:(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|\d+(?:\.\d+)?)\s+)?(?:bags?|box(?:es)?|bottles?|packs?|packets?|packages?|cans?)\s+of\s+(?=\S)/i;

/** "Bags of popcorn" names popcorn. The count and the package belong to the amount. */
export const withoutPackage = (name: string) => name.replace(leadingPackage, '');

const filler = String.raw`(?:just|it\s+was|it's|its|it\s+is|they\s+were|like|about|probably|i\s+think|maybe|um+|uh+|oh|yeah|the|an?|your|my|u|go\s+with|use|say|call\s+it|only|pretty\s+much|i\s+guess|i\s+had|i\s+ate|im|i'm|honestly|bro|gang|man|dawg|dude)`;
const usual = String.raw`(?:normal|regular|standard|average|usual|typical|ordinary|default|basic)`;
const measure = String.raw`(?:(?:\s+|-)?(?:sized?|ones?|amounts?|portions?|servings?|${container.slice(3, -1)}))*`;
const unknown = String.raw`(?:idk|i\s+dunno|dunno|(?:i\s+)?(?:do\s*n'?t|dont|do\s+not)\s+(?:really\s+)?(?:know|remember)|(?:i\s+)?(?:can'?t|cant|cannot)\s+remember|(?:i'?m\s+)?not\s+(?:really\s+)?sure|no\s+(?:idea|clue)|(?:i\s+)?forgot|whatever|doesn'?t\s+matter|you\s+(?:pick|decide|choose)|(?:just\s+)?(?:estimate|guess)(?:\s+it)?|your\s+best\s+guess)`;
const tail = String.raw`(?:\s+(?:gang|bro|man|dawg|dude|fam|lol|lmao|tbh|please|pls|plz|thanks|i\s+(?:guess|think)|though|tho|ig|honestly|for\s+(?:both|each|all)(?:\s+of\s+them)?|of\s+(?:it|each|them)|really|haha|sorry))*`;
const usualAnswer = new RegExp(String.raw`^(?:${filler}\s+)*(?:${usual}${measure}|(?:${unknown})(?:\s+(?:just\s+)?(?:an?\s+)?${usual}${measure})?)${tail}$`, 'i');

/** The person answered an amount question with "the usual one" or "I don't know": use a typical amount. */
export function saysUsualAmount(message: string) {
  const text = message.toLowerCase().replace(/[’]/g, "'").replace(/[^a-z' -]+/g, ' ').replace(/\s+/g, ' ').trim();
  return oneServing.test(message.trim()) || (!/\d/.test(message) && usualAnswer.test(text));
}

/** "1 serving" is a typical amount when nothing is logged yet, and a real correction when something is. */
export const oneServing = /^(?:(?:about|just|only|like|maybe)\s+)*(?:an?|one|1)\s+serving(?:\s+size)?[.!]?$/i;
const bareSize = new RegExp(String.raw`^(?:${filler}\s+)*(small|medium|large|big|mini)${measure}${tail}$`, 'i');

/** "The large one" on its own: a size for the food already being asked about. */
export function saysSize(message: string) {
  const text = message.toLowerCase().replace(/[^a-z' -]+/g, ' ').replace(/\s+/g, ' ').trim();
  return /\d/.test(message) ? null : text.match(bareSize)?.[1]?.replace('big', 'large') ?? null;
}

const amountAnswer = new RegExp(String.raw`^(?:(?:about|around|like|maybe|just|only|probably|i\s+had|i\s+ate|it\s+was)\s+)*((?:\d+(?:\.\d+)?|${count.slice(3, -1)}|half|a\s+couple|a\s+few)\s*(?:g|grams?|oz|ounces?|ml|handfuls?|tbsp|tablespoons?|tsp|teaspoons?|${container.slice(3, -1)}))(?:\s+of\s+(?:it|them|those))?[.!]?$`, 'i');

/** "About 10 pieces" on its own: an amount of the food already being asked about. */
export function amountOnly(message: string) {
  return message.trim().match(amountAnswer)?.[1] ?? null;
}

/** The open question is about how much or what size, so a usual amount answers it. "Which chips?" isn't. */
export function asksAmount(question: string) {
  return /\b(?:how\s+(?:much|many|big|large|long)|what\s+(?:size|weight|amount|portion)|size|weight|weigh|grams?|ounces?|oz|servings?|portions?)\b/i.test(question);
}
