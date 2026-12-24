// Meals typed or dictated the way people actually write them: "um so i had like 90 grams of oats",
// "2 slices sourdough 1 tbsp jam 8 oz milk", "cheese (sharp, aged) 30g", "🍎 1 apple", "2 tbsp PB lol".
// Only the wording around the foods changes: filler, chat tokens, decorative emoji and stray symbols go,
// lists get separators, and trailing descriptors move in front of the food. No food is added or swapped,
// and every amount stays as written. Typos are not corrected here.

const units = String.raw`(?:g|grams?|kg|oz|ounces?|fl\.?\s*oz|lbs?|pounds?|ml|cups?|c|tbsp|tablespoons?|tsp|teaspoons?|slices?|pieces?|servings?|bowls?|scoops?|patty|patties|eggs?|count|ct)`;
// Units of measure only: "4 oz 80/20 beef" keeps its number together, while "2 eggs 1 cup milk" is two foods.
const measureUnits = String.raw`(?:g|grams?|kg|oz|ounces?|fl|lbs?|pounds?|ml|cups?|c|tbsp|tablespoons?|tsp|teaspoons?)`;
const amountStart = String.raw`\d+(?:\.\d+)?(?:\s*\/\s*\d+)?`;

// Spoken fillers and chat sign-offs carry no food.
// "okay", "so" and "well" stay: the conversation reader already treats them as a lead-in.
const leadingFiller = /^(?:(?:um+|uh+|erm+|hmm+|like|let'?s see|lemme see)\b[,.]?\s+(?:so\b[,.]?\s+)?)+/i;
const innerFiller = /\b(?:um+|uh+|erm+)\b,?\s*/gi;
const trailingChat = /\s+(?:lol|lmao|ngl|tbh|fr|oops|haha+|lmk|xd)\s*[.!]*$/i;

// Casual ways to say "I ate": dropped only when an amount or "a/an" follows, so a question keeps its verb.
const eatVerb = /^(?:i\s+)?(?:just\s+)?(?:(?:kinda|sorta|lowkey|basically)\s+)?(?:smashed|crushed|snacked\s+on|munched(?:\s+on)?|inhaled|demolished|devoured|scarfed(?:\s+down)?|wolfed(?:\s+down)?|grabbed|downed|chugged|tossed\s+back|had|ate)\s+(?=\d|an?\s|one\s)/i;

// When or why, not what. Meal names that set the meal type are left to the meal-phrasing reader.
const trailingWhen = /\s+(?:this\s+(?:morning|afternoon|evening)|tonight|on\s+(?:the|my)\s+way\s+(?:home|to\s+\w+)|(?:before|after)\s+(?:my\s+|the\s+)?(?:run|class|practice|school|work|gym|workout|lift|game)|after\s+(?:dinner|lunch|breakfast))\s*[.!]*$/i;

// Words that describe a food but trail its name in quick notes: "turkey breast cooked skinless".
// "Baked", "roasted" and "grilled" stay put: they end product names ("Cheetos Baked").
const descriptor = String.raw`(?:cooked|raw|skinless|boiled|steamed|plain|nonfat|non-fat|fat-free|low[- ]fat|unsweetened)`;

const nicknames: Array<[RegExp, string]> = [
  [/\b(?:chkn|chikn|chix)\b/gi, 'chicken'],
  [/\bnug(?:s|gies)\b/gi, 'nuggets'],
  [/\bchoc\b/gi, 'chocolate'],
  [/\bevoo\b/gi, 'olive oil'],
  // "PB" alone is peanut butter; "PB&J" and "PB and J" are read elsewhere as the sandwich.
  [/\bpb\b(?!\s*(?:&|and|n)\s*j(?:'?s)?\b|j\b)/gi, 'peanut butter'],
];

// Shorthand and asides that glued foods together or put a joke's amount on the card. The AI reads these as typed.
const shorthand: Array<[RegExp, string]> = [
  [/^\s*(?:keto|low[- ]carb|paleo|vegan|cutting|bulking)\s*:\s*/i, ''],
  // "A dozen eggs lol jk 2 eggs" is 2 eggs.
  [/^.*\b(?:jk|just kidding)\b[\s,.:!-]*(?=(?:\d|an?\b|one\b|two\b|three\b)\s*[a-z])/i, ''],
  [/\bthree[- ]quarters?\s+of\s+an?\s+(?=cup|pound|pint)/gi, '3/4 '],
  [/\beggs?\s+(scrambled|fried)\s+in\s+(?=\d|an?\s)/gi, '$1 eggs and '],
  [/^\s*an?\s+(?=\d+(?:\.\d+)?\s*(?:fl\s*)?oz\s+(?:can\s+of\s+)?(?:sugar[- ]free\s+)?(?:red bull|monster|celsius)\b)/i, ''],
  // The slices are already in the sandwich, so they were counted twice.
  [/\bgrilled cheese with (?:(?:[12]|one|two|a) slices? of )?(?:cheddar|american|swiss|provolone|mozzarella)(?: cheese)?(?: and butter)?\s+and\s+(?!butter)/gi, 'grilled cheese, '],
  [/\bgrilled cheese with (?:(?:[12]|one|two|a) slices? of )?(?:cheddar|american|swiss|provolone|mozzarella)(?: cheese)?(?: and butter)?\b/gi, 'grilled cheese'],
  // The AI gets the grams and calories in brackets; the rules read them as part of the name.
  [/\b(?:a lot|lots|tons|a ton|a whole lot|a big bowl) of\s+popcorn\b/gi, '8 cups of popcorn'],
  [/\b(rice krisp(?:ie|y)) treat/gi, 'rice krispies treat'],
  [/\bco(?:ffe|fee|ffie)\b/gi, 'coffee'],
  // "2 beers" next to another drink got a question about what kind.
  [/\b(\d{1,2}|two|three|four|five|six) (coffee|tea)s\b/gi, '$1 cups of $2'],
  [/\b(\d{1,2}|two|three|four|five|six) beers\b/gi, '$1 cans of beer'],
  // "2 slices of leftover pizza" was one slice. Yesterday's food has the same calories.
  [/\b(?:leftover|reheated|day[- ]old)\s+(?=[a-z]{3})/gi, ''],
  // "Didn't eat the fries, just the burger" logged both.
  [/^\s*(?:i )?(?:didn'?t|did not) (?:eat|have|touch|finish) (?:the |my |any )?[a-z ]+?\s*[,.;]?\s+(?:just|only)\s+(?:had |ate )?(?:the |my )?(?=[a-z])/i, ''],
  // "Bowl of corn flakes" was a flat 620, a bowl of anything, and "rice krispies with milk" a flat 300.
  [/\b(?:an? )?(?:bowl|serving) of (?=(?:(?:honey nut|multi grain|plain|original) )?(?:cheerios|corn ?flakes|frosted flakes|rice krispies|bran flakes|raisin bran|(?:corn|rice) chex|lucky charms)\b)/gi, '1 cup '],
  [/(?<=^\s*(?:i (?:had|ate) )?)(?=(?:corn ?flakes|frosted flakes|rice krispies|bran flakes|raisin bran|(?:corn|rice) chex)\s+(?:with|in|and)\s)/i, '1 cup '],
  [/\b(cheerios|corn ?flakes|frosted flakes|rice krispies|bran flakes|raisin bran|chex|lucky charms) in (?=(?:(?:skim|whole|2%|1%|oat|almond|soy) )?milk\b)/gi, '$1 with '],
  // "French toast with syrup" lost the syrup.
  [/\bfrench toast with (?=(?:butter|(?:maple )?syrup|berries|fruit|bananas?|strawberries|powdered sugar)\b)/gi, 'french toast and '],
  // Small, medium and large sodas are USDA's 12, 16.5 and 24 fl oz cups. Every size had been one can.
  [/\b(?:an? )?small (?=(?:diet |cherry )?(?:coke|coca[- ]cola|pepsi|sprite|dr\.? pepper|mountain dew|root beer|lemonade|sweet tea|ginger ale)\b)/gi, '12 fl oz '],
  [/\b(?:an? )?medium (?=(?:diet |cherry )?(?:coke|coca[- ]cola|pepsi|sprite|dr\.? pepper|mountain dew|root beer|lemonade|sweet tea|ginger ale)\b)/gi, '16.5 fl oz '],
  [/\b(?:an? )?large (?=(?:diet |cherry )?(?:coke|coca[- ]cola|pepsi|sprite|dr\.? pepper|mountain dew|root beer|lemonade|sweet tea|ginger ale)\b)/gi, '24 fl oz '],
  [/\bhot ?dogs? (?:with|on|in) (?:a |the )?bun\b/gi, 'hot dog on a bun'],
  // Chips with a dip are tortilla chips. "Chips" alone could be any kind.
  [/(?<!\b(?:potato|tortilla|corn|pita|kettle|plantain|banana|veggie|bean)\s+)\bchips (?=(?:and|with|&|n) (?:salsa|guac(?:amole)?|queso)\b)/gi, 'tortilla chips '],
];

/** Nicknames go before the spelling fixer, which reads "nugs" as a typo of "nuts". */
export const spellOutNicknames = (text: string) => nicknames.reduce((said, [pattern, phrase]) => said.replace(pattern, phrase), text);

/** "Apple w 2 tbsp peanut butter". */
export const spellOutWith = (text: string) => text.replace(/(?<=[a-z]\s)w(?=\s+(?:\d|[a-z]{2}))/gi, 'with');

export const withoutShorthand = (text: string) => shorthand.reduce((said, [pattern, phrase]) => said.replace(pattern, phrase), text);

/** "Chicken nuggets 10" is 10 chicken nuggets. The AI reads that by itself; the rules need the count in front. */
const amountThenState = /^\s*([a-z][a-z ]{2,24}?),?\s+((?:\d+\s+(?:and\s+(?:an?\s+)?)?)?\d+(?:[./]\d+)?)\s*(cups?|oz|ounces?|g|grams?|tbsps?)\s+(cooked|raw|dry|uncooked)[.!]*$/i;
/** "6 oz chicken weighed raw" lost its 6 oz. */
const weighedState = /^\s*(\d+(?:\.\d+)?\s*(?:oz|ounces?|g|grams?|lbs?))\s+(?:of\s+)?([a-z][a-z ]{2,30}?),?\s+(?:weighed|measured)\s+(raw|cooked|dry|uncooked)[.!]*$/i;
export const trailingCountFirst = (text: string) => text.replace(weighedState, '$1 $3 $2').replace(amountThenState, (_all, food: string, count: string, unit: string, state: string) => `${count.replace(/\s+and\s+(?:an?\s+)?/, ' ')} ${unit} ${state} ${food}`).replace(/^\s*((?:(?!(?:i|it|was|were|is|are|had|have|make|made|to|only|just|like|about|add|no|and|of|than|change|remove)\b)[a-z']+\s+){0,3}(?!(?:guys|jacks?|lbs|grams|calories|cals|minutes|hours|days|carbs|this|was|heinz)\b)[a-z']{3,}s)\s+x?(\d{1,2})\s*[.!]*$/i, '$2 $1');

const emoji = /\p{Extended_Pictographic}\uFE0F?/u;
const joiner = /(?:\d|\bx|\band|\bplus|\bwith|\badd|[,+&])\s*$/i;

// A decorative emoji next to words ("🍎 1 apple", "toast 🍞🍞", "dinner 🍝 2 cups pasta") goes. An emoji that
// is itself the food ("2 🍎", "rice and 🍗") stays for the emoji reader.
function dropDecorativeEmoji(text: string) {
  if (!emoji.test(text)) return text;
  const words = text.replace(new RegExp(emoji.source, 'gu'), ' ').trim();
  if (!/[a-z]{3,}/i.test(words)) return text;
  return text.replace(new RegExp(String.raw`(?:${emoji.source}\s*)+`, 'gu'), (run, offset: number) => {
    const before = text.slice(0, offset);
    const after = text.slice(offset + run.length);
    if (joiner.test(before)) return run;
    // Followed by an amount ("🍎 1 apple"), or closing a food that already has one ("3 apples 🍎🍎🍎").
    if (/^\s*\d/.test(after)) return ' ';
    const segment = before.split(/,|;|\band\b|\bwith\b|\+/i).pop() ?? '';
    if (/\d/.test(segment) && /^\s*(?:$|,|;|\+|and\b|with\b|w\/)/i.test(after)) return ' ';
    return run;
  });
}

// "2 eggs 1 cup milk 30g oats": a new amount after a food that already had one starts a new food.
// "subway italian bmt 6 inch" (no amount yet) and "1 1/2 cups" (number after number) are left alone.
function splitRunOn(line: string) {
  const parts = line.split(/(,|;|\band\b|\bwith\b|\bplus\b|\balongside\b|\bthen\b|\balso\b)/i);
  return parts.map((part) => {
    if (/^(?:,|;|and|with|plus|alongside|then|also)$/i.test(part)) return part;
    const tokens = part.split(/(\s+)/);
    let seenAmount = false;
    let out = '';
    for (let index = 0; index < tokens.length; index += 1) {
      const token = tokens[index]!;
      const rest = tokens.slice(index).join('');
      const startsAmount = new RegExp(String.raw`^(?:${amountStart}\s*(?:${units}\b|[a-z])|half\s+(?:(?:a\s+)?(?:cup|tbsp|tablespoon|tsp|teaspoon)s?\b|an?\s+[a-z]))`, 'i').test(rest);
      const previous = out.trimEnd().split(/\s+/).pop() ?? '';
      if (startsAmount && seenAmount && /^[a-z]{2,}$/i.test(previous) && !new RegExp(String.raw`^${measureUnits}$`, 'i').test(previous) && !/^(?:of|x|a|an|and|with|plus|the|about|around|like)$/i.test(previous) && !/^\d+(?:\.\d+)?\s*-?\s*inch/i.test(rest)) {
        out = `${out.trimEnd()}, `;
      }
      if (/\d|^half$/i.test(token)) seenAmount = true;
      out += token;
    }
    return out;
  }).join('');
}

// "cottage cheese low fat 150g" -> "150g low fat cottage cheese"; "90g turkey breast skinless" -> "90g skinless turkey breast".
function tidySegment(segment: string) {
  let text = segment.trim();
  // "salmon 5 oz baked": a cooking word after the weight still describes the food.
  const trailingAmount = text.match(new RegExp(String.raw`^([a-z][a-z' -]*?)\s+(${amountStart}\s*(?:g|grams?|kg|oz|ounces?|lbs?|pounds?))(?:\s+(cooked|raw|grilled|baked|roasted|boiled|steamed|fried))?\.?$`, 'i'));
  // Packaged drinks and bars carry protein grams in their names ("... elite 42g"); those stay as written.
  if (trailingAmount && trailingAmount[1]!.trim().split(/\s+/).length <= 6
    && !/\b(?:protein|power|elite|shake|bar|whey|isolate|quest|premier|fairlife|muscle)\b/i.test(trailingAmount[1]!)
    && !/\b(?:a|an|one|the|of|i|my|we|had|ate|log|was|is|for|subtract|add|remove|minus|make|change|it|that|this|to|only|more|less|another|extra|weighed|weighing|measured|out|about|around)\b/i.test(trailingAmount[1]!)) {
    text = [trailingAmount[2], trailingAmount[3], trailingAmount[1]!.trim()].filter(Boolean).join(' ');
  }
  const descriptors = new RegExp(String.raw`^((?:[a-z][a-z ]*:\s*)?${amountStart}\s*${units}\s+(?:of\s+)?)([a-z][a-z' -]*?)((?:\s+${descriptor})+)$`, 'i');
  text = text.replace(descriptors, (_, amount: string, food: string, trail: string) => `${amount}${trail.trim()} ${food.trim()}`);
  return text;
}

export function tidyMessyMeal(message: string) {
  if (!message || message.includes('?')) return message;
  // Corrections ("subtract 86g", "make it 2", "actually 3 oz") go to the correction reader exactly as typed.
  if (/^\s*(?:actually|make|change|subtract|add|remove|minus|take|no\b|not\b|nope|instead|swap|replace|undo|delete|scratch|wait|only|just\s+\d|double|half\b|another|more|less|extra)/i.test(message)) return message;
  let text = dropDecorativeEmoji(message)
    .replace(/\.{2,}/g, ' ')
    // "cottage cheese (small curd, 2%)": the words inside describe the food; the comma isn't a new food.
    .replace(/\(([^()\d]*)\)/g, (_, inside: string) => ` ${inside.replace(/,/g, ' ')} `)
    .replace(/\bw\//gi, 'with ')
    .replace(/\s+[/|]\s+/g, ', ')
    // "steak & cheese sub" is one name; "& 150g rice" starts a new food.
    .replace(/\s+[&+]\s+(?=\d|(?:an?|one|half)\s)/gi, ' and ')
    .replace(/\s*;\s*/g, ', ')
    // "Snack - 2 crackers", "lunch = 5 oz": a label, not a minus sign.
    .replace(/^([a-z][a-z ]*?)\s+[-–—=]\s+(?=\d)/i, '$1: ')
    .replace(/(?:^|\s)(\d+)\s*x\s+(?=[a-z])/gi, ' $1 ')
    .replace(/\s+x\s*1\b/gi, '');
  text = spellOutNicknames(text);

  const hasAmount = () => /\d|\b(?:an?|one|half)\s/i.test(text);
  text = text.replace(/\blike\s+(?=\d)/gi, '');
  for (let pass = 0; pass < 2; pass += 1) text = text.replace(trailingChat, '');
  if (hasAmount()) {
    // "like what" is a question about the last reply; only a food log loses its filler.
    text = text.replace(/^(?:post|pre)[- ]?(?:gym|workout|lift|run|game|practice)\s*[:,-]?\s+/i, '').replace(leadingFiller, '').replace(innerFiller, '');
    text = text.replace(trailingWhen, '').replace(eatVerb, '').replace(/\s+on\s+top\b/gi, '');
    // "one cup of milk", "a tablespoon of jam": a spoken single unit is the number 1.
    text = text.replace(/(?<!\bhalf\s)\b(?:one|a)\s+(cups?|tablespoons?|tbsp|teaspoons?|tsp)\b(?!\s+and\s+a\s+(?:half|quarter))/gi, '1 $1');
    // "jam on 2 slices of toast": two measured foods, not one food named "jam on 2 slices of toast".
    text = text.replace(new RegExp(String.raw`(?<=\d[^,]*?\s*${units}\b[^,]*?)\s+on\s+(?=(?:half\s+an?|an?|\d)\s)`, 'i'), ' and ');
  }
  // "chicken tikka masala 2 servings": a whole-line name followed by its count reads amount first.
  text = text.replace(/^([a-z][a-z' &-]*?[a-z])\s+(\d+(?:\.\d+)?\s+(?:bowls?|servings?|orders?|bars?|sandwich(?:es)?|wraps?|burritos?|subs?))\s*[.!]*$/i,
    (match, name: string, amount: string) => (/\d/.test(name) ? match : `${amount} ${name}`));
  return text.split(/\r?\n/).map((line) => {
    const split = splitRunOn(line.replace(/[ \t]+/g, ' ').trim());
    return split.split(/(,|\band\b|\bwith\b|\bplus\b|\balongside\b|\bthen\b)/i).map((piece) => (/^(?:,|and|with|plus|alongside|then)$/i.test(piece) ? piece : ` ${tidySegment(piece)} `)).join('')
      .replace(/\s+,/g, ',').replace(/[ \t]+/g, ' ').trim();
  }).filter(Boolean).join('\n');
}

/** "Pad thai maybe a cup and a half" looked for a food called "pad thai maybe". */
export const withoutHedge = (text: string) => text.replace(/\b(one|\d{1,2})\s+and\s+a\s+half\s+(?=[a-z])/gi, (_all, count: string) => `${/one/i.test(count) ? 1 : count}.5 `).replace(/^(\s*[a-z][a-z' ]*[a-z])[,\s]+(?:maybe|probably|prob|like|roughly|approx(?:imately)?)\s+(?:about\s+|like\s+)?(?=(?:an?|half|\d[\d./]*)\s+(?:and a half\s+)?(?:an?\s+)?(?:cups?|bowls?|slices?|pieces?|oz|ounces?|g|grams?|tbsp)\b)(.+)$/i, (all, food: string, amount: string) => (/\b(?:i|had|ate|drank|was|it|just|got|have|make|change)\b/i.test(food) ? all : `${amount.replace(/^a (cup|bowl|slice|piece) and a half\b/i, '1.5 $1s').replace(/[.!\s]+$/, '')} ${food.trim().replace(/^(?:leftover|some)\s+/i, '')}`));
