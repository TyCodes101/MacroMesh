import type { ParsedFoodItem } from '@/lib/ai/types';

/**
 * Short follow-ups that mean something only next to the card: "chicken ones" after tacos, "with a bun" after a
 * hot dog, "more rice". The AI reads these. Without it they became rows of their own ("Chicken Ones", 300
 * calories), so this says what each one asks for and leaves the lookup to the usual path.
 */
export type ShortFollowUp =
  /** `loose` could also be a new food ("pepperoni"), so it only counts when the message didn't log one. `named` has to be in the food found. */
  | { kind: 'replace'; index: number; food: string; loose?: boolean; named?: string }
  | { kind: 'add'; foods: string[]; loose?: boolean }
  | { kind: 'say'; message: string; add?: string[] }
  | { kind: 'ask'; index: number }
  | { kind: 'which' };

type Row = Pick<ParsedFoodItem, 'food_name' | 'quantity' | 'unit'>;

const opener = /^(?:(?:oh|oops|wait|ah|and|btw|also|ok|okay|actually|sorry|no|um)[\s,]+)*/;
const amount = String.raw`(?:\d+(?:\.\d+)?|\d+/\d+|an?|half(?: an?)?|one|two|three|four|five|six|seven|eight|nine|ten)`;
const measure = String.raw`(?:slices?|pieces?|strips?|cups?|oz|ounces?|g|grams?|scoops?|tbsps?|tsps?|servings?|bowls?|links?|cans?|bottles?)`;
const brandWord = /^[a-z][a-z' .&-]{2,24}$/;
const kindWord = /^[a-z][a-z-]*(?: [a-z][a-z-]*)?$/;
const notKind = /\b(?:it|that|this|them|same|more|less|good|great|bad|ok|okay|yes|yeah|yep|no|nope|none|thanks|thank|done|save|log|big|small|medium|large|huge|half|one|two|little|only|just|enough|nothing|everything|all|delicious|cold|hot|today|yesterday|breakfast|lunch|dinner|snack|homemade|takeout|what|how|why|help|hello|hi|hey|dry|juicy|tasty|bland|salty|sweet|burnt|gross|fine|amazing|leftover|double|triple|last|first|second|third|start|over|new|reset|clear|scratch|nevermind|never|mind|stop|cool|nice|sure|perfect|awesome|right|correct|yum|yummy|lol|hmm|exactly|agreed|looks|wrong|undo|remove|delete|cancel)\b/;

const single = (word: string) => word.replace(/(?<=[^s])s$/, '');
const wordsOf = (text: string) => (text.toLowerCase().match(/[a-z]+/g) ?? []).map(single);
/** "Tacos" and "Chicken fried rice" are kinds of taco and rice: the last word names the food. */
const headOf = (row: Row) => row.food_name.toLowerCase().replace(/\s*[,(].*$/, '').replace(/^(?:slices?|pieces?|cups?|bowls?) of /, '').trim();

/** The one row whose name holds every word, or null when none or several do. */
export function rowNamed(rows: Row[], text: string) {
  const words = wordsOf(text);
  const found = rows.map((row, index) => ({ index, name: wordsOf(row.food_name) })).filter(({ name }) => words.length && words.every((word) => name.includes(word)));
  return found.length === 1 ? found[0]!.index : null;
}

const otherNames: Record<string, string> = { coke: 'cola', soda: 'cola', oj: 'orange juice', pb: 'peanut butter' };

/** The one row this names as a whole food. "Cheese" is cheddar cheese, not a cheese pizza. */
export function rowCalled(rows: Row[], text: string) {
  const said = wordsOf(otherNames[text.trim()] ?? text);
  const head = said.at(-1);
  if (!head) return null;
  const named = rows.map((row, index) => ({ index, all: wordsOf(row.food_name), name: wordsOf(headOf(row).replace(/\s+with(?:out)?\s.*$/, '')).filter((word) => !/^(?:slice|piece|classic|large|medium|small)$/.test(word)) }))
    .filter(({ all, name }) => name.at(-1) === head && said.every((word) => all.includes(word)));
  if (named.length < 2) return named[0]?.index ?? null;
  // "Rice" beside fried rice is the row called only that.
  const exact = named.filter(({ name }) => name.join(' ') === said.join(' '));
  return exact.length === 1 ? exact[0]!.index : null;
}

const meat = /^(?:chicken|beef|steak|pork|turkey|shrimp|fish|tofu|sausage|ham|tuna|veggie|bean)\b/;

/** The kind of food at the count on the card: 3 tacos that were chicken are 3 chicken tacos. */
function atItsCount(row: Row, kind: string) {
  const name = headOf(row);
  // Beef tacos that were chicken are chicken tacos, not chicken beef tacos.
  const plain = meat.test(kind) ? name.replace(new RegExp(`${meat.source}\\s+(?=[a-z])`), '') : name.replace(/^(?:whole|skim|white|regular|plain)\s+(?=[a-z])/, '');
  const food = wordsOf(name).includes(single(kind)) ? name : `${kind} ${plain}`;
  const unit = row.unit.toLowerCase();
  if (new RegExp(`^${measure}$`).test(unit) && !/^servings?$/.test(unit)) return `${row.quantity} ${row.unit} ${food}`;
  return row.quantity === 1 ? food : `${row.quantity} ${food}`;
}

/** What people put on or in a food, at the amount they usually mean when they don't say one. */
export function extraFood(text: string, base: string) {
  const extra = text.replace(/^(?:some|a (?:little|bit of|splash of|side of)|the)\s+/, '').trim();
  const sugars = extra.match(new RegExp(`^(${amount})\\s+sugars?$`));
  if (sugars) return `${sugars[1]} tsp sugar`;
  if (/^sugar$/.test(extra)) return '1 tsp sugar';
  if (/^(?:an?\s+|1\s+)?bun$/.test(extra)) return /\bhot ?dog|sausage|brat/.test(base) ? '1 hot dog bun' : '1 hamburger bun';
  if (/^(?:jelly|jam|butter|mayo|mayonnaise|honey|ketchup|mustard|syrup|cream)$/.test(extra)) return `1 tbsp ${extra}`;
  if (/^milk$/.test(extra) && /\b(?:coffee|tea)\b/.test(base)) return '2 tbsp milk';
  return extra;
}

export function readShortFollowUp(message: string, rows: Row[]): ShortFollowUp | null {
  if (!rows.length || message.length > 60 || /[?\n]/.test(message)) return null;
  const text = message.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  const said = text.replace(opener, '');
  const only = rows.length === 1 ? rows[0]! : null;

  // "More rice" doesn't say how much, so it can't be logged.
  const sized = said.match(/^(?:(?:a (?:bit|little)|some|way|a lot)\s+)?(?:more|less|extra|fewer)\s+([a-z][a-z ]*)$/);
  if (sized) {
    const index = rowNamed(rows, sized[1]!);
    return index === null ? null : { kind: 'ask', index };
  }

  // "The toast had butter" adds butter. It isn't more toast.
  const had = said.match(/^(?:the |my )?([a-z][a-z ]*?) (?:also )?(?:had|has|came with) (?:some |an? (?:little|bit of) |a )?([a-z]+(?: [a-z]+)?)(?: (?:on|in) (?:it|top|them))?$/);
  const holder = had && !/^(?:it|that|this|they|i|we|which)$/.test(had[1]!) && !notKind.test(had[2]!) && !/\b(?:calories|cal|cals|protein|carbs?|fat|and|with|extra|without)\b/.test(had[2]!) ? rowCalled(rows, had[1]!) : null;
  if (had && holder !== null) return only ? readShortFollowUp(`with ${had[2]}`, rows) : { kind: 'add', foods: [extraFood(had[2]!, headOf(rows[holder]!))] };

  // "Its 3 slices of the bacon" and "2 slices with butter" give a food on the card its amount.
  const counted = said.match(new RegExp(`^(?:it'?s|its|it was|was|i had|had)\\s+(${amount}\\s+${measure})\\s+of\\s+(?:the\\s+)?([a-z][a-z ]*)$`));
  const countedRow = counted ? rowNamed(rows, counted[2]!) : null;
  if (counted && countedRow !== null) return { kind: 'say', message: `make the ${headOf(rows[countedRow]!)} ${counted[1]}` };
  const countedWith = only && said.match(new RegExp(`^(${amount}\\s+(${measure}))\\s+with\\s+([a-z][a-z ]*)$`));
  if (only && countedWith && single(countedWith[2]!) === single(only.unit.toLowerCase())) {
    return { kind: 'say', message: `make the ${headOf(only)} ${countedWith[1]}`, add: [extraFood(countedWith[3]!, headOf(only))] };
  }

  // "Coffee", then "with 2 sugars". "Burger", then "it had cheese on it".
  const extras = said.match(/^(?:with|plus|it had|it came with|had)\s+(.+?)(?:\s+(?:on|in|with)\s+(?:it|them|top|that))?$/) ?? (/^and\s/.test(text) ? said.match(/^(.+)$/) : null);
  if (only && extras && !/\b(?:calories|cal|cals|kcal|protein|carbs?|fat|no|without|not|twice|double|triple|times|half|as much|as many)\b/.test(extras[1]!)) {
    const foods = extras[1]!.split(/\s*,\s*(?:and\s+)?|\s+and\s+/).filter(Boolean).map((part) => extraFood(part, headOf(only)));
    if (foods.length === 1 && foods[0] === 'cheese' && /\bburger$/.test(headOf(only))) return { kind: 'replace', index: 0, food: atItsCount({ ...only, food_name: 'cheeseburger' }, 'cheeseburger') };
    if (foods.length <= 4 && foods.every((food) => /^[\w/. '-]+$/.test(food))) return { kind: 'add', foods, loose: true };
  }

  // "No cream" with coffee with cream on the card leaves coffee.
  const without = text.match(/^(?:no|without|minus|hold the)\s+(?:the\s+)?([a-z][a-z ]*)$/);
  const parts = only && headOf(only).match(/^(.+?)\s+with\s+(.+)$/);
  if (only && without && parts && wordsOf(parts[2]!).join(' ') === wordsOf(without[1]!).join(' ')) return { kind: 'replace', index: 0, food: atItsCount({ ...only, food_name: parts[1]! }, parts[1]!) };

  // "No bun" and "no cheese" take something off. Read as a kind, they made a "bun hot dog" and a cheeseburger.
  if (without && !/\sones?$/.test(text)) return null;

  // "And mustard" with a hot dog and a bun on the card.
  const topping = !only && text.match(/^(?:and|plus|with)\s+((?:some\s+)?[a-z][a-z ]*)$/);
  if (topping && !notKind.test(topping[1]!) && !/\b(?:and|with|calories|protein|carbs|fat)\b/.test(topping[1]!)) return { kind: 'add', foods: [extraFood(topping[1]!, headOf(rows[0]!))], loose: true };

  // "16 oz" after a banana and a spoon of peanut butter could be either one.
  const bare = !only && said.match(/^(?:it was |about )?\d+(?:\.\d+)?\s*(oz|ounces?|g|grams?|cups?)$/);
  if (bare && !rows.some((row) => single(row.unit.toLowerCase()).replace(/^ounce$/, 'oz').replace(/^gram$/, 'g') === single(bare[1]!).replace(/^ounce$/, 'oz').replace(/^gram$/, 'g'))) return { kind: 'which' };

  // "6 from wendys" says how many and whose.
  const from = only && said.match(new RegExp(`^(?:(${amount})\\s+)?from\\s+(.+)$`));
  if (only && from && brandWord.test(from[2]!) && !/^(?:the|a|my|home|work|last|yesterday|this)\b/.test(from[2]!)) {
    return { kind: 'replace', index: 0, food: `${from[1] ?? (only.quantity === 1 ? '' : only.quantity)} ${from[2]} ${headOf(only)}`.trim() };
  }

  // "Chicken ones", "the steak was ribeye", "2 scoops chocolate", "pepperoni" and "large one" say which kind.
  const wasKind = said.match(/^(?:the\s+)?([a-z][a-z ]*?)\s+(?:was|were|is|are)\s+(?:an?\s+)?([a-z][a-z-]*)$/);
  const wasRow = wasKind && !/^(?:it|that|this|they|those|these)$/.test(wasKind[1]!) ? rowNamed(rows, wasKind[1]!) : null;
  if (wasKind && wasRow !== null && !notKind.test(wasKind[2]!)) return { kind: 'replace', index: wasRow, food: atItsCount(rows[wasRow]!, wasKind[2]!), named: wasKind[2]! };
  if (!only) return null;
  const size = said.match(/^(?:it was |a |the )*(small|medium|large)(?: one| size)?$/);
  if (size) {
    const name = headOf(only);
    const resized = /\b(?:small|medium|large)\b/.test(name) ? name.replace(/\b(?:small|medium|large)\b/, size[1]!) : `${size[1]} ${name}`;
    return { kind: 'replace', index: 0, food: `${only.quantity === 1 ? '' : `${only.quantity} `}${resized}` };
  }
  const scooped = said.match(new RegExp(`^(${amount}\\s+${measure})\\s+(?:of\\s+)?([a-z]+)$`));
  if (scooped && !notKind.test(scooped[2]!) && !wordsOf(headOf(only)).includes(single(scooped[2]!))) return { kind: 'replace', index: 0, food: `${scooped[1]} ${scooped[2]} ${headOf(only)}`, loose: true, named: scooped[2]! };
  const kind = said.match(/^(?:it was |they were |the )?(.+?)( ones?)?$/);
  if (kind && kindWord.test(kind[1]!) && !notKind.test(kind[1]!)) return { kind: 'replace', index: 0, food: atItsCount(only, kind[1]!), loose: !kind[2], named: kind[1]! };
  return null;
}

/** "Swap the fries for a side salad" names the row and the food that takes its place. */
export function readSwap(message: string, rows: Row[]) {
  const swap = message.toLowerCase().match(/^(?:swap|replace|change) (?:the |my )?(.+?) (?:for|with|to) (?:an? )?([a-z0-9][\w' -]*)$/);
  const index = swap ? rowNamed(rows, swap[1]!) : null;
  return swap && index !== null ? { index, food: swap[2]! } : null;
}

/** "Spicy" isn't logged when the food found is the plain one. */
export const holdsWords = (name: string, words: string) => wordsOf(words).every((word) => wordsOf(name).includes(word));

/** A row named after the sentence instead of a food: "It Had Cheese", "Its 3 Slices Of The Bacon", "With Meat Sauce". */
export const namedAfterSentence = (name: string) => /^(?:with|it|its|it's|they|was|more|less|fewer|and|plus|from)\s+\S|\sones$/i.test(name);
