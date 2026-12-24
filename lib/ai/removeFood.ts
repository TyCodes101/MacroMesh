import { everydayFoodWords } from '@/lib/nutrition/unknownFood';
import { isCommonFoodWord } from '@/lib/nutrition/trust/foodVocabulary';
import { singular } from '@/lib/nutrition/usdaTable';

/**
 * "Remove the chicken" must take out the chicken and nothing else. A food is removed only when the words
 * clearly name one row. When they name part of a dish, several rows or nothing on the card, the meal stays
 * as it is and the reply says why.
 */

type Row = { food_name: string; userTextSpan?: string | null; quantity?: number | null; unit?: string | null };

export type Removal =
  | { kind: 'remove'; indexes: number[] }
  | { kind: 'reduce'; index: number; quantity: number }
  | { kind: 'reply'; reply: string };

const filler = new Set(['a', 'an', 'the', 'of', 'my', 'that', 'this', 'those', 'these', 'some', 'all', 'please', 'pls', 'nvm', 'too', 'also', 'and', 'or', 'with', 'both', 'actually', 'now', 'row', 'item']);
const mealWords = /^(?:meal|order|lunch|dinner|breakfast|snack|list|log|plate|card|review|it|that|this|there|here)$/;
const dishNouns = new Set(['sandwich', 'soup', 'salad', 'burrito', 'bowl', 'wrap', 'pizza', 'burger', 'cheeseburger', 'hamburger', 'omelet', 'omelette', 'smoothie', 'shake', 'taco', 'quesadilla', 'casserole', 'pie', 'cake', 'sub', 'stew', 'curry', 'lasagna', 'roll', 'plate', 'platter', 'bagel', 'toast', 'latte', 'coffee']);
const measured = /^(?:g|grams?|kg|oz|ounces?|fl oz|fluid ounces?|lbs?|pounds?|ml|l|lit(?:er|re)s?|cups?|tbsps?|tablespoons?|tsps?|teaspoons?)$/i;
const counts: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
const alias: Record<string, string[]> = {
  noodle: ['pasta'], spaghetti: ['pasta'], penne: ['pasta'], pasta: ['spaghetti', 'penne', 'noodle', 'macaroni'], guac: ['guacamole'], guacamole: ['guac'],
  fry: ['fries'], fries: ['fry'], soda: ['coke', 'cola', 'pepsi', 'sprite'], coke: ['cola', 'coca'], oj: ['orange'], pb: ['peanut'], burger: ['cheeseburger', 'hamburger', 'mcdouble', 'whopper'],
  cheese: ['cheddar', 'swiss', 'mozzarella', 'provolone', 'parmesan', 'feta', 'gouda', 'brie'],
  veggie: ['vegetable'], vegetable: ['veggie'], mayo: ['mayonnaise'], oat: ['oatmeal'], oats: ['oatmeal'], toast: ['toasted'], oatmeal: ['oat', 'oats'],
};

/** The words that name a food, singular, without filler such as "the" and "of". */
export const nameWords = (text: string) => text.toLowerCase().replace(/[’']s\b/g, '').replace(/[^a-z0-9]+/g, ' ').trim().split(' ')
  .filter((word) => word && !filler.has(word)).map((word) => singular(word));
const list = (names: string[], joiner: string) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} ${joiner} ${names.at(-1)}`);
const has = (row: Set<string>, word: string) => row.has(word) || (alias[word] ?? []).some((other) => row.has(other) || row.has(singular(other)));

/** The words after "remove", or null when the message isn't only a request to take food out. */
export function removalTarget(message: string): { target: string; from: string | null } | null {
  const text = message.toLowerCase().trim().replace(/[.!]+$/, '')
    .replace(/^(?:(?:nvm|nevermind|never mind|actually|ok|okay|oh|wait|please|can you|could you)[,\s]+)+/, '');
  const taken = text.match(/^take\s+(?:off|out|away)\s+(.+)$/) ?? text.match(/^(?:remove|delete|drop|get rid of|skip|scratch|leave out)\s+(.+)$/)
    // "I never ate the rice", "didn't have the eggs", "skipped the coke".
    ?? text.match(/^(?:i\s+)?(?:(?:didn[’']?t|did not|never)\s+(?:actually\s+|really\s+|even\s+)?(?:have|had|eat|ate|drink|drank|get|got|order|ordered)|skipped)\s+(?:any\s+(?:of\s+)?)?(.+)$/);
  const lifted = taken ? null : text.match(/^take\s+(.+?)\s+(?:off|out)(?:\s+(?:of\s+)?(.+))?$/);
  if (!taken && !lifted) return null;
  // Another edit in the same message, or a question, belongs to the general editor.
  if (/\?|\b(?:add|change|make|swap|replace|instead|but|then|because|save|log|(?<!did )not|everything|whole|meal type)\b/.test(text)) return null;
  if (lifted) return { target: lifted[1]!, from: lifted[2] ?? null };
  const from = taken![1]!.match(/^(.+?)\s+(?:from|off(?:\s+of)?|out of|on|in)\s+(.+)$/);
  return from ? { target: from[1]!, from: from[2]! } : { target: taken![1]!, from: null };
}

type Match = { kind: 'one'; index: number } | { kind: 'many'; indexes: number[] } | { kind: 'part'; index: number } | { kind: 'none' };

export function matchRow(target: string, rows: Row[]): Match {
  const wanted = [...new Set(nameWords(target))];
  if (!wanted.length) return { kind: 'none' };
  const described = rows.map((row) => {
    const head = nameWords(row.food_name.split(/,|\(|\bwith\b|\bw\//i)[0]!);
    return { name: nameWords(row.food_name), head, all: new Set([...nameWords(row.food_name), ...head]), said: new Set(nameWords(row.userTextSpan ?? '')) };
  });
  const one = (indexes: number[]): Match | null => (indexes.length === 1 ? { kind: 'one', index: indexes[0]! } : indexes.length ? { kind: 'many', indexes } : null);
  const where = (test: (row: (typeof described)[number]) => boolean) => described.flatMap((row, index) => (test(row) ? [index] : []));

  const same = (row: string[]) => row.length === wanted.length && wanted.every((word) => row.includes(word));
  const exact = one(where((row) => same(row.name) || same(row.head)));
  if (exact) return exact;

  // Every word fits, and for a dish the words include the dish itself: "turkey" doesn't name a turkey sandwich.
  const covers = (row: (typeof described)[number]) => wanted.every((word) => has(row.all, word));
  const namesRow = (row: (typeof described)[number]) => {
    const noun = row.head.at(-1) ?? '';
    return wanted.some((want) => has(new Set(row.head), want))
      && (!dishNouns.has(noun) || wanted.some((want) => has(new Set([noun]), want)));
  };
  // The meatballs are part of "spaghetti and meatballs". "The mac" is all of the mac and cheese.
  const second = (row: Row) => new Set(nameWords(row.food_name.split(/\s+(?:and|&)\s+/i).slice(1).join(' ')));
  const first = (row: Row) => new Set(nameWords(row.food_name.split(/\s+(?:and|&)\s+/i)[0]!));
  const secondHalf = (index: number) => wanted.every((word) => second(rows[index]!).has(word) && !first(rows[index]!).has(word));
  const named = one(where((row) => covers(row) && namesRow(row)).filter((index) => !secondHalf(index)));
  if (named) return named;
  // "French fries" for a row called "Fries": the row has nothing the person didn't say.
  const shorter = one(where((row) => row.head.length > 0 && row.head.every((word) => has(new Set(wanted), word)) && has(new Set(row.head), wanted.at(-1)!)));
  if (shorter) return shorter;
  const part = where(covers);
  if (part.length) return part.length === 1 ? { kind: 'part', index: part[0]! } : { kind: 'many', indexes: part };
  // The name was changed by the lookup, but the row still knows the words it came from.
  const said = where((row) => wanted.every((word) => row.said.has(word)) && !described.some((other) => other !== row && wanted.every((word) => other.said.has(word))));
  return one(said) ?? { kind: 'none' };
}

export function resolveRemoval(message: string, rows: Row[]): Removal | null {
  const asked = rows.length ? removalTarget(message) : null;
  if (!asked) return null;
  // "it" and "the last one" are answered from the conversation, not from names.
  if (/^(?:it|that|this|them|those|these|(?:the\s+)?(?:last|first|second|third|other)\b.*)$/.test(asked.target.trim())) return null;
  // "Remove all" and "delete the meal" clear the card, which has its own handler.
  if (nameWords(asked.target).every((word) => mealWords.test(word))) return null;
  const fromMeal = !asked.from || nameWords(asked.from).every((word) => mealWords.test(word));
  const amount = asked.target.match(/^(\d+|one|two|three|four|five|six)\s+(?:of\s+)?(.+)$/);
  if (!amount && /\d|^(?:half|a quarter|some|a bit|a little)\b/.test(asked.target)) return null;
  // The Chipotle bowl editor can take cheese out of its own recipe.
  if (/\bcheese\b/.test(asked.target) && rows.some((row) => /chipotle|bowl/i.test(row.food_name))) return null;
  const target = amount ? amount[2]! : asked.target;
  const shown = nameWords(target).length ? target.replace(/^(?:the|my|that|this|those|these|all(?:\s+the)?)\s+/, '').replace(/\s+(?:please|pls|too|nvm)$/, '') : target;

  const single = matchRow(target, rows);
  if (single.kind === 'one') {
    const count = amount ? counts[amount[1]!] ?? Number(amount[1]) : null;
    const row = rows[single.index]!;
    const logged = row.quantity ?? 1;
    // One egg out of "100 g of egg" is not 99 g.
    if (count && measured.test(row.unit?.trim() ?? '')) {
      return { kind: 'reply', reply: `${row.food_name} is on the card as ${Math.round(logged * 100) / 100} ${row.unit!.trim()}, so I can't tell how much ${amount![1]} is. Nothing changed. Edit its amount on the card, or say “remove ${row.food_name}” to take all of it out.` };
    }
    return count && logged > count ? { kind: 'reduce', index: single.index, quantity: logged - count } : { kind: 'remove', indexes: [single.index] };
  }
  const pieces = target.split(/\s*,\s*(?:and\s+)?|\s+and\s+|\s*&\s*/).filter((piece) => nameWords(piece).length);
  if (pieces.length > 1 && single.kind === 'none') {
    const found = pieces.map((piece) => matchRow(piece, rows));
    if (found.every((match) => match.kind === 'one')) {
      return { kind: 'remove', indexes: [...new Set(found.map((match) => (match as { index: number }).index))] };
    }
  }
  if (single.kind === 'many') {
    const names = [...new Set(single.indexes.map((index) => rows[index]!.food_name))];
    if (names.length === 1) return { kind: 'remove', indexes: [single.indexes.at(-1)!] };
    return { kind: 'reply', reply: `More than one food matches ${shown}, so I didn't remove anything. Say ${list(names.map((name) => `“remove ${name}”`), 'or')}.` };
  }
  const holder = fromMeal ? null : matchRow(asked.from!, rows);
  const dish = single.kind === 'part' ? rows[single.index] : holder?.kind === 'one' ? rows[holder.index] : null;
  if (dish) {
    return { kind: 'reply', reply: `${dish.food_name} is one food on the card, so I can't take just the ${shown} out. Nothing changed. Edit its numbers on the card, or say “remove ${dish.food_name}” to take all of it out.` };
  }
  // Only a food we recognize is certainly missing. Other words ("my drink") go to the assistant.
  const recognized = pieces.every((piece) => nameWords(piece).some((word) => !/^(?:drink|food|side|topping|dessert|snack|thing|stuff|beverage)$/.test(word) && (isCommonFoodWord(word) || everydayFoodWords().has(word))));
  if (!recognized) return null;
  const missing = pieces.filter((piece) => matchRow(piece, rows).kind === 'none').map((piece) => piece.replace(/^(?:the|my)\s+/, ''));
  return { kind: 'reply', reply: `I don't see ${list(missing.length ? missing : [shown], 'or')} in this meal, so nothing changed. It has ${list(rows.map((row) => row.food_name), 'and')}.` };
}
