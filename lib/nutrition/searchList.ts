import labelData from '@/data/package-labels.json';
import { catalogFoodToSearchResult, type FoodSearchResponse, type FoodSearchResult } from '@/lib/food-search';
import { conflictsWithMenuSize, findCatalogFoodById, getCatalogFoods, getNutritionSourceById, queryNamesChain } from '@/lib/nutrition/catalog';
import { edits, respellings } from '@/lib/nutrition/foodSpelling';
import { normalizeFoodQuery, numberInName } from '@/lib/nutrition/normalizeFoodQuery';
import { usdaDisplayName, usdaTableItem } from '@/lib/nutrition/providers/usdaTable';
import { spokenServing } from '@/lib/nutrition/spokenServing';
import { brandLexicon, detectBrands, normalizeBrandText, recordHasBrand } from '@/lib/nutrition/trust/brandLexicon';
import { finalizeSearchResults, identityReason } from '@/lib/nutrition/trust/finalize';
import { productConflict } from '@/lib/nutrition/trust/identityGate';
import { correctFoodQuery, isCommonFoodWord, isFoodWord, spellingTargets } from '@/lib/nutrition/trust/foodVocabulary';
import { findUsdaRow, foodWords, readAmount, usdaPortion, usdaRowById, usdaRows, type UsdaAmount, type UsdaRow } from '@/lib/nutrition/usdaTable';

/**
 * The list a person picks from in Food Search. Chat logs one row on its own, so it drops anything it
 * can't prove. Here the person reads the name and chooses, so a row stays when it carries every word
 * they typed ("chai latte" lists Starbucks Chai Latte, marked for review), and foods from the bundled
 * USDA table and package labels fill in what the databases missed.
 */
const maxRows = 12;
const maxBundled = 6;

const readWords = new Map<string, string[]>();
/** Every search reads the whole catalog, so its names are split once. */
function listWords(text: string) {
  const known = readWords.get(text);
  if (known) return known;
  const words = foodWords(text.replace(/(\d)\s*%/g, '$1 ')).map(word => word.replace(/ie$/, 'y')).filter(word => word !== 'percent');
  if (readWords.size >= 20_000) readWords.clear();
  readWords.set(text, words);
  return words;
}
const compact = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '');

// "a glass of milk" and "handful of almonds" name no measured amount.
const container = /^(?:(?:an?|one|some)\s+)?(?:glass|bowl|mug|plate|handful|side|order|bag|box|pack|packet|basket)\s+of\s+/i;
/** Said about a branded product without naming another one: "baby ruth bar". */
const productFillers = new Set(['bar', 'candy', 'food', 'brand', 'drink', 'snack', 'cookie', 'cooky', 'chip', 'cereal', 'soda']);
const forms = new Set(['bar', 'cookie', 'cooky', 'chip', 'cereal', 'shake', 'drink', 'powder', 'ice']);
/** Short names people type for a dish the databases spell out. */
const shortNames = new Map(Object.entries({
  oj: 'orange juice', pbj: 'peanut butter and jelly sandwich', 'pb and j': 'peanut butter and jelly sandwich', 'pb&j': 'peanut butter and jelly sandwich',
  blt: 'bacon lettuce tomato sandwich', sourdough: 'sour dough', 'sourdough bread': 'sour dough bread', 'steel cut oats': 'oatmeal', omelette: 'omelet', omlette: 'omelet',
}));

type Phrase = { text: string; name: string; words: string[]; /** The last word as typed, which may be half a word. */ last: string; amount: UsdaAmount; brands: ReturnType<typeof detectBrands> };

const noAmount: UsdaAmount = { quantity: 1, unit: null, size: null, stated: false };

function readPhrase(text: string): Phrase {
  const plain = text.trim().normalize('NFD').replace(/\p{M}/gu, '').replace(container, '').replace(/\bw\/?(?= )/gi, 'with');
  // "2% milk" is a kind of milk, not two of something.
  const partOfName = /^\d+(?:\.\d+)?\s*(?:%|percent\b)/i.test(plain) || numberInName.test(plain.toLowerCase());
  const read = readAmount(plain);
  const possible = read.amount.quantity > 0 && read.amount.quantity <= 10_000;
  const { amount, name } = partOfName || !read.name || !possible ? { amount: noAmount, name: (partOfName || !read.name ? plain : read.name).toLowerCase() } : read;
  const last = name.toLowerCase().replace(/['’]/g, '').match(/([a-z0-9]+)[^a-z0-9]*$/)?.[1] ?? '';
  return { text: plain, name, words: listWords(name), last, amount, brands: detectBrands(name) };
}

/** Words that name no food on their own, so "8 count" doesn't list every 8 count. */
const notFood = new Set(['count', 'oz', 'ounce', 'lb', 'gram', 'with', 'without', 'and', 'serving', 'the', 'of']);

let spellings: Set<string> | null = null;
const knownSpelling = (word: string) => isCommonFoodWord(word) || (spellings ??= new Set(spellingTargets())).has(word);

/** What was typed, then its spelling fixes. */
function phrasesFor(query: string, rewritten: string | null) {
  const typed = readPhrase(query);
  // A respelling that isn't a food ("elote" read as "elite") would only lead away from what was meant.
  const tokens = typed.name.split(' ');
  const respelled = respellings(typed.name).map(text => text.split(' ')).filter(words => words.every(word => tokens.includes(word) || knownSpelling(word))
    // Two words read as the same food ("laffy taffy" as "taffy taffy") is a name, not a typo.
    && new Set(words).size - words.length === new Set(tokens).size - tokens.length).map(words => words.join(' '));
  const corrected = correctFoodQuery(query);
  const texts = [shortNames.get(typed.name.trim()), typed.text.replace(/ (?:n|'n'?) /gi, ' and '),
    corrected && (detectBrands(corrected).length || corrected.toLowerCase().split(/\s+/).every(word => query.toLowerCase().includes(word) || knownSpelling(word))) ? corrected : null, rewritten, ...respelled].filter((text): text is string => Boolean(text));
  const seen = new Set([typed.words.join(' ')]);
  const fixes = texts.map(readPhrase).filter(phrase => phrase.words.length && !seen.has(phrase.words.join(' ')) && seen.add(phrase.words.join(' ')))
    .map(phrase => ({ ...phrase, amount: typed.amount }));
  return [typed, ...fixes].filter(phrase => phrase.words.some(word => /[a-z]{2}/.test(word) && !notFood.has(word)));
}

/** Every word is in the row. The last one may be half typed. */
function wordsIn(words: string[], rowWords: Set<string>, last: string, rowCompact = '') {
  const glued = words.join('');
  if (rowCompact && glued.length >= 5 && rowCompact.startsWith(glued)) return true;
  const halfTyped = last.length >= (words.length > 1 ? 1 : 2) ? last : null;
  return words.every((word, index) => rowWords.has(word)
    || (index === words.length - 1 && halfTyped !== null && [...rowWords].some(each => each.startsWith(halfTyped))));
}

type Named = Pick<FoodSearchResult, 'name' | 'brand' | 'restaurant'> & { items: Array<{ catalog_food_id?: string | null }> };

function coversPhrase(phrase: Phrase, result: Named) {
  const brand = result.brand ?? result.restaurant ?? '';
  const text = `${brand} ${result.name}`;
  // "taco" is part of Taco Bell's name, not of its lemonade. "taco bell" and "starb" do name the chain.
  const typed = compact(phrase.name);
  const namesBrand = Boolean(brand) && (compact(brand).startsWith(typed) ? !isFoodWord(phrase.name.trim()) : compact(phrase.text).includes(compact(brand)));
  const own = result.name.toLowerCase().startsWith(brand.toLowerCase()) ? result.name.slice(brand.length) : result.name;
  const rowWords = new Set(listWords(namesBrand || !result.restaurant ? text : own));
  const brands = phrase.brands.filter(entry => recordHasBrand(entry, text));
  // A brand is said in its own ways: "coke" for Coca-Cola, "mickey d's" for McDonald's.
  const brandWords = new Set(brands.flatMap(entry => [entry.canonical, ...entry.aliases]
    // "canes sauce" says Raising Cane's, and still asks for the sauce.
    .filter(alias => alias === entry.canonical || !/\b(?:sauce|chicken|fingers|combo|donuts)\b/.test(alias) || /chicken/i.test(entry.canonical))
    .filter(alias => normalizeBrandText(phrase.name).includes(` ${normalizeBrandText(alias).trim()} `)).flatMap(listWords)));
  const final = phrase.words.length - 1;
  const saysBrand = brands.length > 0 || (brand.length > 0 && compact(phrase.text).includes(compact(brand)));
  // A Premier Protein bar is not the shake.
  const otherForm = [...listWords(own)].some(word => forms.has(word) && !phrase.words.includes(word));
  const words = phrase.words.filter((word, index) => !brandWords.has(word) && !(saysBrand && !otherForm && index === final && final > 0 && productFillers.has(word)));
  const last = words.at(-1) === phrase.words[final] ? phrase.last : '';
  if (!words.length || wordsIn(words, rowWords, last, compact(own.trim()))) return true;
  const food = result.items[0]?.catalog_food_id ? findCatalogFoodById(result.items[0].catalog_food_id) : null;
  return Boolean(food?.aliases.some(alias => {
    const aliasWords = new Set(listWords(alias));
    const extra = [...aliasWords].filter(word => !phrase.words.includes(word) && !rowWords.has(word) && !listWords(brand).includes(word));
    return !extra.length && [...aliasWords].some(word => phrase.words.includes(word)) && wordsIn(words, new Set([...aliasWords, ...rowWords]), last);
  }));
}

type Indexed = { row: UsdaRow; words: Set<string>; head: Set<string>; tail: Set<string>; brand: Set<string> };
let indexed: Indexed[] | null = null;

function usdaIndex() {
  return indexed ??= usdaRows().map(row => {
    const name = row.n.replace(/\(includes[^)]*\)|,?\s*\bNFS\b|,\s*NS as to [^,]+/gi, '');
    const [head = '', ...tail] = name.split(',');
    return { row, words: new Set(listWords(name)), head: new Set(listWords(head)), tail: new Set(listWords(tail.join(' '))),
      brand: new Set(listWords([...(row.n.match(/\b[A-Z][A-Z'-]{3,}\b/g) ?? []), ...detectBrands(row.n).map(entry => entry.canonical)].join(' '))) };
  }).filter(entry => !/\b(?:baby|infant|toddler)\b/i.test(entry.row.n)
    // A chain's row in the survey data ("Cheeseburger (Burger King)") is older than the chain's own numbers.
    && !detectBrands(entry.row.n).some(brand => brand.kind === 'restaurant'));
}

/** Words that keep a row the same food. */
const sameFood = new Set(['raw', 'cooked', 'fresh', 'plain', 'regular', 'whole', 'filled', 'no', 'added', 'fat', 'not', 'eaten', 'skin', 'salt', 'without', 'from', 'made', 'with', 'as', 'to']);
/** The kind a food is filed under: "Fish, salmon", "Beef, steak", "Cheese, cheddar". */
const kinds = new Set(['fish', 'beef', 'pork', 'cheese', 'potato', 'bread', 'nut', 'shellfish', 'bean', 'cracker', 'oil', 'spice', 'crustacean', 'cereal', 'candy', 'ready', 'eat', 'pepper']);
const meat = /\b(?:beef|steak|pork|chicken|turkey|lamb|veal|fish|salmon|shrimp|crustaceans|tuna|cod|tilapia)\b/i;

/** How far a USDA row is from what was typed. Lower is closer. */
function distance(entry: Indexed, { words, last }: Phrase) {
  const extra = (set: Set<string>) => [...set].filter(word => !words.includes(word) && !(last && word.startsWith(last)) && !/^\d+$/.test(word));
  const head = extra(entry.head).reduce((sum, word) => sum + (kinds.has(word) || sameFood.has(word) ? 0.5 : 3), 0);
  const tail = extra(entry.tail).filter(word => !entry.head.has(word)).reduce((sum, word) => sum + (sameFood.has(word) ? 0.3 : 1), 0);
  // "Rice, white" reads better for "white rice" than a dish that only contains rice.
  const inHead = words.some(word => entry.head.has(word)) || kinds.has([...entry.head][0] ?? '');
  const wholeWord = words.every(word => entry.words.has(word));
  const rawMeat = /\braw\b/i.test(entry.row.n) && !/from raw/i.test(entry.row.n) && meat.test(entry.row.n) && !words.includes('raw');
  const usual = /\bNFS\b|\bNS as to\b/.test(entry.row.n);
  const otherBrand = entry.brand.size && !words.some(word => entry.brand.has(word));
  return head + tail + (otherBrand ? 3 : 0) + (inHead ? 0 : 4) + (wholeWord ? 0 : 1) + (rawMeat ? 6 : 0) + (usual ? -0.5 : 0) + (entry.row.t === 'S' ? 2 : 0);
}

const plainUnit = /^1 (cup|slice|piece|egg|patty|link|tablespoon|teaspoon|bar|sandwich|taco|burrito|bagel|muffin|cookie|roll|can|bottle|breast|thigh|fillet)\b(?:,.*)?$/;

function usdaResult(row: UsdaRow, phrase: Phrase): FoodSearchResult | null {
  const { amount } = phrase;
  const usual = row.m.find(([text]) => /^quantity not specified$/i.test(text))?.[1];
  const stated = amount.stated || amount.unit || amount.size ? usdaPortion(row, { ...amount, name: phrase.name }) : null;
  // Without a usual amount on file, a portion someone would eat: not one grape, and not a cup of oil.
  const sensible = row.m.filter(([, weight]) => weight * row.p[0]! / 100 <= 800 && (weight >= 25 || weight * row.p[0]! / 100 >= 40));
  const [text, grams] = row.m.find(([portion, weight]) => usual && Math.abs(weight - usual) < 0.5 && plainUnit.test(portion))
    ?? (usual ? ['Quantity not specified', usual] as const : sensible.find(([portion]) => plainUnit.test(portion)) ?? sensible[0] ?? row.m[0] ?? ['100 g', 100]);
  const unit = text.match(plainUnit)?.[1];
  const portion = stated ?? { grams, quantity: 1, unit: unit === 'tablespoon' ? 'tbsp' : unit === 'teaspoon' ? 'tsp' : unit ?? 'serving', portionText: text, typicalAmount: true };
  const item = usdaTableItem({ row, ...portion }, phrase.text, '');
  // USDA files frosted flakes as "Cereal, corn flakes, flavored", which doesn't look like what was typed.
  const renamed = phrase.words.length > 1 && findUsdaRow(phrase.name)?.f === row.f && !wordsIn(phrase.words, new Set(listWords(row.n)), phrase.last);
  if (renamed) item.food_name = `${phrase.name[0]!.toUpperCase()}${phrase.name.slice(1)} (${item.food_name})`;
  // These are choices the person didn't name exactly, so none of them claims a match.
  return listResult(`usda:${row.f}`, item.food_name, { ...item, confidence_label: 'Estimated', is_trusted: false });
}

function listResult(id: string, name: string, item: FoodSearchResult['items'][number]): FoodSearchResult {
  return {
    id: `bundled:${id}`, name, brand: null, restaurant: null,
    sourceLabel: 'Estimated', sourceType: item.source_type ?? null, sourceName: item.source_name ?? null,
    providerId: item.provider_used ?? 'package-label', servingQuantity: item.quantity, servingUnit: item.unit,
    calories: Math.round(item.calories), protein: Math.round(item.protein), carbs: Math.round(item.carbs), fat: Math.round(item.fat),
    barcode: null, mealType: 'snack', confidenceScore: 0.7, estimated: true, needsReview: true,
    reason: item.normalizedGrams ? `About ${Math.round(item.normalizedGrams)} g.` : null, sourceReusableMealId: null, items: [item],
  };
}

/** A package label or checked USDA dish for this name and amount. */
function sourcedServing(name: string, phrase: Phrase, shownAs?: string): FoodSearchResult | null {
  const { amount } = phrase;
  const units = amount.unit || amount.stated ? [amount.unit ?? ''] : ['serving', ''];
  for (const unit of units) {
    const serving = spokenServing({ name, quantity: amount.quantity, unit, modifiers: amount.size ? [`size: ${amount.size}`] : [] });
    if (!serving) continue;
    const { grams, sourceName, sourceId, note, ...nutrition } = serving;
    const usda = sourceName === 'USDA FoodData Central';
    const row = usda ? usdaRowById(Number(sourceId)) : null;
    if (row && !(amount.stated || amount.unit || amount.size) && row.m.some(([text]) => /^quantity not specified$/i.test(text))) return usdaResult(row, phrase);
    const label = sourceName.endsWith(' package label') ? sourceName.slice(0, -' package label'.length) : null;
    const typed = `${name[0]?.toUpperCase() ?? ''}${name.slice(1)}`;
    const title = shownAs ?? label ?? (row ? usdaDisplayName(row.n) : typed);
    return listResult(usda ? `usda:${sourceId}` : `label:${sourceId}`, title, {
      food_name: title, quantity: amount.quantity, unit: unit || 'serving', ...nutrition, notes: note, is_trusted: false,
      source_type: 'GENERIC_REFERENCE', source_name: sourceName, confidence_label: 'Estimated', original_user_text: phrase.text,
      provider_used: usda ? 'usda-fdc' : null, catalog_food_id: null, providerCandidateId: usda ? `usda:${sourceId}` : null,
      sourceId, normalizedGrams: grams, review_status: null,
    });
  }
  return null;
}

/** Package labels whose name carries the words, when at least one of them isn't an everyday food word. */
function labelRows(phrase: Phrase) {
  if (!phrase.words.some(word => word.length >= 3 && !isFoodWord(word))) return [];
  return (labelData.labels as Array<{ label: string; names: string[] }>)
    .filter(row => [row.label, ...row.names].some(name => wordsIn(phrase.words, new Set(listWords(name)), phrase.last, compact(name))))
    .flatMap(row => sourcedServing(row.names[0]!, phrase, row.label) ?? []);
}

function bundledRows(phrase: Phrase, withoutBrands: boolean): FoodSearchResult[] {
  // "cup noodles" is a product, not a cup of noodles.
  const product = sourcedServing(phrase.text, { ...phrase, amount: noAmount });
  const exact = product?.id.startsWith('bundled:label:') ? product : sourcedServing(phrase.name, phrase);
  const spoken = findUsdaRow(phrase.name);
  const labels = labelRows(phrase);
  const usda = phrase.words.join('').length < 3 ? [] : usdaIndex()
    .filter(entry => (!withoutBrands || !entry.brand.size) && wordsIn(phrase.words, entry.words, phrase.last))
    .map(entry => ({ entry, far: distance(entry, phrase) }))
    .sort((left, right) => left.far - right.far || left.entry.row.n.length - right.entry.row.n.length)
    .slice(0, maxBundled * 3);
  const nearest = usda[0]?.far ?? 0;
  const rows = usda.filter(({ far }) => far <= nearest + 5).flatMap(({ entry }) => usdaResult(entry.row, phrase) ?? []);
  return [exact ?? (spoken && !detectBrands(spoken.n).length && usdaResult(spoken, phrase)), ...labels, ...rows].filter((row): row is FoodSearchResult => Boolean(row));
}

const isOwn = (result: FoodSearchResult) => ['Custom', 'Favorite', 'Recent'].includes(result.sourceLabel) || Boolean(result.sourceReusableMealId)
  || /^(?:favorite|recent|custom):/.test(result.id) || Boolean(result.items[0]?.source_name?.startsWith('Custom food:'));
const isUsable = (result: FoodSearchResult) => !result.needsReview || result.items.every(item => item.confidence_label === 'Estimated');

function withReview(result: FoodSearchResult, reason: string): FoodSearchResult {
  return { ...result, needsReview: true, reason, items: result.items.map(item => ({
    ...item, confidence_label: item.confidence_label === 'Estimated' ? 'Estimated' as const : 'Needs Review' as const, review_status: 'required' as const, is_trusted: false,
  })) };
}

const doubt = /\s*This (?:record may not be the food|may not be the brand or product) you named\. Check it(?:'s the right item)? before saving\./g;

/** The engine doubts "20 oz coke" against Coca-Cola because of the amount. Without the amount it is the food that was named. */
function withoutAmountDoubt(result: FoodSearchResult, typed: Phrase): FoodSearchResult {
  if (result.reason === identityReason || !result.items.every(item => item.confidence_label === 'Estimated') || !result.items.some(item => item.notes?.match(doubt))
    || !coversPhrase(typed, result) || productConflict(typed.name, result.name, result.brand)) return result;
  return { ...result, reason: result.reason?.match(doubt) ? null : result.reason,
    items: result.items.map(item => ({ ...item, notes: item.notes?.replace(doubt, '') ?? null, review_status: null })) };
}

export const guessedSpelling = (result: FoodSearchResult) => withReview(result, 'This is a guess at the spelling. Check it is the food you meant.');

function dedupe(results: FoodSearchResult[]) {
  const seen = new Set<string>();
  return results.filter(result => {
    if (isOwn(result)) return !seen.has(result.id) && Boolean(seen.add(result.id));
    const [item] = result.items;
    const keys = [result.id,
      item?.catalog_food_id ? `catalog:${item.catalog_food_id}` : `name:${compact(`${result.brand ?? ''}${result.name}`)}`,
      `name:${compact(result.name)}:${result.calories}`,
      ...(item?.providerCandidateId ? [item.providerCandidateId] : [])];
    if (keys.some(key => seen.has(key))) return false;
    keys.forEach(key => seen.add(key));
    return true;
  });
}

let catalogText: Array<{ food: ReturnType<typeof getCatalogFoods>[number]; text: string }> | null = null;

/** Catalog foods that carry every word but never reached the results ("oatmeal creme pie"). */
function missedCatalogRows(response: FoodSearchResponse, phrases: Phrase[], query: string) {
  const present = new Set(response.results.map(result => result.id));
  const normalized = normalizeFoodQuery(query);
  catalogText ??= getCatalogFoods().map(food => ({ food, text: compact([food.canonicalName, food.brand ?? getNutritionSourceById(food.sourceId)?.brand ?? '', ...food.aliases].join(' ')) }));
  for (const phrase of phrases) {
    const starts = [...phrase.words, ...phrase.brands.map(brand => compact(brand.canonical))].map(word => word.slice(0, 3));
    const rows = catalogText.filter(({ text }) => starts.some(start => text.includes(start))).map(({ food }) => food).filter(food => {
      if (present.has(`catalog:${food.id}`)) return false;
      const brand = food.brand ?? getNutritionSourceById(food.sourceId)?.brand ?? null;
      return coversPhrase(phrase, { name: food.canonicalName, brand, restaurant: brand, items: [{ catalog_food_id: food.id }] })
        && !conflictsWithMenuSize(query, food);
    });
    if (rows.length) return finalizeSearchResults(rows.slice(0, maxRows).map(food => catalogFoodToSearchResult(food, normalized)), query)
      .map(result => phrase === phrases[0] || result.needsReview ? result : guessedSpelling(result));
  }
  return [];
}

export function buildSearchList<T extends FoodSearchResponse>(response: T, query: string): T {
  const typedOnly = /^\d{8,14}$/.test(query.trim());
  const phrases = typedOnly ? [] : phrasesFor(query, response.usedResolver ? response.normalizedQuery : null);
  if (!phrases.length) return { ...response, results: dedupe(response.results.filter(result => result.reason !== identityReason)) };
  const asked = phrases[0]!.amount;
  const vouches = (result: FoodSearchResult) => phrases.find(phrase => coversPhrase(phrase, result));

  // "8 count nuggets" is the plain nuggets before the grilled ones.
  const exactName = (result: FoodSearchResult) => phrases.some(phrase => listWords(result.name)
    .every(word => phrase.words.includes(word) || word === 'count' || listWords(result.brand ?? '').includes(word) || /^\d+$/.test(word)));

  const own = response.results.filter(isOwn);
  const named: FoodSearchResult[] = [];
  const unsure: FoodSearchResult[] = [];
  const loose: FoodSearchResult[] = [];
  for (const result of [...response.results, ...missedCatalogRows(response, phrases, query)].filter(result => !isOwn(result))) {
    const covered = Boolean(vouches(result));
    if (result.reason !== identityReason) {
      // "one burger of McDouble" has words the row doesn't, and still names all of it.
      if (covered || exactName(result)) (isUsable(result) ? named : unsure).push(result);
      // A database's own answer can use other words. A catalog row without the words is a different food.
      else if (!result.id.startsWith('catalog:')) loose.push(result);
      continue;
    }
    if (!covered) continue;
    // "3 eggs" is not three Egg McMuffins: an amount belongs to the food that was named.
    const food = result.items[0]?.catalog_food_id ? findCatalogFoodById(result.items[0].catalog_food_id) : null;
    if (asked.stated && food && result.servingQuantity !== food.servingQuantity) continue;
    unsure.push(result.restaurant && !queryNamesChain(query, result.restaurant)
      ? withReview(result, `This is from ${result.restaurant}. Pick it only if yours was too.`) : result);
  }

  let used = phrases[0]!;
  let bundled: FoodSearchResult[] = [];
  for (const phrase of phrases) {
    bundled = bundledRows(phrase, named.some(row => row.brand && row.id.startsWith('catalog:')));
    if (bundled.length) { used = phrase; break; }
  }
  // The exit check, without a name to compare: these rows already carry every word.
  bundled = finalizeSearchResults(bundled);

  const answered = named.length + bundled.length + unsure.length > 0;
  const leftovers = answered ? loose.filter(result => !result.needsReview) : loose;
  // "mac and cheese" is the dish first and Panera's bowl second, unless Panera was named.
  const saidBrands = phrases.flatMap(phrase => detectBrands(phrase.text));
  const unsaidBrand = (result: FoodSearchResult) => Boolean(result.brand) && !saidBrands.some(brand => recordHasBrand(brand, result.brand!))
    && !phrases.some(phrase => compact(phrase.text).includes(compact(result.brand!).replace(/s$/, '')));
  const said = [...named, ...unsure].filter(row => !unsaidBrand(row));
  const matched = dedupe([...own, ...named, ...bundled]);
  const fill = bundled.filter(row => matched.includes(row)).slice(0, maxBundled);
  const results = dedupe([...own, ...said.filter(exactName), ...said.filter(row => !unsure.includes(row)), ...fill, ...named.filter(unsaidBrand), ...unsure, ...leftovers]).slice(0, maxRows).map(result => (isOwn(result) ? result : withoutAmountDoubt(result, phrases[0]!)));

  const respelled = used !== phrases[0] || (!bundled.length && results.length > 0 && !results.some(result => isOwn(result) || coversPhrase(phrases[0]!, result)));
  const spelling = used !== phrases[0] ? used : phrases.slice(1).find(phrase => results.some(result => coversPhrase(phrase, result)));
  return {
    ...response,
    // The app says "Showing results for ..." when this differs from what was typed.
    normalizedQuery: respelled && spelling ? spelling.name : response.query,
    results,
    emptyMessage: results.length ? null : `No match for "${query.trim().slice(0, 60)}". Log it in chat and we'll estimate it, or create a custom food.`,
  };
}

/** Words around the food when someone types a sentence into search: "for my snack I had Oreo Thins". */
const sentence = /^(?:for (?:my |a )?(?:snack|breakfast|lunch|dinner|dessert),? )?i (?:just )?(?:ate|had|drank|finished(?: all)?|measured) (?=\S)/i;
export const withoutSentence = (query: string) => query.replace(sentence, '');

/** The query with a misspelled brand put right ("starbuks latte"), for a search that found nothing. */
export function respellBrand(query: string): string | null {
  let changed = false;
  const words = query.toLowerCase().split(/\s+/).map(word => {
    const plain = word.replace(/['’]/g, '');
    if (!/^[a-z]{5,}$/.test(plain) || isFoodWord(plain)) return word;
    const limit = plain.length >= 8 ? 2 : 1;
    const near = brandLexicon.flatMap(brand => brand.aliases).filter(alias => /^[a-z]{5,}$/.test(alias) && alias[0] === plain[0])
      .map(alias => ({ alias, far: edits(plain, alias) })).filter(({ far }) => far > 0 && far <= limit).sort((left, right) => left.far - right.far);
    if (!near[0]) return word;
    changed = true;
    return near[0].alias;
  });
  return changed ? words.join(' ') : null;
}
