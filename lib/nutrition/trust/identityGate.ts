import { isFoodWord } from './foodVocabulary';
import catalog from '@/data/nutrition-catalog.json';
import { dietConflict } from '@/lib/nutrition/dietWords';
import { snackConflict } from '../snackIdentity';
import { normalizeQuantityNotation } from '@/lib/nutrition/quantityText';
import { detectBrands, normalizeBrandText, oneChainName, recordHasBrand, type BrandEntry, type BrandKind } from '@/lib/nutrition/trust/brandLexicon';

/**
 * Food identity firewall.
 *
 * Decides whether a database record really is the food the user named. It does not rank or pick
 * candidates; it only says when a record must not be shown as Matched/Verified for this text.
 * Every rule here is deliberately one-directional: it can demote a result, never promote one.
 *
 * Failure codes match docs/benchmarks/nutrition-accuracy-contract.md.
 */
export type IdentityFailureCode = 'ID' | 'VAR' | 'PREP' | 'BRAND' | 'MOD' | 'DROP';

export type IdentityViolation = {
  code: IdentityFailureCode;
  detail: string;
};

const stopwords = new Set([
  'a', 'an', 'the', 'of', 'and', 'with', 'my', 'some', 'i', 'had', 'ate', 'drank', 'for', 'about', 'around',
  'roughly', 'like', 'just', 'log', 'add', 'track', 'please', 'today', 'yesterday', 'morning', 'tonight',
  'on', 'in', 'to', 'at', 'or', 'from', 'side', 'piece', 'pieces', 'serving', 'servings', 'portion',
  'cup', 'cups', 'oz', 'ounce', 'ounces', 'g', 'gram', 'grams', 'kg', 'lb', 'lbs', 'pound', 'pounds',
  'tbsp', 'tablespoon', 'tablespoons', 'tsp', 'teaspoon', 'teaspoons', 'ml', 'l', 'liter', 'fl',
  'slice', 'slices', 'bowl', 'bowls', 'plate', 'glass', 'glasses', 'can', 'cans', 'bottle', 'bottles',
  'scoop', 'scoops', 'handful', 'small', 'medium', 'large', 'big', 'regular', 'normal', 'classic',
  'original', 'whole', 'half', 'one', 'two', 'three', 'four', 'five', 'six', 'couple', 'few', 'size',
  'grande', 'venti', 'tall', 'order', 'x', 'item', 'items', 'each', 'pc', 'pcs',
]);

// Words in a query that are not identity: "whole" egg vs white is handled by coverage of the
// candidate's markers, so "whole" is only dropped when nothing in the candidate contradicts it.
const requiredEvenIfStopword = new Set(['whole', 'regular', 'original', 'big']);

const synonyms: Record<string, string[]> = {
  jr: ['jr', 'junior'],
  junior: ['junior', 'jr'],
  coke: ['coca', 'cola', 'coke'],
  cokes: ['coca', 'cola', 'coke'],
  mac: ['macaroni', 'mac'],
  mayo: ['mayonnaise', 'mayo'],
  donut: ['doughnut', 'donut'],
  doughnut: ['donut', 'doughnut'],
  skim: ['nonfat', 'skim'],
  nonfat: ['skim', 'nonfat'],
  decaf: ['decaffeinated', 'decaf'],
  sub: ['footlong', 'sandwich', 'hoagie', 'sub'],
  toast: ['toasted', 'toast', 'bread'],
  fries: ['fried', 'fries'],
  veggie: ['vegetable', 'veggie', 'vegetarian'],
  yoghurt: ['yogurt'],
  chilli: ['chili'],
  omelette: ['omelet'],
  lite: ['light'],
  bbq: ['barbecue', 'bbq'],
  hardboiled: ['hard', 'boiled'],
  soda: ['soft', 'drink', 'cola', 'soda'],
  pop: ['soft', 'drink', 'cola', 'soda'],
};

/** Multi-word flavors that name a different product of the same brand. */
const flavorPhrases = ['cookies and cream', 'cookies n cream', 'chocolate chip cookie dough', 'chocolate chip', 'peanut butter', 'birthday cake', 'smores', 'mint chocolate', 'salted caramel', 'cinnamon roll', 'white chocolate', 'double chocolate', 'chocolate peanut butter', 'cookie dough', 'blueberry muffin', 'lemon cake'].sort((a, b) => b.length - a.length);

/** Forms that change a food wherever they appear in the record's name, even after a comma. */
const tailFormWords = ['puffed', 'flour', 'flakes', 'crackers', 'cakes'];

/** Nouns that turn one food into another when they appear in a record's name but not the query. */
const formWords = new Set([
  'salad', 'sandwich', 'sandwiches', 'sub', 'wrap', 'soup', 'stew', 'pie', 'cake', 'cupcake', 'muffin', 'bread',
  'pudding', 'cookie', 'cookies', 'bar', 'bars', 'chips', 'crisps', 'fries', 'juice', 'smoothie', 'shake',
  'milkshake', 'jam', 'jelly', 'preserves', 'syrup', 'sauce', 'dip', 'dressing', 'mustard', 'oil', 'milk',
  'water', 'cream', 'frozen', 'roll', 'rolls', 'taco', 'tacos', 'burrito', 'bowl', 'pizza', 'casserole',
  'cobbler', 'toast', 'rice', 'noodle', 'noodles', 'chicken', 'burger', 'hamburger', 'cheeseburger', 'dog',
  'rings', 'bites', 'covered', 'candy', 'crust', 'mix', 'powder', 'cereal', 'bran', 'latte', 'cappuccino',
  'macchiato', 'tea', 'coffee', 'donut', 'doughnut', 'biscuit', 'gravy', 'nuggets', 'nugget', 'tenders',
  'patty', 'sticks', 'spread', 'bacon', 'cheese', 'chili', 'fajita', 'fajitas', 'quesadilla', 'nachos',
  'omelet', 'strudel', 'crisp', 'tart', 'brownie', 'brownies', 'fried', 'upside', 'bubble', 'coconut',
  'french', 'double', 'triple', 'cups', 'cup', 'meringue', 'lemonade', 'ade', 'popsicle', 'sherbet',
  'sorbet', 'gelato', 'parfait', 'pancake', 'pancakes', 'waffle', 'waffles', 'bagel', 'croissant',
  'sushi', 'jerky', 'loaf', 'meatloaf', 'potpie', 'pot', 'scampi', 'alfredo', 'parmesan', 'teriyaki',
  'sweet', 'sour', 'stir', 'curry', 'kebab', 'gyro', 'enchilada', 'enchiladas', 'tamale', 'flavored',
]);

/** Form words that are fine in a record's head when the query already implies them. */
const formWordImpliedBy: Record<string, string[]> = {
  bread: ['toast', 'sandwich', 'bun', 'roll', 'bagel', 'loaf', 'sourdough', 'rye', 'pita', 'naan', 'ciabatta', 'baguette', 'focaccia', 'brioche'],
  chicken: ['wing', 'wings', 'nugget', 'nuggets', 'tender', 'tenders', 'thigh', 'thighs', 'breast', 'drumstick', 'drumsticks', 'leg', 'rotisserie', 'tikka', 'strips'],
  french: ['fries'],
  fried: ['fries', 'fry'],
  cheese: ['mozzarella', 'cheddar', 'parmesan', 'swiss', 'provolone', 'feta', 'cottage', 'american', 'gouda', 'brie', 'ricotta', 'jack', 'colby', 'muenster', 'havarti', 'string', 'queso', 'halloumi', 'goat', 'pimento', 'velveeta', 'cheez', 'quesadilla', 'cheeseburger'],
  sushi: ['roll', 'nigiri', 'sashimi', 'maki'],
  milk: ['latte', 'cappuccino', 'macchiato', 'shake', 'milkshake'],
  coffee: ['latte', 'cappuccino', 'macchiato', 'espresso', 'americano', 'brew', 'mocha', 'frappuccino'],
  tea: ['chai', 'matcha', 'kombucha'],
  cream: ['ice', 'whipped', 'sour', 'creamer'],
  cup: ['noodles', 'noodle'],
  cups: ['noodles', 'noodle'],
  sweet: ['potato', 'potatoes', 'tea', 'corn', 'roll', 'rolls'],
  sour: ['cream', 'sourdough', 'patch'],
  pot: ['roast'],
  dog: ['hot'],
  patty: ['burger', 'hamburger', 'sausage'],
  cake: ['cheesecake', 'pancake', 'pancakes', 'cupcake'],
};

/** Variants a record must not carry unless the user asked for them. */
const nonDefaultVariants = ['diet', 'zero', 'light', 'lite', 'sugarfree', 'nonfat', 'skim', 'decaffeinated', 'decaf', 'keto', 'sweetened', 'unsweetened', 'jr', 'junior'];

const variantSatisfiedBy: Record<string, string[]> = {
  diet: ['diet'],
  zero: ['zero'],
  light: ['light', 'lite'],
  lite: ['light', 'lite'],
  sugarfree: ['sugarfree'],
  nonfat: ['nonfat', 'skim'],
  skim: ['nonfat', 'skim'],
  decaffeinated: ['decaf', 'decaffeinated'],
  decaf: ['decaf', 'decaffeinated'],
  keto: ['keto'],
  jr: ['jr', 'junior', 'jbc'],
  junior: ['jr', 'junior', 'jbc'],
  sweetened: ['sweet', 'sweetened'],
  unsweetened: ['unsweetened', 'black', 'plain'],
};

/** "light" in these records names a product type, not a diet variant. */
const lightIsNotAVariant = /\b(?:tuna|syrup|sugar|rum|meat|cream|brown|corn|red|kidney|rye|roast)\b/;

/** Foods whose calories depend on whether they are cooked. Raw/dry records need the user to say so. */
export const preparationSensitive = new Set([
  'rice', 'oat', 'oats', 'oatmeal', 'quinoa', 'pasta', 'spaghetti', 'macaroni', 'noodle', 'noodles', 'penne',
  'bean', 'beans', 'lentil', 'lentils', 'chickpea', 'chickpeas', 'barley', 'couscous', 'bulgur', 'farro',
  'beef', 'chicken', 'bacon', 'turkey', 'pork', 'sausage', 'egg', 'eggs', 'shrimp', 'salmon', 'fish', 'steak',
  'lamb', 'tilapia', 'cod', 'tuna', 'ham', 'hamburger', 'patty',
]);
const uncookedMarkers = ['raw', 'dry', 'uncooked', 'unprepared', 'dehydrated', 'dried'];

/** Fruit whose dried/canned-in-syrup forms carry very different calories. */
const freshFruit = new Set([
  'mango', 'mangos', 'mangoes', 'cranberry', 'cranberries', 'apricot', 'apricots', 'apple', 'apples', 'pineapple',
  'peach', 'peaches', 'pear', 'pears', 'cherry', 'cherries', 'banana', 'bananas', 'blueberry', 'blueberries',
  'strawberry', 'strawberries', 'grape', 'grapes', 'fig', 'figs', 'plum', 'plums', 'coconut',
]);
const processedFruitMarkers = ['dried', 'dehydrated', 'syrup', 'candied', 'sweetened', 'chips'];

/** Flavors that change nutrition for these bases ("whole milk" is not chocolate milk). */
const flavorSensitiveHeads = new Set(['milk', 'yogurt', 'oatmeal', 'water', 'kefir']);
const flavors = ['chocolate', 'vanilla', 'strawberry', 'flavored', 'honey', 'cinnamon', 'blueberry', 'peach', 'caramel', 'mocha', 'banana', 'maple', 'raspberry', 'cherry', 'lemon', 'coconut', 'fruit'];

/** Toppings that make a record a different item when the user did not mention them. */
const addedToppings = ['cheese', 'cream', 'dressing', 'ranch', 'gravy', 'chili', 'bacon', 'sugar', 'syrup', 'mayo', 'mayonnaise', 'frosting', 'icing', 'whipped', 'caramel', 'chocolate', 'jelly', 'sausage', 'butter', 'creamer'];
/** Dishes whose records normally list their fillings after "with". */
const fillingDishes = new Set(['burrito', 'sandwich', 'wrap', 'bowl', 'omelet', 'taco', 'tacos', 'pizza', 'sub', 'quesadilla', 'mashed', 'potatoes', 'biscuits', 'benedict', 'meatballs', 'chili']);

const cookingMethods: Record<string, string[]> = {
  grilled: ['fried', 'breaded', 'battered', 'tempura', 'raw', 'crispy'],
  baked: ['fried', 'breaded', 'battered', 'raw'],
  roasted: ['fried', 'breaded', 'battered', 'raw'],
  boiled: ['fried', 'breaded', 'battered', 'raw', 'scrambled'],
  steamed: ['fried', 'breaded', 'battered', 'tempura', 'raw'],
  poached: ['fried', 'scrambled', 'raw', 'hard'],
  scrambled: ['raw', 'fried', 'boiled', 'poached', 'hard'],
  fried: ['boiled', 'scrambled', 'poached', 'raw', 'grilled', 'steamed'],
  cooked: ['raw', 'dry', 'uncooked', 'unprepared'],
  raw: ['cooked', 'boiled', 'baked', 'fried', 'grilled', 'roasted', 'steamed'],
  dried: ['raw', 'fresh'],
  dry: ['cooked', 'boiled', 'prepared'],
  uncooked: ['cooked', 'boiled', 'prepared'],
};

function normalizeIdentityText(text: string) {
  return normalizeQuantityNotation(text.toLowerCase())
    .replace(/[’']/g, '')
    .replace(/\bsugar[\s-]+free\b/g, 'sugarfree')
    .replace(/\bfat[\s-]+free\b|\bnon[\s-]+fat\b/g, 'nonfat')
    .replace(/\bhard[\s-]+boiled\b/g, 'hard boiled')
    .replace(/\bair[\s-]+popped\b/g, 'air popped')
    .replace(/\blow[\s-]+sodium\b/g, 'reduced sodium')
    .replace(/\bpb\s*(?:&|and|n)\s*j\b/g, 'peanut butter and jelly sandwich')
    .replace(/\bblt\b/g, 'blt bacon lettuce tomato')
    .replace(/&/g, ' and ')
    .replace(/(\d)\.(\d)/g, '$1~$2')
    .replace(/[^a-z0-9~]+/g, ' ')
    .replace(/~/g, '.')
    .replace(/\s+/g, ' ')
    .trim();
}

function stem(token: string) {
  if (token.length <= 3 || /^\d/.test(token)) return token;
  if (token.endsWith('ies') && token.length > 4) return `${token.slice(0, -3)}y`;
  if (/(?:ches|shes|xes|oes|sses)$/.test(token)) return token.slice(0, -2);
  if (token.endsWith('s') && !token.endsWith('ss') && !token.endsWith('us')) return token.slice(0, -1);
  return token;
}

function tokenize(text: string) {
  return normalizeIdentityText(text).split(' ').filter(Boolean);
}

type QueryShape = {
  tokens: string[];
  required: string[];
  negated: string[];
  stems: Set<string>;
};

const usdaNotPhrases = new Set(['eaten', 'included', 'drained', 'specified', 'further', 'added', 'prepared', 'reconstituted', 'fortified', 'enriched']);

function parseQuery(query: string): QueryShape {
  // A compact leading measure ("85g yogurt") is portion evidence, just
  // like "85 g yogurt". Leave embedded product numbers and percentages alone.
  const tokens = tokenize(query.replace(/^(\s*\d+(?:\.\d+)?)(g|kg|oz|lbs?|grams?|ounces?)\b/i, '$1 $2'));
  const negated: string[] = [];
  const kept: string[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if ((token === 'no' || token === 'without' || token === 'hold') && tokens[index + 1]) {
      negated.push(stem(tokens[index + 1]));
      index += 1;
      continue;
    }
    // USDA names say "skin not eaten" and "not further specified": a description, not "no eaten".
    if (token === 'not' && tokens[index + 1] && !usdaNotPhrases.has(tokens[index + 1]!)) {
      negated.push(stem(tokens[index + 1]));
      index += 1;
      continue;
    }
    kept.push(token);
  }
  const required = kept.filter((token, index) => {
    if (/^\d+(?:\.\d+)?$/.test(token)) {
      // Numbers matter only as product markers ("2 percent", "93 percent lean").
      return kept[index + 1] === 'percent';
    }
    if (token === 'percent') return false;
    if (requiredEvenIfStopword.has(token)) return false;
    return !stopwords.has(token);
  });
  return {
    tokens: kept,
    required,
    negated,
    stems: new Set(kept.map(stem)),
  };
}

function candidateHas(candidateStems: Set<string>, queryToken: string) {
  const options = synonyms[queryToken] ?? [queryToken];
  return options.some((option) => {
    const optionStem = stem(option);
    if (candidateStems.has(optionStem)) return true;
    // Allow inflected forms: toast -> toasted, sweet -> sweetened, grill -> grilled.
    return [...candidateStems].some((token) =>
      token.startsWith(optionStem) && /^(?:ed|ing|ened|s|es|y)$/.test(token.slice(optionStem.length)));

  });
}

function headSegment(candidateName: string) {
  const head = candidateName.split(',')[0] ?? candidateName;
  return head.split(/\bwith\b|\(/i)[0] ?? head;
}

function withTail(candidateName: string) {
  const match = candidateName.toLowerCase().match(/\bwith\b(.+)$/);
  if (!match) return [];
  return tokenize(match[1].replace(/\bwithout\b.*$/, ''));
}

function negatedInCandidate(candidateText: string, token: string) {
  return new RegExp(`\\b(?:without|no|hold the|minus)\\s+(?:[a-z]+\\s+){0,2}${token}`).test(candidateText);
}

export function foodIdentityViolations(query: string, candidateName: string, candidateBrand?: string | null): IdentityViolation[] {
  if (snackConflict(query, [candidateBrand, candidateName].join(' '))) {
    return [{ code: 'VAR', detail: 'Different snack product, flavor or size' }];
  }
  const shape = parseQuery(oneChainName(query));
  if (!shape.required.length) return [];

  const candidateFull = [candidateBrand ?? '', candidateName].filter(Boolean).join(' ');
  const candidateText = normalizeIdentityText(candidateFull);
  const candidateTokens = candidateText.split(' ').filter(Boolean);
  const candidateStems = new Set(candidateTokens.map(stem));
  const violations: IdentityViolation[] = [];
  const queryHas = (...words: string[]) => words.some((word) => shape.stems.has(stem(word)));

  // 1. Coverage: every word that names the food must be in the record.
  for (const token of shape.required) {
    if (token === 'black' && queryHas('coffee', 'tea', 'espresso', 'americano')) continue;
    if (token === 'plain' && !candidateTokens.some((candidateToken) => ['with', 'flavored', ...flavors].includes(candidateToken))) continue;
    if (!candidateHas(candidateStems, token)) {
      violations.push({ code: 'ID', detail: `record does not mention "${token}"` });
    }
  }

  // "Water" is not "Oatmeal, cooked with water": what a food is made with doesn't name it.
  const [ownName = '', madeWith] = candidateName.split(/\s(?:with|in)\s/i);
  const ownStems = new Set(normalizeIdentityText([candidateBrand ?? '', ownName].join(' ')).split(' ').filter(Boolean).map(stem));
  if (madeWith && !violations.length && !shape.required.some((token) => candidateHas(ownStems, token))) {
    violations.push({ code: 'ID', detail: 'record only uses the food as an ingredient' });
  }

  // 2. Form change: the record's own name adds a food or dish the user never said.
  const headTokens = tokenize(headSegment(candidateFull));
  const querySynonyms = new Set(shape.tokens.flatMap((token) => synonyms[token] ?? []).map(stem));
  const headExtras = headTokens.filter((token) => !shape.stems.has(stem(token))
    && !querySynonyms.has(stem(token))
    && !(synonyms[token] ?? []).some((option) => shape.stems.has(stem(option))));
  for (const token of headExtras) {
    if (!formWords.has(token)) continue;
    const impliedBy = formWordImpliedBy[token];
    if (impliedBy?.some((word) => queryHas(word))) continue;
    if (token === 'chicken' && queryHas('chicken')) continue;
    violations.push({ code: 'ID', detail: `record is "${token}" form` });
  }
  if (/\b(?:and)\b/.test(headTokens.join(' ')) && !shape.tokens.includes('and') && headExtras.some((token) => token !== 'and')) {
    violations.push({ code: 'ID', detail: 'record is a combination dish' });
  }
  const meaningfulHeadExtras = headExtras.filter((token) =>
    !/^\d/.test(token) && !['percent', 'and', 'or', 'energy', 'drink', 'original', 'classic', 'brand', 'con', 'carne'].includes(token));
  if (shape.required.length <= 2 && meaningfulHeadExtras.length >= 2
    && !candidateBrand && meaningfulHeadExtras.some((token) => !/^[a-z]+s$/.test(token) || token.length > 4)) {
    violations.push({ code: 'ID', detail: 'record names a more specific product' });
  }

  // 3. Variant the user did not ask for (diet, zero, light, skim, decaf ...).
  for (const variant of nonDefaultVariants) {
    if (!candidateStems.has(variant)) continue;
    if (variant === 'light' && lightIsNotAVariant.test(candidateText)) continue;
    if ((variant === 'sweetened') && (candidateTokens.includes('dried') || queryHas('dried'))) continue;
    if (variant === 'unsweetened' && !queryHas('sweet', 'sweetened')) continue;
    if ((variantSatisfiedBy[variant] ?? [variant]).some((word) => queryHas(word))) continue;
    violations.push({ code: 'VAR', detail: `record is the ${variant} variant` });
  }
  if (queryHas('sweet', 'sweetened') && candidateTokens.includes('unsweetened')) {
    violations.push({ code: 'VAR', detail: 'record is unsweetened' });
  }
  if (queryHas('regular') && candidateTokens.some((token) => ['diet', 'zero', 'light', 'sugarfree'].includes(token))) {
    violations.push({ code: 'VAR', detail: 'record is a diet variant' });
  }
  const headBase = headTokens.find((token) => flavorSensitiveHeads.has(token));
  if (headBase) {
    for (const flavor of flavors) {
      if (candidateTokens.includes(flavor) && !queryHas(flavor)) {
        violations.push({ code: 'VAR', detail: `record is ${flavor} flavored` });
        break;
      }
    }
  }

  // Baby food ("Baby Toddler carrots, Stage 1") is never "baby carrots" unless the person said so.
  if (!queryHas('toddler', 'infant', 'babyfood', 'stage') && !/\bbaby food\b/.test(normalizeIdentityText(query))
    && (/\b(?:toddler|infant|babyfood|baby food)\b/.test(candidateText) || /\bstage [1-4]\b/.test(candidateText))) {
    violations.push({ code: 'ID', detail: 'record is baby food' });
  }

  // 3a. The thing the person named last is what they ate: "quest chocolate chip cookie dough bar"
  // is a bar, so a Quest cookie record is a different product even though it says "cookie".
  const queryTokens = tokenize(query);
  const lastToken = queryTokens[queryTokens.length - 1];
  if (lastToken && formWords.has(lastToken) && !candidateHas(candidateStems, lastToken)
    && !candidateTokens.some((token) => token.includes(stem(lastToken)))
    && candidateTokens.some((token) => formWords.has(token) && queryHas(token))) {
    violations.push({ code: 'ID', detail: `record is a ${candidateTokens.find((token) => formWords.has(token) && queryHas(token))}, you said ${lastToken}` });
  }
  // 3c. Two named flavors: "cookies and cream" is not "chocolate chip".
  const queryText = ` ${queryTokens.join(' ')} `;
  const recordText = ` ${candidateTokens.join(' ')} `;
  const queryFlavor = flavorPhrases.find((phrase) => queryText.includes(` ${phrase} `));
  const recordFlavor = flavorPhrases.find((phrase) => recordText.includes(` ${phrase} `));
  if (queryFlavor && recordFlavor && queryFlavor !== recordFlavor && !recordText.includes(` ${queryFlavor} `)) {
    violations.push({ code: 'VAR', detail: `record is ${recordFlavor}, you said ${queryFlavor}` });
  }

  // 3b. Texture forms anywhere in the name, including after the comma ("Brown rice, puffed" is
  // cereal at 380 kcal per 100 g, not cooked rice at 112).
  for (const form of tailFormWords) {
    if (candidateTokens.includes(form) && !queryHas(form)) violations.push({ code: 'ID', detail: `record is "${form}" form` });
  }

  // 4. Preparation: raw/dry records for foods normally eaten cooked, and conflicting cooking methods.
  const asksUncooked = queryHas(...uncookedMarkers);
  if (!asksUncooked && shape.tokens.some((token) => preparationSensitive.has(token) || preparationSensitive.has(stem(token)))) {
    const marker = uncookedMarkers.find((word) => candidateTokens.includes(word));
    if (marker) violations.push({ code: 'PREP', detail: `record is ${marker}` });
  }
  if (!queryHas('dried', 'dehydrated', 'canned', 'candied', 'syrup') && shape.tokens.some((token) => freshFruit.has(token))) {
    const marker = processedFruitMarkers.find((word) => candidateTokens.includes(word));
    if (marker && !headExtras.some((token) => formWords.has(token))) violations.push({ code: 'PREP', detail: `record is ${marker} fruit` });
  }
  for (const [method, conflicts] of Object.entries(cookingMethods)) {
    if (!queryHas(method)) continue;
    const conflict = conflicts.find((word) => candidateTokens.includes(word) && !negatedInCandidate(candidateText, word));
    if (conflict) violations.push({ code: 'PREP', detail: `asked for ${method}, record is ${conflict}` });
  }

  // 5. Modifiers: "no dressing" must not match a record with dressing; toppings must not appear from nowhere.
  for (const token of shape.negated) {
    if (candidateStems.has(token) && !negatedInCandidate(candidateText, token)) {
      violations.push({ code: 'MOD', detail: `user said no ${token}` });
    }
  }
  if (queryHas('black') && queryHas('coffee', 'tea')
    && candidateTokens.some((token) => ['milk', 'cream', 'sugar', 'creamer', 'sweetened', 'latte'].includes(token))) {
    violations.push({ code: 'MOD', detail: 'user asked for black' });
  }
  if (!shape.tokens.some((token) => fillingDishes.has(token))) {
    const tail = withTail(candidateFull);
    const topping = tail.find((token) => addedToppings.includes(token) && !queryHas(token));
    if (topping) violations.push({ code: 'MOD', detail: `record adds ${topping}` });
  }

  // 6. Brand substitution: a restaurant or packaged item is not what someone means by a generic food.
  if (candidateBrand) {
    const brandTokens = tokenize(candidateBrand).filter((token) => token.length > 1 && !stopwords.has(token));
    const distinctiveBrandTokens = brandTokens.filter((token) => !genericFoodWords.has(token));
    const queryCompact = shape.tokens.join('');
    const brandMentioned = distinctiveBrandTokens.some((token) => shape.stems.has(stem(token)) || querySynonyms.has(stem(token)))
      || (brandTokens.length > 1 && queryCompact.includes(brandTokens.join('')));
    if (!brandMentioned) {
      const productTokens = candidateTokens.filter((token) => !brandTokens.includes(token) && !functionWords.has(token) && shape.stems.has(stem(token)));
      const proprietary = productTokens.some((token) => !genericFoodWords.has(token) && !genericFoodWords.has(stem(token)));
      if (!proprietary) violations.push({ code: 'BRAND', detail: `record is a ${candidateBrand} item` });
    }
  }

  return dedupeViolations(violations);
}

const functionWords = new Set(['a', 'an', 'the', 'of', 'and', 'with', 'or', 'in', 'on']);

/** Ordinary food words. A branded record matched only through these is a brand substitution. */
const genericFoodWords = new Set([
  ...formWords, ...preparationSensitive, ...freshFruit,
  'white', 'brown', 'grilled', 'crispy', 'spicy', 'original', 'classic', 'salsa', 'corn', 'steak', 'pepperoni',
  'turkey', 'inch', 'footlong', 'piece', 'greek', 'yogurt', 'vanilla', 'chocolate', 'protein', 'potato', 'mac',
  'caramel', 'hash', 'brown', 'onion', 'wings', 'wing', 'strips', 'strip', 'orange', 'lemon', 'gouda', 'sausage',
  'egg', 'muffin', 'smoothie', 'soda', 'cola', 'energy', 'drink', 'iced', 'hot', 'cold', 'brew', 'mocha',
  'frappe', 'sports', 'cheddar', 'avocado', 'guacamole', 'queso', 'beans', 'black', 'pinto', 'lettuce', 'tomato',
  'peanut', 'almond', 'oat', 'granola', 'cracker', 'crackers', 'pretzel', 'pretzels', 'popcorn', 'nacho',
  'ranch', 'bbq', 'buffalo', 'honey', 'mustard', 'cinnamon', 'apple', 'berry', 'strawberry', 'blueberry',
  'banana', 'veggie', 'garden', 'caesar', 'cobb', 'club', 'italian', 'blt', 'melt', 'deluxe', 'supreme',
  'regular', 'mini', 'bites', 'kids', 'meal', 'combo', 'value', 'sandwich', 'salad', 'nuggets', 'tenders',
  'filet', 'fillet', 'fish', 'shrimp', 'rice', 'noodles', 'lo', 'mein', 'fried', 'teriyaki', 'kung', 'pao',
  'bowl', 'burrito', 'taco', 'quesadilla', 'nachos', 'pizza', 'slice', 'cheese', 'bacon', 'ham', 'meatball',
]);

function dedupeViolations(violations: IdentityViolation[]) {
  const seen = new Set<string>();
  return violations.filter((violation) => {
    const key = `${violation.code}:${violation.detail}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const reasonCopy: Record<IdentityFailureCode, string> = {
  ID: "This record may not be the food you named. Check it's the right item before saving.",
  VAR: 'This record may be a different version (for example diet, light or skim). Check it before saving.',
  PREP: 'This record may be a different preparation (for example raw or dry instead of cooked). Check it before saving.',
  BRAND: 'This record may be a different brand. Check it before saving.',
  MOD: 'This record may not match the changes you asked for. Check it before saving.',
  DROP: 'This record may be missing part of what you named. Check it before saving.',
};

export function identityReviewReason(violations: IdentityViolation[]) {
  const first = violations[0];
  return first ? reasonCopy[first.code] : null;
}

export type IdentityVerdict = 'exact' | 'compatible' | 'conflict';

export type IdentityCheck = {
  verdict: IdentityVerdict;
  violations: IdentityViolation[];
  /** The brand the person named that this record carries, if any. */
  matchedBrand: string | null;
};

const verdictRank: Record<IdentityVerdict, number> = { exact: 0, compatible: 1, conflict: 2 };

/**
 * One identity verdict for a record against what the person typed, used by search and chat.
 *
 * - conflict: a different food, brand, variant, preparation, or a dropped "no ..." modifier.
 * - compatible: plausibly the food, but not provably this exact item (a generic record for a
 *   branded query, or a record that misses one of the words).
 * - exact: brand agrees, every word is covered, nothing conflicts. Only exact may earn a verified label.
 *
 * When a resolver or normalizer rewrote the query, the record is checked against both the typed
 * text and the rewrite and keeps the stricter verdict: "Peter Pan peanut butter" rewritten to
 * "peanut butter" can't vouch for Jif.
 */
export function checkIdentity(input: {
  query: string;
  resolvedQuery?: string | null;
  recordName: string;
  recordBrand?: string | null;
  recordRestaurant?: string | null;
}): IdentityCheck {
  const phrasings = [input.query, input.resolvedQuery].filter((phrase): phrase is string => Boolean(phrase?.trim()));
  let strictest: IdentityCheck | null = null;
  for (const phrase of phrasings) {
    const result = checkOnePhrasing(phrase, input.query, input);
    if (result.verdict !== 'conflict' && !result.matchedBrand && dietConflict(phrase, input.recordName)) {
      result.verdict = 'conflict';
      result.violations.push({ code: 'ID', detail: 'record is not the diet version that was named' });
    }
    if (!strictest || verdictRank[result.verdict] > verdictRank[strictest.verdict]) strictest = result;
  }
  return strictest ?? { verdict: 'compatible', violations: [], matchedBrand: null };
}

/** The brand rule alone: the person named a brand and this record is someone else's. */
export function brandConflict(query: string, record: { name: string; brand?: string | null; restaurant?: string | null }) {
  const recordText = [record.brand, record.restaurant, record.name].filter(Boolean).join(' ');
  const named = detectBrands(query);
  if (!named.length) return { kind: 'none' as const, named: null, other: null };
  // "Clif Builders" contains "clif", but it is its own product line, not a Clif Bar.
  const recordBrands = detectBrands(recordText);
  const longerRecordBrand = recordBrands.some((entry) => !named.includes(entry));
  const carried = named.find((entry) => recordHasBrand(entry, recordText) && (recordBrands.includes(entry) || !longerRecordBrand));
  if (carried) return { kind: 'match' as const, named: carried.canonical, other: null };
  const other = detectBrands(recordText).find((entry) => !named.includes(entry));
  if (other || record.brand || record.restaurant) {
    return { kind: 'different' as const, named: named[0]!.canonical, other: other?.canonical ?? record.brand ?? record.restaurant ?? null };
  }
  return { kind: 'generic' as const, named: named[0]!.canonical, other: null };
}

const parentheticalLeads = new Set(['includes', 'include', 'including', 'with', 'without', 'formerly', 'nfs', 'ns', 'not', 'made', 'from', 'prepared', 'excludes', 'as', 'in', 'canned', 'frozen', 'fresh', 'raw', 'cooked', 'mixture', 'commercial', 'home', 'restaurant', 'school', 'lunch', 'fast', 'diet', 'regular', 'light', 'low', 'reduced', 'fat', 'sugar', 'free', 'calorie']);

/** "South Beach Living High Protein Bar" from a record's parenthetical, when it names a product the person didn't say. */
function parentheticalProduct(recordName: string, typed: string): string | null {
  const inner = /\(([^()]+)\)/.exec(recordName)?.[1]?.trim();
  if (!inner) return null;
  const words = inner.split(/\s+/);
  const lead = words[0]!.replace(/[^A-Za-z']/g, '');
  if (!/^[A-Z][a-z']/.test(lead) || parentheticalLeads.has(lead.toLowerCase())) return null;
  const said = ` ${typed.toLowerCase().replace(/[^a-z0-9']+/g, ' ')} `;
  return said.includes(` ${lead.toLowerCase()} `) ? null : inner;
}

function checkOnePhrasing(phrase: string, typed: string, record: { recordName: string; recordBrand?: string | null; recordRestaurant?: string | null }): IdentityCheck {
  const brandField = record.recordBrand ?? record.recordRestaurant ?? null;
  const brand = brandConflict(typed, { name: record.recordName, brand: record.recordBrand, restaurant: record.recordRestaurant });
  const namedEntries = detectBrands(typed);
  const ownWords = new Set(namedEntries.flatMap((entry) => entry.ownVariantWords ?? []));
  const violations = foodIdentityViolations(phrase, record.recordName, brandField)
    // "Michelob Ultra ... Light Beer": light is the product's own name, not a diet version.
    .filter((violation) => !(violation.code === 'VAR' && [...ownWords].some((word) => violation.detail.includes(` ${word} `))))
    // A brand the person named covers the record's brand words; the brand rule below decides.
    .filter((violation) => !(violation.code === 'BRAND' && brand.kind === 'match'))
    .filter((violation) => !(violation.code === 'ID' && brand.kind === 'match' && namedBrandCoversWord(namedEntries, violation.detail)))
    // "mike and ikes" is candy and "core power elite" is a shake: the brand implies the form.
    .filter((violation) => !(violation.code === 'ID' && brand.kind === 'match' && brandImpliesForm(namedEntries, violation.detail)))
    .filter((violation) => !(violation.code === 'ID' && brand.kind === 'match' && violation.detail === 'record names a more specific product'));
  if (brand.kind === 'different') violations.push({ code: 'BRAND', detail: `you named ${brand.named}, record is ${brand.other ?? 'another brand'}` });
  // "a protein bar" is not a Snickers Marathon bar, even when a survey record names one in parentheses.
  const unasked = brand.kind === 'none' ? detectBrands(record.recordName)[0] : undefined;
  if (unasked) violations.push({ code: 'ID', detail: `record is ${unasked.canonical}, you named no brand` });
  // Survey records name a product in parentheses ("Nutrition bar (South Beach Living High Protein
  // Bar)"). When the brand isn't in the lexicon, its capitalized words still name a product the
  // person never said.
  const product = brand.kind === 'none' && !unasked ? parentheticalProduct(record.recordName, typed) : null;
  if (product) violations.push({ code: 'ID', detail: `record is ${product}, you named no brand` });
  if (brand.kind === 'generic') violations.push({ code: 'BRAND', detail: `you named ${brand.named}, record is generic` });

  const hard = violations.filter((violation) => violation.code !== 'BRAND' || brand.kind === 'different');
  const conflict = hard.some((violation) => ['BRAND', 'VAR', 'PREP', 'MOD'].includes(violation.code)
    || (violation.code === 'ID' && !violation.detail.startsWith('record does not mention')));
  const verdict: IdentityVerdict = conflict ? 'conflict' : violations.length ? 'compatible' : 'exact';
  return { verdict, violations: dedupeViolations(violations), matchedBrand: brand.kind === 'match' ? brand.named : null };
}

const formsByBrandKind: Record<BrandKind, string[]> = {
  candy: ['candy', 'bar', 'bars', 'bites', 'cups', 'cup', 'chocolate', 'covered', 'mix'],
  beverage: ['shake', 'drink', 'milk', 'water', 'tea', 'coffee', 'juice', 'lemonade', 'powder', 'mix', 'smoothie'],
  packaged: ['bar', 'bars', 'chips', 'crisps', 'cookie', 'cookies', 'cereal', 'bites', 'mix', 'powder', 'shake', 'spread', 'sticks'],
  restaurant: [],
};

function brandImpliesForm(entries: BrandEntry[], detail: string) {
  const word = detail.match(/record is "([^"]+)" form/)?.[1];
  return Boolean(word && entries.some((entry) => formsByBrandKind[entry.kind].includes(word)));
}

function namedBrandCoversWord(entries: BrandEntry[], detail: string) {
  const word = detail.match(/"([^"]+)"/)?.[1];
  if (!word) return false;
  return entries.some((entry) => [entry.canonical, ...entry.aliases].some((alias) => normalizeBrandText(alias).includes(` ${word} `)));
}

const productKey = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const products = new Map(catalog.foods.filter(food => food.active).map(food => [productKey(food.canonicalName), food]));

// A complete catalog phrase can contain "and" or a comma. Resolve it before
// splitting the message into foods, and keep every variant word.
export function namedProduct(text: string) {
  const words = productKey(text);
  return products.get(words) ?? products.get(words.replace(/^\d+ \w+ /, ''));
}

// A full variant embedded in conversational text outranks its generic line.
export function omittedVariant(text: string, name: string, brand: string) {
  const message = ' ' + productKey(text) + ' ';
  const candidate = productKey(name);
  if (message.includes(' ' + candidate + ' ')) return false;
  for (const [key, food] of products) {
    if (food.brand === brand && key.length > candidate.length && message.includes(' ' + key + ' ')) return true;
  }
  return false;
}

const productForm = /^(?:(?:creme|cream) pies?|(?:protein |granola )?bars?|cookies?|chips?|cereals?|crackers?|pastries|pastry)\b/;

export function ingredientOnlyMatch(text: string, name: string) {
  const candidate = productKey(name.split(',')[0]);
  if (!candidate) return false;
  const phrase = productKey(text);
  const index = (' ' + phrase + ' ').indexOf(' ' + candidate + ' ');
  if (index < 0) return false;
  const suffix = phrase.slice(index + candidate.length).trim();
  // "oatmeal cookies" does not describe a separate serving of oatmeal.
  if (productForm.test(suffix)) return true;
  if (/[,+;]|\b(?:and|with|plus)\b/i.test(text)) return false;
  return detectBrands(text).some(brand => !recordHasBrand(brand, name))
    && !detectBrands(name).length && !/\b(?:from|at)\b/i.test(text);
}

/** "A big mac", "arbys classic roast beef x2" and "10 piece mcnuggets" say the chain's or product's own name plus a count. */
export function saysMenuName(query: string, name: string) {
  const words = productKey(query).replace(/^(?:i )?(?:just )?(?:had|ate|got) /, '').replace(/^(?:an?|one) /, '').replace(/ x ?\d+$/, '').replace(/^\d+ (?:(?:pieces?|pcs?|count|ct) )?/, '');
  const aliases = products.get(productKey(name))?.aliases ?? [];
  return aliases.some(alias => productKey(alias) === words && (detectBrands(alias).length > 0 || words.split(' ').some(word => !isFoodWord(word))));
}

export function productConflict(query: string, name: string, brand?: string | null) {
  const words = productKey(query);
  const requested = namedProduct(query);
  if (requested) return productKey(requested.canonicalName) !== productKey(name);
  if (saysMenuName(query, name)) return false;
  if (words.replace(/^(?:(?:lunch|dinner|breakfast|snack|log|had|i ate) )?\d+(?: \d+)? ?(?:g|kg|oz|lb|grams|ounces|lbs) /, '').replace(/ (?:pls|please|lol)$/, '') === productKey(name)) return false;
  return ingredientOnlyMatch(query, name) || checkIdentity({ query, recordName: name, recordBrand: brand }).verdict === 'conflict';
}
