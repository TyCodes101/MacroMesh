/**
 * Amounts people write in ways the readers behind this don't know ("1,000 g", "2 x 100g", "1 lb 4 oz",
 * "three quarters of a cup"), rewritten as one plain number and unit. The foods stay as typed.
 */
const words: Record<string, string> = { a: '1', an: '1', one: '1', two: '2', three: '3', four: '4' };
const parts: Record<string, string> = { half: '2', third: '3', thirds: '3', quarter: '4', quarters: '4', fourth: '4', fourths: '4' };
const inTeaspoons: Record<string, number> = { cup: 48, tbsp: 3, tablespoon: 3, tsp: 1, teaspoon: 1 };
const short = (value: number) => String(Math.round(value * 100) / 100);

const tens: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const ones = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const unitWord = String.raw`(?:g|grams?|kg|oz|ounces?|lbs?|pounds?|ml|cups?|tbsp|tsp)`;

// "Two sips", "a few bites", "3 bites".
const mouthfuls = String.raw`\b(an?|one|two|three|four|five|six|a\s+couple(?:\s+of)?|a\s+few|a\s+tiny|a\s+small|a\s+big|\d{1,2})\s+`;
const someone = String.raw`(?:(?:my|the|his|her|their|someone(?:'?s)?)\s+)?(?:(?:wife|husband|kid|friend|mom|dad|brother|sister|son|daughter|roommate|girlfriend|boyfriend|partner|coworker|gf|bf)'?s'?\s+)?`;
const mouthfulCount = (count: string) => { const text = count.toLowerCase().trim(); return /couple/.test(text) ? 2 : /few/.test(text) ? 3 : Number(words[text] ?? (/^\d/.test(text) ? text : ones.indexOf(text) > 0 ? ones.indexOf(text) : 1)); };

export function plainNumbers(message: string) {
  return message
    // "A sip of my friend's milkshake" was a whole cup, and "3 bites of cheesecake" most of a slice.
    // A sip is about an ounce. A bite is 12 to 15 g (Mattfeld 2017, cafeteria meals of 271 people).
    .replace(new RegExp(`${mouthfuls}sips?\\s+(?:of|from)\\s+${someone}(?=[a-z])`, 'gi'), (_all, count: string) => `${mouthfulCount(count)} fl oz `)
    .replace(new RegExp(`${mouthfuls}(?:bites?|bitefuls?|mouthfuls?|forkfuls?)\\s+(?:of|from)\\s+${someone}(?=[a-z])`, 'gi'), (_all, count: string) => `${mouthfulCount(count) * 15} g `)
    .replace(/\b(spoon(?:ful)?s?|scoops?|tbsp|cups?|side|bit) of mash\b(?!\s*ed)/gi, '$1 of mashed potatoes')
    // "Oatmeal half cup dry" was half a cup of cooked oatmeal.
    .replace(/\b(?:oat ?meal|(?:rolled |quick |old fashioned )?oats)[,\s]+((?:an?|half(?: an?)?|1\/[234]|3\/4|\d+(?:\.\d+)?)\s*(?:cups?|g|grams?|oz))[,\s]+(?:dry|uncooked)\b/gi, '$1 dry oats')
    .replace(/\b(\d+(?:\.\d+)?|hundred)\s*gramm?es?\b/gi, '$1 grams')
    .replace(/\b(an?|one|two|three|four|five|six|seven|eight|nine)\s+hundred(?:\s+(?:and\s+)?(fifty))?(?=\s+(?:g|grams?|ml|calories|cals?)\b)/gi, (_all, count: string, half?: string) => String((/^an?$/i.test(count) ? 1 : ones.indexOf(count.toLowerCase())) * 100 + (half ? 50 : 0)))
    .replace(new RegExp(`\\b(${Object.keys(tens).join('|')})(?:[\\s-]+(${ones.slice(1).join('|')}))?(?=\\s+[a-z])`, 'gi'), (_all, ten: string, one?: string) => String(tens[ten.toLowerCase()]! + (one ? ones.indexOf(one.toLowerCase()) : 0)))
    // "Burrito bowl at home: 4oz chicken, 1 cup rice" made the title and the chicken one food with no calories.
    .replace(/^\s*(?![^:]*\b(?:breakfast|lunch|dinner|supper|snacks?|brunch|today|yesterday|morning|night|change|make|add|remove|label|calories|protein)\b)(?=[^:]*\b(?:bowl|plate|salad|smoothie|shake|wrap|sandwich|burrito|homemade|at home)\b)[a-z][a-z' ]{3,50}:\s*(?=\d[^,\n]*[a-z][^,\n]*,\s*\S)/i, '')
    // "Idk maybe a cup of chili" logged "Idk maybe a cup" as a second food.
    .replace(/^\s*(?:(?:idk|i dunno|i don'?t know|not sure)[\s,]+)+(?:(?:maybe|probably|like|about|i think)[\s,]+)+/i, '')
    // "About a cup and a half of chili" was one cup, or a food called "half of chili".
    .replace(/\ba (cup|bowl|slice|glass|can|bottle|serving) and a half\b/gi, (_all, unit: string) => `1.5 ${unit}s`)
    // "Chicken wings, 6" was ten wings, the usual order, and a stray 6.
    .replace(/^(\s*(?:i (?:had|ate) )?)((?:[a-z']+ ){0,3}[a-z']{3,}s), ?(\d{1,2})(?:,(?=\s*(?:with|w\/?)\s))?(?=\s*(?:$|[,.](?!\d)|(?:with|and(?!\s+(?:an?\s+)?half)|w\/?)\s))/i, (all, before: string, food: string, count: string) => (/\b(?:make|change|add|remove|was|were|is|calories|cals|grams|carbs|minutes|hours|days|weeks|lbs|pounds|plus|minus|times)\b/i.test(food) ? all : `${before}${count} ${food}`))
    // "Cheerios w skim" lost the milk.
    .replace(/\b(cereal|cheerios|(?:corn |frosted |bran )?flakes|krispies|granola|raisin bran|oatmeal|chex|life|kix)\s+(?:w\/?|with)\s+(skim|1%|2%|whole|oat|almond|soy)(?=\s*(?:$|[,.]))/gi, '$1 with $2 milk')
    // "1 / 2 cup" was read as 2 cups, and "3oz.chicken" as a food called ".chicken".
    .replace(/(?<![\d./]\s*)\b([1-7])\s+\/\s+([2-8])(?=\s+[a-z])/gi, (all, top: string, bottom: string) => (Number(top) < Number(bottom) ? `${top}/${bottom}` : all))
    .replace(new RegExp(`(\\d\\s*${unitWord})\\.\\s*(?=[a-z])`, 'gi'), '$1 ')
    // A whole pizza is 8 slices. "1/2 a pizza" had been one slice.
    .replace(/\b(half|1\/2|quarter|1\/4|3\/4|three quarters)\s+(?:of\s+)?(?:an?\s+)?((?:(?!the\b|my\b|that\b|small\b|personal\b|mini\b|frozen\b|slices?\b|and\b|with\b)[a-z']+\s+){0,3})pizza\b/gi, (all, part: string, kind: string) => (/^half$/i.test(part) && /\b(?:medium|large|xl)\b/i.test(kind) ? all : `${/half|1\/2/i.test(part) ? 4 : /^(?:quarter|1\/4)$/i.test(part) ? 2 : 6} slices of ${kind.replace(/\b(?:medium|large)\s+/gi, '')}pizza`))
    .replace(/\b(an?|one|two|three|\d{1,2})\s+(?:heaping\s+|big\s+)?spoon(?:ful)?s?\s+of\s+(sugar|honey|salt)?/gi, (_all, count: string, small?: string) => `${words[count.toLowerCase()] ?? count} ${small && !/honey/i.test(small) ? 'tsp' : 'tbsp'} of ${small ?? ''}`)
    .replace(/\b(?:a|one)\s+(?:wedge|chunk|hunk|slab)\s+of\s+(?=(?:[a-z]+\s+)?cheese\b(?!\s*cake|[^,]*\d))/gi, '1 oz of ')
    .replace(/\ba\s+(?:short\s+)?stack\s+of\s+(?=(?:[a-z]+\s+)?pancakes\b)/gi, '3 ')
    .replace(/\b(an?|one|two|three|\d{1,2})\s+cloves?\s+of\s+garlic\b/gi, (_all, count: string) => `${words[count.toLowerCase()] ?? count} garlic cloves`)
    // "1,000 g" was read as nothing and logged one cup.
    .replace(/(?<![\d.,])(\d{1,3}),(\d{3})(?=\s*(?:g|grams?|mg|ml|k?cals?|calories)\b)/gi, '$1$2')
    .replace(/\b(?:(an?|one|two|three)\s+)?(half|thirds?|quarters?|fourths?)\s+of\s+(?:an?|one)\s+(cup|tablespoon|tbsp|teaspoon|tsp|pound|lb)\b/gi, (_all, count: string | undefined, part: string, unit: string) => `${words[count?.toLowerCase() ?? 'a']}/${parts[part.toLowerCase()]} ${unit}`)
    // "2 x 100g chicken" is 200 g. "2 x chicken" is only a count.
    .replace(/(?<![\d.])(\d{1,2})\s*[x×]\s*(\d+(?:\.\d+)?)\s*(g|grams?|oz|ounces?|ml)\b/gi, (_all, count: string, size: string, unit: string) => `${short(Number(count) * Number(size))} ${unit}`)
    .replace(/(?<![\d.])(\d{1,2})\s*(?:lbs?|pounds?)\s*(?:and\s+)?(\d{1,2}(?:\.\d+)?)\s*(?:oz|ounces?)\b/gi, (_all, pounds: string, ounces: string) => `${short(Number(pounds) * 16 + Number(ounces))} oz`)
    .replace(/(?<![\d./])(\d+(?:\.\d+)?)\s*(cup|tbsp|tablespoon)s?\s*(?:\+|plus|and)\s*(?:an?|(\d+(?:\.\d+)?))\s*(tbsp|tablespoon|tsp|teaspoon)s?\b/gi, (_all, big: string, bigUnit: string, small: string | undefined, smallUnit: string) => {
      const teaspoons = Number(big) * inTeaspoons[bigUnit.toLowerCase()]! + Number(small ?? 1) * inTeaspoons[smallUnit.toLowerCase()]!;
      return bigUnit.toLowerCase() === 'cup' ? `${short(teaspoons / 48)} cups` : `${short(teaspoons / 3)} tbsp`;
    })
    .replace(/(?<![\d./])(?!1 lit(?:er|re) (?:of )?(?:coke|coca|cola|pepsi|sprite|fanta|soda)\b)(\d*\.?\d+)\s*(?:l|lit(?:er|re)s?)\b/gi, (_all, litres: string) => `${short(Number(litres) * 1000)} ml`)
    .replace(/\b(?:(half)(?:\s+an?)?|(an?|one|two|\d(?:\.\d+)?))\s+gallons?\b/gi, (_all, half: string | undefined, count: string) => `${short((half ? 0.5 : Number(words[count.toLowerCase()] ?? count)) * 128)} fl oz`)
    // "Bud Light x 6" was one can.
    .replace(/(^|,\s*|\band\s+)(?:i (?:had|drank|ate) )?([a-z][a-z' ]*[a-z])\s+x\s*(\d{1,2})(?=\s*(?:$|[,.!]|and\b))/gi, '$1$3 $2')
    // "2 waters" and "a glass of water" found "Oatmeal, cooked with water".
    .replace(/\b(an?|one|two|three|\d{1,2})\s+(?:(?:big |tall |large )?glass(?:es)?\s+of\s+(?:ice |cold |tap )?water|waters)\b(?!\s*melon)/gi, (_all, count: string) => `${words[count.toLowerCase()] ?? count} cups of water`)
    // A splash in coffee is about two spoons. It had been logged as a cup.
    .replace(/\b(?:an?|one)\s+(?:splash|dash|drizzle|dollop)\s+of\s+(?=(?:[a-z0-9%]+\s+)?(?:milk|cream|creamer|half and half)\b)/gi, '2 tbsp ')
    .replace(/\bstrips? of (?=(?:[a-z]+ )?bacon\b)/gi, (strip) => (/^strips/i.test(strip) ? 'slices of ' : 'slice of '))
    // "One sugar" in a drink is a spoonful.
    .replace(/\b(an?|one|two|three|four|[1-9])\s+sugars?(?=\s*(?:$|[.,!]|and\b|in\b))/gi, (_all, count: string) => `${words[count.toLowerCase()] ?? count} tsp sugar`)
    .replace(/^(\s*(?:i had |had )?(?:(?:an?|my|one) )?(?:cup of )?(?:(?:hot|iced|small|medium|large) )*(?:coffee|cold brew|tea) with (?:cream|milk|\S+ milk)) (?:and|&) sugar(?=\s*[.!]*$)/i, '$1 and 1 tsp sugar')
    .replace(/^(\s*(?:(?:add|and|plus|with|also)\s+)?)(?:some\s+)?(cream|milk) (?:and|&) (?:(\d) tsp )?sugar(?=\s*[.!]*$)/i, (_all, lead: string, dairy: string, spoons?: string) => `${lead}2 tbsp ${dairy} and ${spoons ?? 1} tsp sugar`)
    .replace(/\b(?:a\s+)?couple\s+(?:of\s+)?(?=[a-z]{3,})(?!hours?\b|days?\b|minutes?\b|times\b|more\b|weeks?\b)/gi, '2 ');
}

/** "Latte with oat milk" is one drink. Read as two, it was a dairy latte and a cup of oat milk. */
export const milkInItsDrink = (message: string) => message.replace(/\b((?:iced\s+)?(?:latte|cappuccino|mocha))\s+with\s+(oat|almond|soy|coconut)\s*milk\b/gi, '$2 milk $1');
