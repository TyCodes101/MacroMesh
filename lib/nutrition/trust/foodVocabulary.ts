import { getCatalogFoods } from '@/lib/nutrition/catalog';
import { brandLexicon, normalizeBrandText } from '@/lib/nutrition/trust/brandLexicon';

/**
 * Spelling and slang correction for Food Search, against a vocabulary of food words: the verified
 * catalog's names and aliases, the brand lexicon, and common foods. A word is corrected only when it
 * isn't already a vocabulary word and exactly one vocabulary word is closest ("spagetti" ->
 * spaghetti, "samon" -> salmon, "brocoli" -> broccoli).
 */
const commonFoods = `
apple apples applesauce apricot artichoke arugula asparagus avocado bacon bagel baguette banana bananas
barbecue barley basil bean beans beef beer beet berries biscuit biscuits blackberries blueberries bologna
bratwurst bread breadsticks breakfast brisket broccoli brownie brownies brussels burger burrito burritos
butter buttermilk cabbage caesar cake calamari cantaloupe caramel carrot carrots cashews casserole
cauliflower celery cereal cheddar cheese cheeseburger cheesecake cherries chicken chickpeas chili chips
chocolate chorizo chowder cinnamon clams coconut coffee coleslaw cookie cookies corn cornbread couscous
crab crackers cranberries cream creamer croissant croutons cucumber cupcake curry custard dates donut
donuts doughnut dressing dumplings edamame eggplant eggs egg enchilada enchiladas espresso fajita fajitas
falafel fettuccine fish flatbread fries frosting fruit garlic gelato gnocchi granola grapefruit grapes
gravy guacamole gumbo gyro halibut ham hamburger hashbrown hashbrowns hazelnut hummus jalapeno jambalaya
jelly jerky juice kale ketchup kielbasa kiwi lasagna latte lemonade lemon lentils lettuce lime linguine
lobster macaroni mango margarita marinara mayonnaise meatballs meatloaf melon milk milkshake muffin
mushrooms mustard nachos noodles nuggets oatmeal oats olive olives omelet omelette onion onions orange
pancake pancakes papaya parmesan pasta peach peaches peanut peanuts pear pears peas pecan pepperoni
peppers pesto pickle pickles pie pineapple pistachio pita pizza plantain popcorn pork potato potatoes
pretzel pretzels prosciutto protein pudding pumpkin quesadilla quesadillas quiche quinoa raisins ramen
ranch raspberries ravioli rice risotto salad salami salmon salsa sandwich sardines sausage scallops
scrambled shrimp smoothie soda sorbet soup sourdough spaghetti spinach squash steak stew strawberries
strawberry sushi syrup taco tacos tamale tangerine tea teriyaki tilapia toast tofu tomato tomatoes
tortilla tortillas tuna turkey vanilla vegetables waffle waffles walnuts watermelon wings wrap yogurt
zucchini sandwich sandwiches burrito bowl breakfast
frappuccino frappe macchiato mocha cappuccino americano frosty mcflurry sundae shake parfait
ricotta mozzarella feta brie gouda provolone kefir skyr figs fig matzo matzah tempeh bulgur farro polenta jackfruit
breadfruit tamarind yucca cassava taro okra kimchi sauerkraut wrap wraps sub subs hoagie biscuit croissant danish scone
biscotti uncrustable uncrustables poptart churro empanada samosa pierogi gyoza wonton bao
`;

/** Slang and shorthand that no edit distance finds. */
const slang: Record<string, string> = {
  za: 'pizza',
  'choc milk': 'chocolate milk',
  choc: 'chocolate',
  avo: 'avocado',
  boba: 'bubble tea',
  nugs: 'nuggets',
  nuggies: 'nuggets',
  chkn: 'chicken',
  brekfast: 'breakfast',
  sammich: 'sandwich',
  sammy: 'sandwich',
  quesadila: 'quesadilla',
  guac: 'guacamole',
  marg: 'margarita',
  frapp: 'frappuccino',
  frappe: 'frappuccino',
};

let vocabulary: Set<string> | null = null;

function words(text: string) {
  return normalizeBrandText(text).trim().split(' ').filter((word) => word.length > 1);
}

function getVocabulary() {
  if (vocabulary) return vocabulary;
  const all = new Set(words(commonFoods));
  for (const food of getCatalogFoods()) {
    for (const word of words([food.canonicalName, food.brand ?? '', ...food.aliases].join(' '))) all.add(word);
  }
  for (const entry of brandLexicon) {
    for (const word of words([entry.canonical, ...entry.aliases].join(' '))) all.add(word);
  }
  vocabulary = all;
  return all;
}

/** Every catalog, brand and common food word. */
export const foodVocabularyWords = (): ReadonlySet<string> => getVocabulary();
/** The common foods a misspelled word can be read as. */
export const spellingTargets = () => [...words(commonFoods), ...words(descriptors)];

function editDistance(a: string, b: string, limit: number) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let best = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j]! + 1, current[j - 1]! + 1, previous[j - 1]! + cost);
      best = Math.min(best, current[j]!);
    }
    if (best > limit) return limit + 1;
    previous = current;
  }
  return previous[b.length]!;
}

const foodSlotCue = /^(?:\d+(?:\.\d+)?|w|w\/|with|and|n|plus|of|some|cups?|tbsp|tsp|oz|slices?|pieces?|scoops?)$/i;

/**
 * The two typos people make most: a dropped letter ("buter", "brocoli", "chese") and two swapped letters
 * ("cheeese" aside). A changed letter is not counted: "paste" is a real word, not "pasta". A dropped
 * plural ending is not a typo either ("breadstick").
 */
function droppedOrSwappedLetter(word: string, candidate: string) {
  if (candidate.length === word.length + 1) {
    if (candidate === `${word}s`) return false;
    for (let index = 0; index < candidate.length; index += 1) {
      if (candidate.slice(0, index) + candidate.slice(index + 1) === word) return true;
    }
    return false;
  }
  if (candidate.length !== word.length || candidate === word) return false;
  const diff = [...word].flatMap((letter, index) => (letter === candidate[index] ? [] : [index]));
  return diff.length === 2 && diff[1] === diff[0]! + 1 && word[diff[0]!] === candidate[diff[1]!] && word[diff[1]!] === candidate[diff[0]!];
}

/**
 * Misspelled food words in a logged meal ("toast w buter"), fixed before anything reads the meal, so
 * the food is not silently dropped. Deliberately narrow: only a word of five or more letters that sits
 * where a food goes (after an amount, a unit, "with", "w", "and" or "of"), is not a known food or brand
 * word, and is one dropped or swapped letter from exactly one common food word. Other text is left exactly as written.
 */
export function correctMealFoodTypos(text: string): string {
  const vocab = getVocabulary();
  commonFoodSet ??= new Set(words(commonFoods));
  const tokens = text.split(/(\s+)/);
  let previous = '';
  return tokens.map((token) => {
    if (/^\s+$/.test(token)) return token;
    const cue = previous;
    previous = token;
    const parts = token.match(/^([A-Za-z]{5,})([.,;:!]*)$/);
    if (!parts || !foodSlotCue.test(cue)) return token;
    const word = parts[1]!.toLowerCase();
    if (vocab.has(word) || vocab.has(word.replace(/s$/, '')) || isFoodWord(word)) return token;
    const matches = [...commonFoodSet!].filter((candidate) => droppedOrSwappedLetter(word, candidate));
    if (matches.length !== 1) return token;
    previous = matches[0]!;
    return `${matches[0]}${parts[2]}`;
  }).join('');
}

/** Returns the corrected query, or null when nothing needed fixing. */
export function correctFoodQuery(query: string, realWords?: ReadonlySet<string>): string | null {
  const vocab = getVocabulary();
  let text = normalizeBrandText(query).trim();
  let changed = false;
  for (const [from, to] of Object.entries(slang).sort((left, right) => right[0].length - left[0].length)) {
    const pattern = new RegExp(`(^| )${from}( |$)`, 'g');
    if (pattern.test(text)) {
      text = text.replace(pattern, `$1${to}$2`);
      changed = true;
    }
  }
  const corrected = text.split(' ').map((word) => {
    // A word that appears in a real product ("Silk", "Milka", "Malk") is a name, not a typo of "milk".
    if (word.length < 4 || /\d/.test(word) || vocab.has(word) || vocab.has(word.replace(/s$/, '')) || realWords?.has(word)) return word;
    const limit = word.length >= 8 ? 2 : 1;
    let best: string | null = null;
    let bestDistance = limit + 1;
    let tie = false;
    for (const candidate of vocab) {
      if (candidate.length < 4) continue;
      const distance = editDistance(word, candidate, limit);
      if (distance < bestDistance) {
        best = candidate;
        bestDistance = distance;
        tie = false;
      } else if (distance === bestDistance && candidate !== best) {
        tie = true;
      }
    }
    if (!best || bestDistance > limit || tie) return word;
    changed = true;
    return best;
  });
  return changed ? corrected.join(' ') : null;
}

/** Words that describe a food rather than name a brand or product line. */
const descriptors = `
organic natural unsweetened sweetened salted unsalted lightly sea salt low fat free reduced sodium sugar
zero diet light lite whole grain grains wheat white brown dark creamy crunchy smooth chunky plain greek
style frozen fresh raw roasted toasted grilled fried baked steamed boiled cooked uncooked dried pure
unfiltered pasture raised cage grade large medium small jumbo extra virgin spicy mild hot sweet sour honey
red green yellow black blue mini minis bites bite cups cup slices slice sliced shredded chopped mixed mix
blend variety double triple deluxe supreme classic original traditional homestyle homemade instant quick
cut steel rolled thin thick crust stuffed filled covered coated flavored flavor flavour cheddar mozzarella
swiss american provolone pepper jack sauce dip spread bar bars drink shake snack snacks protein chewy
crispy crisps cracker sticks stick nut nuts almond almonds cashew seeds seed flax chia oat sesame
energy sparkling water iced cold brew decaf vanilla caramel mocha fudge cookie dough peanut butter jelly
chip chips tortilla corn meal flour sugar cane turbinado maple apple cherry berry mint lemon lime
grape fruit vegetable veggie beef pork turkey chicken bean beans rice pasta noodle noodles soup stock
broth lean ground skinless boneless breast thigh wing wings fillet filet strips tenders patty patties
sliced deli smoked cured uncured hickory mesquite barbecue bbq buffalo ranch honey mustard garlic herb
italian mexican asian thai japanese chinese indian french vanilla bean family size party pack value
`;
const units = `oz fl ml liter litre g gram grams kg lb lbs pound cup cups tbsp tsp tablespoon teaspoon serving
servings piece pieces can cans bottle bottles bag bags box boxes packet packets pack packs count ct each item items pc pcs`;

const unitWords = new Set(units.split(/\s+/).filter(Boolean));
let foodWordSet: Set<string> | null = null;

function getFoodWords() {
  if (foodWordSet) return foodWordSet;
  const all = new Set([...words(commonFoods), ...words(descriptors), ...words(units)]);
  // Generic catalog foods only: a branded record's words are product names, not food words.
  for (const food of getCatalogFoods()) {
    if (food.brand) continue;
    for (const word of words([food.canonicalName, ...food.aliases].join(' '))) all.add(word);
  }
  foodWordSet = all;
  return all;
}

let commonFoodSet: Set<string> | null = null;

/** True when a word is one of the common food words ("cookie", "corn", "beans"), descriptors that are foods included. */
export function isCommonFoodWord(word: string) {
  commonFoodSet ??= new Set(words(commonFoods));
  const root = word.length > 3 ? word.replace(/(?:es|s)$/, '') : word;
  return [word, root, word.replace(/s$/, '')].some((form) => commonFoodSet!.has(form));
}

let foodNounSet: Set<string> | null = null;

/** True when a word names a kind of food on its own ("frappuccino", "salad"), not a description, amount or brand. */
export function isFoodNoun(word: string) {
  if (!foodNounSet) {
    const notNouns = new Set([...words(descriptors), ...words(units)]);
    foodNounSet = new Set([...getFoodWords()].filter((entry) => !notNouns.has(entry)));
  }
  const root = word.length > 3 ? word.replace(/(?:es|s)$/, '') : word;
  return [word, root, word.replace(/s$/, '')].some((form) => foodNounSet!.has(form));
}

/** True when a word names a kind of food, a description or an amount, not a brand. */
export function isFoodWord(word: string) {
  const foods = getFoodWords();
  const root = word.length > 3 ? word.replace(/(?:es|s)$/, '') : word;
  return foods.has(word) || foods.has(root) || foods.has(word.replace(/s$/, ''));
}

/**
 * The words in a query that look like a brand or product name: not food words, amounts or fillers,
 * and not a typo of a food word ("chiken"). "365 peanut butter" -> ["365"], "Galil rice cakes" ->
 * ["galil"], "Fit & Active rice cakes" -> ["fit", "active"].
 */
export function namedWordsInQuery(query: string, realWords?: ReadonlySet<string>): string[] {
  const tokens = normalizeBrandText(query).trim().split(' ').filter(Boolean);
  return tokens.filter((word, index) => {
    if (/^\d+(?:\.\d+)?$/.test(word)) {
      // "365" or "7" alone can be a product name; a count or weight is followed by a unit or is small.
      const next = tokens[index + 1] ?? '';
      return word.length >= 3 && !unitWords.has(next) && !/^(?:calorie|calories|kcal|cal|mg|percent)$/.test(next);
    }
    // "peanut butter cup" and "fruit cup" end in a food, not an amount: "1 cup" or "a cup of" is an amount.
    if ((word === 'cup' || word === 'cups') && index === tokens.length - 1 && index > 0
      && !/^(?:\d+(?:\.\d+)?|a|one|two|three|half|1\/2)$/.test(tokens[index - 1]!)) return true;
    if (word.length < 2 || isFoodWord(word)) return false;
    if (['and', 'with', 'the', 'of', 'in', 'for', 'one', 'my', 'some', 'by', 'to', 'on', 'or', 'no', 'not', 'without'].includes(word)) return false;
    const corrected = correctFoodQuery(word, realWords);
    // "nutter butter": a "typo" of a word the person also typed correctly is a name, not a typo.
    if (corrected && corrected.split(' ').some((part) => part !== word && tokens.includes(part))) return true;
    if (corrected && corrected.split(' ').every((part) => isFoodWord(part))) return false;
    return true;
  });
}

export function normalizeKnownFoodTypos(text: string) {
  return text
    .replace(/\bcotaage\b/g, 'cottage')
    .replace(/\bcotage\b/g, 'cottage')
    .replace(/\bcottagee\b/g, 'cottage')
    .replace(/\bburgre\b/g, 'burger')
    .replace(/\bsald\b/g, 'salad')
    .replace(/\bfris\b/g, 'fries')
    .replace(/\bpiza\b/g, 'pizza')
    .replace(/\bshaake\b/g, 'shake')
    .replace(/\bchis\b/g, 'chips')
    .replace(/\bsuub\b/g, 'sub')
    .replace(/\bpasa\b/g, 'pasta')
    .replace(/\bchkn\b/g, 'chicken')
    .replace(/\bchikn\b/g, 'chicken')
    .replace(/\b(\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten)\s+strips?\s+of\s+(turkey\s+)?bacon\b/g, (_m, n, t) => `${n} slice${/^(?:1|a|an|one)$/.test(n) ? '' : 's'} of ${t ?? ''}bacon`)
    .replace(/\b(?:chic|chik|chik?k)\s+fil+\s+a\b/g, 'chick fil a')
    .replace(/\b(?:chicfila|chikfila|chickfilla)\b/g, 'chickfila')
    .replace(/\bsandwhich\b/g, 'sandwich')
    .replace(/\bsandwhiches\b/g, 'sandwiches')
    .replace(/\bceasers\b/g, 'caesars')
    .replace(/\bcaesers\b/g, 'caesars')
    .replace(/\bdiet\s+cooe\b/g, 'diet coke')
    .replace(/\bcheeots\b/g, 'cheetos')
    .replace(/\bcheetoos\b/g, 'cheetos')
    .replace(/\bdoritoos\b/g, 'doritos')
    .replace(/\blaays\b/g, 'lays')
    .replace(/\bpop\s+tats\b/g, 'pop tarts')
    .replace(/\bcoe\b/g, 'coke')
    .replace(/\bpeepsi\b/g, 'pepsi')
    .replace(/\bgaotrade\b/g, 'gatorade')
    .replace(/\bre\s+dbull\b/g, 'red bull')
    .replace(/\bclfi\b/g, 'clif')
    .replace(/\bkidn\b/g, 'kind')
    .replace(/\bgoldfsih\b/g, 'goldfish')
    .replace(/\bcheezi\s*t\b/g, 'cheez it')
    .replace(/\bnuggest\b/g, 'nuggets');
}

// Explicit dish types must survive matching, including the second word of a compound.
export function dishWords(text: string) {
  return normalizeKnownFoodTypos(text).toLowerCase()
    .match(/\b(?:salads?|bowls?|wraps?|burritos?|sandwich(?:es)?|nuggets?|strips?|combos?|kids|single|double|triple|breakfast|tacos?|burgers?|wings?|tenders?)\b/g)
    ?.map(word => word.replace(/ches$/, 'ch').replace(/s$/, '')) ?? [];
}

/** Phrases where "and" or "with" joins one food, not two. */
export const oneFood = /\b(?:cookies? (?:and|n) cream|mac(?:aroni)? and cheese|(?:sweet|hot) and sour|(?:bean|beef|rice|chicken|ham|egg|broccoli|potato|spinach|bacon)s? and cheese (?:burritos?|quesadillas?|pupusas?|empanadas?|tamales?|enchiladas?|pierog(?:i|ies)|soup|omelett?es?|hot pockets?)|salt and vinegar|peanut butter and jelly|pb and j|half and half|surf and turf|bread and butter pickles?|black and white|rock and roll)\b|\bpizzas? with\b/i;

/** Splits a message into foods without cutting "mac and cheese" in two. */
export function splitFoods(text: string, separator: RegExp) {
  return text.replace(new RegExp(oneFood.source, 'gi'), name => name.replace(/ and /gi, ' \u0001 ')).split(separator).map(part => part.replaceAll('\u0001', 'and'));
}
