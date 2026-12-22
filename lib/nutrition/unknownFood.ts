import { dietConflict } from '@/lib/nutrition/dietWords';
import { closest, edits } from '@/lib/nutrition/foodSpelling';
import { findCatalogFoodById, queryNamesChain } from '@/lib/nutrition/catalog';
import { brandLexicon, detectBrands } from '@/lib/nutrition/trust/brandLexicon';
import { isFoodNoun, isFoodWord, namedWordsInQuery, normalizeKnownFoodTypos } from '@/lib/nutrition/trust/foodVocabulary';
import { foodWords, singular, usdaNameWords, usdaRows } from '@/lib/nutrition/usdaTable';

/** Said around a food without being part of its name. */
const EVERYDAY = new Set(('about actually after again all almost also amazing an another any around ate at away back basically been before best better big bought brought but came '
  + 'cafe cafeteria chain cooked couple dad dads day delicious dinner double eat eaten ended eating every extra family favorite few finished first for friend friends friday from full fully generic gone good got grandma grandmas great '
  + 'grabbed gym had half has have he her here his home house i im in is it its just kid kids kinda last left leftover leftovers like little local logged lot lunch made make '
  + 'massive maybe me medium mom moms monday more morning most mostly much my near new next nice night normal of off office old on only order ordered other our over own packed party perfect place plain plate '
  + 'please post pre pretty quick real really regular restaurant roommate same saturday school second she shared share simple sized small snack so some split standard store store-bought storebought street sunday super '
  + 'tasty that the their them then there these they thing this those three thursday tiny to today tonight too took truck tuesday two typical up us usual very was we wednesday went were what when which '
  + 'while whole wife wifes with work would yesterday your yummy '
  + 'afternoon alongside asked basket between birthday boiled canteen change cheesy dollop dozen during elote entry fave five finish footlong forgot four glass grande hold handful keep label laptop list lunchtime main measured '
  + 'meant fifth fourth half negative quarter third unknown  nothing noon overnight remember remove running scoop scratch six skip smashed snacked station swap switch take tall ten tinned tracked tray twelve waiting weighed').split(' '));

/** Says when, where or how much, never what. */
export const isEverydayWord = (word: string) => EVERYDAY.has(word);

/**
 * A made-up or unheard-of name in front of a food word: "flombo" in "two flombo wraps", "krevlin" in
 * "a krevlin protein bar". Nothing we have knows it, so an average wrap or bar would be a different food.
 */
export function unknownNameIn(typed: string): string | null {
  const phrase = normalizeKnownFoodTypos(typed.toLowerCase());
  if (detectBrands(phrase).length) return null;
  const vocabulary = usdaNameWords();
  const named = new Set(namedWordsInQuery(phrase).filter(word => /^[a-z]{4,}$/.test(word) && !EVERYDAY.has(word) && !EVERYDAY.has(singular(word)) && !vocabulary.has(singular(word))));
  const words = phrase.replace(/['’]/g, '').split(/[^a-z]+/).filter(Boolean);
  return words.find((word, index) => named.has(word) && !closest(word).length && index + 1 < words.length && (isFoodWord(words[index + 1]!) || named.has(words[index + 1]!))) ?? null;
}

/** True when a row is named after this word or a typo of it ("caesers" for "Little Caesars pizza"). */
export const answersToName = (rowName: string, word: string) =>
  rowName.toLowerCase().replace(/['’]/g, '').split(/[^a-z]+/).some(part => part.length > 3 && edits(part, word) <= (word.length >= 7 ? 2 : 1));

/** Words of USDA's everyday foods. Its menu rows ("Big Mac (McDonalds)") don't make a product name everyday. */
let everyday: Set<string> | null = null;
export const everydayFoodWords = () => everyday ??= new Set(usdaRows().filter(row => row.t === 'F' && !detectBrands(row.n).length).flatMap(row => foodWords(row.n)));

/** A word that belongs to the product: "whopper", or its initials, never "soft" or another company's "sprite". */
const ownWord = (word: string, productName: string) => !isFoodWord(word) && !everydayFoodWords().has(singular(word)) && (word.length <= 3 || answersToName(productName, singular(word)));

/** "Coke" is an alias of McDonald's Soft Drink, but it names Coca-Cola. */
const namesOnly = (alias: string, brand: string) => detectBrands(alias).every(named => named.canonical === brand);

const letters = (text: string) => text.toLowerCase().replace(/['’]/g, '').split(/[^a-z]+/).filter(Boolean);

const knownWord = (word: string) => EVERYDAY.has(word) || isFoodWord(word) || everydayFoodWords().has(singular(word));

/** The same word, its plural, or a typo of it. A real food word is never read as a typo of a brand. */
const sameWord = (word: string, own: string) => word === own || singular(word) === singular(own)
  || (word.length >= 4 && !knownWord(word) && edits(singular(word), singular(own)) <= (own.length >= 8 ? 2 : 1));

/**
 * The company's or product's name as people type it: "ktikat", "three oeos", "nature valey", "core poower".
 * Every word of the brand has to be there, so "power bowl" is not Core Power and "lemon tart" is not Pop-Tarts.
 */
function nameHeard(brand: string, productName: string, message: string) {
  const said = letters(message);
  const pairs = said.slice(1).map((word, i) => said[i]! + word);
  const heard = (own: string) => pairs.includes(own) || said.some(word => sameWord(word, own));
  const parts = letters(brand);
  const long = parts.filter(word => word.length >= 4);
  if (heard(parts.join('')) || (long.some(word => !knownWord(word)) && parts.every(heard))) return true;
  // "Orange chicken from panda" says where it came from.
  if (said.some((word, i) => i > 0 && /^(?:from|at)$/.test(said[i - 1]!) && long.some(own => sameWord(word, own)))) return true;
  // "Baconator" and "mcdouble" are names by themselves.
  return letters(productName).some(word => word.length >= 6 && !knownWord(word) && detectBrands(word).some(named => named.canonical === brand) && heard(word));
}

/**
 * True when a row is one company's product and the person named neither the company nor the product:
 * a Barebells Caramel Cashew bar for "20 cashews", Dr Pepper for "sausage and peppers". A name of its
 * own ("big mac", "ding dongs") names the product. Words any menu uses ("soft drink") do not.
 */
export function brandNotSaid(catalogId: string | null | undefined, message: string) {
  const food = catalogId ? findCatalogFoodById(catalogId) : null;
  if (!food?.brand || queryNamesChain(message, food.brand)) return false;
  const said = new Set(message.toLowerCase().replace(/['’]/g, '').split(/[^a-z0-9]+/).filter(Boolean).flatMap(word => [word, singular(word)]));
  const brands = detectBrands(message).map(brand => brand.canonical);
  if (brands.some(brand => brand === food.brand || food.canonicalName.toLowerCase().startsWith(brand.toLowerCase()))) return false;
  if (nameHeard(food.brand, food.canonicalName, message)) return false;
  return !food.aliases.some(alias => {
    const words = alias.toLowerCase().replace(/['’]/g, '').split(/[^a-z0-9]+/).filter(Boolean);
    return words.every(word => said.has(word) || said.has(singular(word)) || (/^[a-z]{4,}$/.test(word) && [...said].some(typed => sameWord(typed, word)))) && namesOnly(alias, food.brand!) && (detectBrands(alias).length > 0 || words.some(word => ownWord(word, food.canonicalName)));
  });
}

/**
 * True when a one-line guess ("Taco", "Butter") is only part of the dish that was named: "gluten free
 * pepperoni pizza" is not pizza, "beef bulgogi" is not beef and "butter chicken" is not butter.
 */
export function saysAnotherDish(item: { food_name: string; source_type?: string | null}, said: string) {
  if (item.source_type !== 'AI_ESTIMATE') return false;
  if (dietConflict(said, item.food_name)) return true;
  // A chain order's own builder already read the parts ("Chipotle" with a salad's toppings).
  if (detectBrands(item.food_name).length || chainsOwnItem(item.food_name, said)) return false;
  const own = new Set(foodWords(item.food_name));
  const words = foodWords(said.split(/\s(?:from|at|on|in|for)\s/)[0]!);
  const last = words.findLastIndex(word => own.has(word));
  const next = words[last + 1];
  const before = words[last - 1];
  if (last < 0) return false;
  // "Jollof rice" is not plain rice, and a "fish burger" is not a beef one.
  if (before && !own.has(before) && (heardOfByNobody(before) || (before !== 'beef' && MEAT.test(before)))) return true;
  // The word after the food is the dish: one nobody knows ("kabsa"), or another food ("butter chicken").
  return Boolean(next && !own.has(next) && !EVERYDAY.has(next) && (isFoodNoun(next) || MEAT.test(next) || heardOfByNobody(next) || dishWord(next)));
}

/** "Chipotle bowl" for "chipotle salad". The chain's bare name is also a pepper, so the lexicon alone won't call it a brand. */
const chainsOwnItem = (name: string, said: string) => brandLexicon.some(entry => entry.kind === 'restaurant'
  && name.toLowerCase().startsWith(`${entry.canonical.toLowerCase()} `) && queryNamesChain(said, entry.canonical));

const MEAT = /^(?:chicken|beef|pork|lamb|turkey|fish|shrimp|tofu)$/;
let brandWords: string[] | null = null;
/** "Ceasers" is Little Caesars misspelled. */
const nearBrand = (word: string) => (brandWords ??= [...new Set(brandLexicon.flatMap(entry => [entry.canonical, ...entry.aliases]).flatMap(letters).filter(part => part.length > 4))]).some(part => word.length > 4 && edits(word, part) <= 2);

/** A misspelled dish is still a dish: "chicken tamal", "potato latke". "Chicken brest" is only chicken. */
const dishWord = (word: string) => !isFoodWord(word) && closest(word).some(isFoodNoun);

const heardOfByNobody = (word: string) => /^[a-z]{4,}$/.test(word) && !EVERYDAY.has(word) && !isFoodWord(word) && !usdaNameWords().has(word)
  && !closest(word).length && !detectBrands(word).length && !nearBrand(word);

/** "Beef bulgogi" names a food and a word nobody knows, so it is a dish of its own. */
export const unheardOfDish = (text: string) => foodWords(text).some(heardOfByNobody) && foodWords(text).some(isFoodWord);
