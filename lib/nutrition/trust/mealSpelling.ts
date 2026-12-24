import nearWords from '@/data/words-near-foods.json';
import { edits } from '@/lib/nutrition/foodSpelling';
import { usdaNameWords, singular } from '@/lib/nutrition/usdaTable';
import { brandLexicon, normalizeBrandText } from './brandLexicon';
import { foodVocabularyWords, isFoodWord, spellingTargets } from './foodVocabulary';

/**
 * Thumb typos in a meal ("sandwhicxh", "brocolli", "mdconalds"), fixed before anything reads it. Otherwise the
 * reply asks "Did you mean yogurt?", quotes the typo back, or loses the food. A word changes only when it is not
 * a word at all, food or otherwise, and one food or brand is clearly the closest. "Bitter", "paste" and a brand
 * we have never heard of stay as typed.
 */

/** Everyday English words one or two letters from a food word. Taken from the SCOWL lists (npm wordlist-english, sizes 10 to 55). */
const realWords = new Set(nearWords);
/** Foods and brands people type that the common food list doesn't carry. */
const moreTargets = `cheetos doritos pringles alfredo bibimbap biryani bulgogi burgers carbonara cheeseburgers cheesesteak chowmein cookout elote
frosted hotdog hotdogs milkshakes mozzarella nutella nuggets omelette pancakes pastrami pepperoni protein samosas sausages
shawarma sliders tamales tenders tikka masala dumplings burritos brownies meatball strawberries blueberries spinach
cinnamon chicken cucumbers avocados smoothies yogurts gatorade eggs beers wine whiskey tequila vodka fried grilled
scrambled chipotle whopper mcchicken mcdouble mcdoubles mcnugget mcnuggets mcmuffin baconator butterburger mochi crema
congee pozole pierogies poutine croquetas injera paneer chutney jollof arroz pollo huevos carnitas barbacoa empanadas arepa
arepas elotes kombucha honeydew sirloin ribeye tenderloin rotisserie crunchwrap gordita chalupa blizzard shackburger lunchable
poke chorizo gnocchi prosciutto cottage overnight everything english hash glazed boiled pounder crunchy instant veggie
mashed loaded roast roasted pocket party handful string microwave trail gummy water glass bottle bowl container packet
tablespoon tablespoons teaspoon teaspoons calorie calories ounces cooked ground gluten drained leftover toasted whole
quarter dozen couple third cheerios kraft costco babybel sargento siggis kodiak ezekiel ferrero kellogg small medium large animal impossible beyond special skinny laughing shepherds scoops slices
pieces today breakfast lunch dinner yesterday morning french sticks soup sandwiches wedge supreme combo`.split(/\s+/);
/** Real foods one or two letters from another one. "Burrata" was read as burrito, "jello" as jelly and "macaron" as macaroni. */
const ownFoods = new Set(`altoids annies bangers bavette broccolini burrata calamansi chico croqueta croquetas danimals granita icee icees jello jellos
linguica lunchables macaron macarons pasteis spaghettios tamarindo timbits`.split(/\s+/));
/** Said all the time, and one letter from a food. */
const sayings = new Set(['dont', 'wont', 'cant', 'didnt', 'doesnt', 'isnt', 'wasnt', 'havent', 'shouldnt', 'couldnt', 'wouldnt', 'youre', 'theyre',
  'african', 'samoa', 'samoas', 'eggland', 'egglands', 'india', 'delhi', 'rico', 'cole', 'lyte', 'triscuit', 'triscuits', 'gonna', 'wanna', 'gotta', 'kinda', 'sorta', 'dunno', 'prob', 'probs', 'bruh', 'seattle', 'homie', 'alot', 'atleast', 'lets', 'thats', 'whats', 'macro', 'macros', 'sando', 'sammich',
  'bfast', 'lbs', 'tbsp', 'kcal', 'cals', 'huge', 'nvm', 'idek', 'lowkey', 'mommy', 'daddy', 'hubby']);

const KEYS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const position = new Map(KEYS.flatMap((row, y) => [...row].map((key, x) => [key, [x + y * 0.5, y] as const] as const)));
const VOWELS = /[aeiouy]/;

function easilySwapped(a: string, b: string) {
  if (VOWELS.test(a) && VOWELS.test(b)) return true;
  if (/^(?:ck|kc|sc|cs|sz|zs|sx|xs)$/.test(a + b)) return true;
  const [p, q] = [position.get(a), position.get(b)];
  return Boolean(p && q && Math.abs(p[0] - q[0]) <= 1.1 && Math.abs(p[1] - q[1]) <= 1);
}

/** Whether a slip of the thumb turns the target into this word, and how many slips it takes. */
function slips(word: string, target: string) {
  const limit = Math.min(word.length, target.length) >= 7 ? 2 : 1;
  if (Math.abs(word.length - target.length) > limit) return null;
  // The first letter is right, or swapped with the second.
  if (word[0] !== target[0] && !(word[0] === target[1] && word[1] === target[0])) return null;
  const count = edits(word, target);
  if (!count || count > limit) return null;
  if (word.length !== target.length) return count;
  const wrong = [...word].flatMap((letter, at) => (letter === target[at] ? [] : [at]));
  const swapped = wrong.length === 2 && wrong[1] === wrong[0]! + 1 && word[wrong[0]!] === target[wrong[1]!] && word[wrong[1]!] === target[wrong[0]!];
  // A changed letter only counts when it sits beside the right one or sounds like it.
  if (count === 1 && !swapped && !easilySwapped(word[wrong[0]!]!, target[wrong[0]!]!)) return null;
  return count;
}

let targets: { food: string[]; brand: string[] } | null = null;
function getTargets() {
  if (targets) return targets;
  const food = [...new Set([...spellingTargets(), ...moreTargets])].filter((word) => word.length >= 4);
  const nameWords = (name: string) => normalizeBrandText(name).trim().split(' ').filter((word) => word.length >= 5 && /^[a-z]+$/.test(word));
  // The brand list carries its own misspellings ("little ceasars"). Those are never what a typo is corrected to.
  const brand = [...new Set(brandLexicon.flatMap((entry) => {
    const own = nameWords(entry.canonical);
    return [...own, ...entry.aliases.flatMap(nameWords).filter((word) => !own.some((other) => other !== word && singular(other) !== singular(word) && edits(word, other) <= 2))];
  }))].filter((word) => word !== 'chris');
  targets = { food, brand };
  return targets;
}

export function targetWords() {
  const { food, brand } = getTargets();
  return [...food, ...brand];
}

let allTargets: Set<string> | null = null;
const getAllTargets = () => (allTargets ??= new Set(targetWords()));

function isKnown(word: string) {
  return foodVocabularyWords().has(word) || foodVocabularyWords().has(word.replace(/s$/, '')) || isFoodWord(word)
    || usdaNameWords().has(word) || usdaNameWords().has(singular(word)) || realWords.has(word) || sayings.has(word) || ownFoods.has(word) || getAllTargets().has(word);
}

function closestTarget(word: string, choices: string[]) {
  let best = 3;
  let found: string[] = [];
  for (const target of choices) {
    const count = slips(word, target);
    if (count === null || count > best) continue;
    if (count < best) found = [];
    best = count;
    found.push(target);
  }
  // "sandwhicxhes" is plural: of one food's two forms, keep the one with the same ending.
  if (found.length > 1 && new Set(found.map((target) => singular(target))).size === 1) {
    found = [found.find((target) => target.endsWith('s') === word.endsWith('s')) ?? found[0]!];
  }
  // "Cheetios" is as close to Cheerios as to Cheetos, so it stays for the reader to ask about.
  return found.length ? { target: found.length === 1 ? found[0]! : null, count: best } : null;
}

const remembered = new Map<string, string | null>();
function correction(word: string) {
  if (remembered.has(word)) return remembered.get(word)!;
  let fixed: string | null = null;
  if (!isKnown(word)) {
    const food = closestTarget(word, getTargets().food);
    const brand = closestTarget(word, getTargets().brand);
    fixed = (food && brand ? (brand.count < food.count ? brand : food) : food ?? brand)?.target ?? null;
  }
  // "Arpicots" is "apricots": the s was theirs, not part of the slip.
  if (fixed && word.endsWith('s') && /[^shoxyz]$/.test(fixed) && (slips(word.slice(0, -1), fixed) ?? 9) < (slips(word, fixed) ?? 9)) fixed += 's';
  if (remembered.size > 5000) remembered.clear();
  remembered.set(word, fixed);
  return fixed;
}

export function correctMealSpelling(text: string) {
  if (/https?:\/\/|<|@/.test(text)) return text;
  return text.replace(/(?<![\p{L}\p{N}'’-])[A-Za-z]{4,20}(?![\p{L}\p{N}'’-])/gu, (word) => correction(word.toLowerCase()) ?? word);
}
