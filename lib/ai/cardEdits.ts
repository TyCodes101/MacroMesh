import type { CountCorrection } from '@/lib/ai/mealContract';
import { extraFood, rowCalled } from '@/lib/ai/shortFollowUp';
import { matchRow } from '@/lib/ai/removeFood';
import type { ParsedFoodItem } from '@/lib/ai/types';

/**
 * Follow-ups about several foods on the card at once: "remove the eggs and toast", "only the toast",
 * "double everything", "3 eggs and 2 toast". Each one only counts when every food it names is one row on
 * the card. A row it doesn't mean to change is never touched.
 */
export type CardEdit = { kind: 'drop'; indexes: number[] } | { kind: 'resize'; changes: Map<number, CountCorrection> } | { kind: 'say'; reply: string };

type Row = Pick<ParsedFoodItem, 'food_name' | 'quantity' | 'unit'>;

const counts: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const count = String.raw`(\d{1,2}(?:\.\d+)?|${Object.keys(counts).join('|')})`;
const numberOf = (text: string) => counts[text] ?? Number(text);
const whole = String.raw`(?:everything|both|both of (?:them|those)|all|all of (?:it|them|those)|the (?:whole|entire) (?:thing|meal)|the meal|them both|them all)`;
const lead = /^(?:(?:oh|oops|wait|ok|okay|actually|sorry|no|please|i mean|i meant)[\s,]+)*/;
const single = (unit: string) => unit.toLowerCase().replace(/(?<=[^s])s$/, '');

/** Every food in "the eggs and toast" as a row, or null when one of them isn't on the card. */
function rowsIn(rows: Row[], text: string) {
  const found = text.split(/\s*,\s*(?:and\s+)?|\s+and\s+|\s*&\s*/).map((name) => rowCalled(rows, name.replace(/^(?:the|my)\s+/, '')));
  return found.length && found.every((index) => index !== null) && new Set(found).size === found.length ? found as number[] : null;
}

/** "3 eggs and 2 toast" or "eggs 3 toast 2" with exactly those foods on the card. */
function recounted(rows: Row[], text: string) {
  const front = text.split(/\s*,\s*(?:and\s+)?|\s+and\s+|\s*&\s*/).map((part) => part.match(new RegExp(`^${count}\\s+([a-z][a-z ]*)$`))).map((match) => match && [match[1]!, match[2]!]);
  const back = [...text.matchAll(new RegExp(`(?:^|[\\s,]+)(?:and\\s+)?([a-z][a-z ]*?)\\s+(\\d{1,2})(?=$|[\\s,]+[a-z])`, 'g'))];
  // "12 wings 2 beers", with nothing between the foods.
  const run = text.split(/(?:\s*,\s*|\s+)(?:and\s+)?(?=\d)/).map((part) => part.match(/^(\d{1,2})\s+([a-z][a-z ]*)$/));
  const pairs = front.every(Boolean) ? front as string[][] : run.every(Boolean) ? run.map((match) => [match![1]!, match![2]!]) : back.map((match) => match[0]).join('') === text ? back.map((match) => [match[2]!, match[1]!]) : [];
  if (pairs.length < 2) return null;
  const changes = new Map<number, CountCorrection>();
  for (const [amount, name] of pairs) {
    const [, unit, food] = name!.match(/^(slices?|pieces?|cups?|bowls?|strips?|cans?|glass(?:es)?)\s+(?:of\s+)?(.+)$/) ?? [];
    // "3 eggs 4 strips": the strips are the only food on the card that comes in slices.
    const sliced = /^(?:strips?|slices?|pieces?)$/.test(name!) ? rows.flatMap((row, at) => (/^(?:strips?|slices?|pieces?)$/i.test(row.unit) || /\bbacon\b/i.test(row.food_name) ? [at] : [])) : [];
    const index = sliced.length === 1 ? sliced[0]! : rowCalled(rows, (food ?? name!).replace(/^(?:the|my)\s+/, ''));
    if (index === null || changes.has(index) || (unit && single(unit) !== single(rows[index]!.unit))) return null;
    changes.set(index, { count: numberOf(amount!) });
  }
  return [...changes].some(([index, change]) => 'count' in change && change.count !== rows[index]!.quantity) ? changes : null;
}

export function readCardEdit(message: string, rows: Row[]): CardEdit | null {
  if (!rows.length || message.length > 120 || /[?\n]/.test(message)) return null;
  const typed = message.toLowerCase().replace(/[’]/g, "'").replace(/[−–—]/g, '-').replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  const text = typed.replace(lead, '');
  const names = rows.map((row) => row.food_name).join(' and ');
  // "0" and "-1" were read as 1.
  if (/^(?:make (?:it|that) |change (?:it|that) to |it was )?(?:0+(?:\.0+)?|zero|-\s?\d+(?:\.\d+)?)$/.test(text)) {
    return { kind: 'say', reply: `I can't log ${/-/.test(text) ? 'a negative amount' : 'zero'}, so nothing changed. Say "remove ${rows.at(-1)!.food_name.toLowerCase()}" to take it off.` };
  }
  // "Make it 10 cokes" when the card counts cans.
  const recount = text.match(new RegExp(`^(?:make (?:it|that) |it was |i had )${count} ([a-z][a-z ]*)$`));
  const recountRow = recount && !/^(?:more|extra|other|cups?|oz|ounces?|g|grams?|tbsp|tsp|slices?|pieces?|cans?|bottles?|servings?)\b/.test(recount[2]!) ? rowCalled(rows, recount[2]!) ?? rowCalled(rows, recount[2]!.replace(/s$/, '')) : null;
  if (recount && recountRow !== null && /^(?:cans?|bottles?|servings?|orders?)$/i.test(rows[recountRow]!.unit)) return { kind: 'resize', changes: new Map([[recountRow, { count: numberOf(recount[1]!) }]]) };
  // "Half the almonds" was half of one almond.
  const halved = text.match(/^(?:i )?(?:only |just )?(?:had |ate |drank |have )?half (?:of )?(?:the|my|those) ([a-z][a-z ]*)$/)?.[1];
  const halvedRow = halved ? rowCalled(rows, halved) : null;
  if (halvedRow !== null) return { kind: 'resize', changes: new Map([[halvedRow, { factor: 0.5 }]]) };
  const kept = text.match(/^(?:keep (?:only |just )?|(?:i )?(?:only|just) (?:had |ate |have |keep |want )?)((?:the |my )?[a-z][a-z ,&-]*?)(?: only)?$/)?.[1] ?? text.match(/^(?:the |my )?([a-z][a-z ]*) only$/)?.[1];
  // Sent twice, "only the toast" must not add a second toast.
  if (rows.length === 1) return kept && rowCalled(rows, kept.replace(/^(?:the|my)\s+/, '')) === 0 ? { kind: 'say', reply: `${names} is the only food on the card.` } : null;
  const others = (kept: number[] | null): CardEdit | null => (kept && kept.length < rows.length ? { kind: 'drop', indexes: rows.map((_, index) => index).filter((index) => !kept.includes(index)) } : null);
  const all = (change: CountCorrection): CardEdit => ({ kind: 'resize', changes: new Map(rows.map((_, index) => [index, change])) });

  if (rows.length === 2 && /^(?:remove|delete|take off|take out|drop|scratch) (?:them )?both(?: of (?:them|those))?$/.test(text)) return { kind: 'drop', indexes: [0, 1] };
  const removed = text.match(/^(?:remove|delete|take off|take out|drop|scratch) (.+ and .+|.+,.+)$/)?.[1];
  if (removed) {
    const indexes = rowsIn(rows, removed);
    return indexes ? { kind: 'drop', indexes } : null;
  }
  // "Remove everything but the toast" keeps the toast. "Everything but the toast" leaves it out.
  const but = text.match(/^(remove |delete |clear |keep |i had |i ate |log |it was )?(?:everything|all)(?: of it)? (?:but|except|besides)(?: for)? (.+)$/);
  if (but) {
    const indexes = rowsIn(rows, but[2]!);
    if (!indexes) return null;
    return /^(?:remove|delete|clear)/.test(but[1] ?? '') ? others(indexes) : { kind: 'drop', indexes };
  }
  if (kept) return others(rowsIn(rows, kept));

  const scaled = text.match(new RegExp(`^(?:i (?:only )?(?:had|ate) |make (?:it )?)?(double|triple|halve|half)(?: of)? ${whole}$`))?.[1];
  if (scaled) return all({ factor: { double: 2, triple: 3 }[scaled] ?? 0.5 });
  const each = text.match(new RegExp(`^(?:make )?(?:it )?${whole} (?:to )?${count}$`))?.[1] ?? text.match(new RegExp(`^(?:make it |i had )?${count} (?:of )?each$`))?.[1];
  if (each) return all({ count: numberOf(each) });
  const swap = text.match(/^(?:swap|switch|replace) (.+?) (?:and|with|for) (.+)$/);
  if (swap && rowsIn(rows, swap[1]!) && rowsIn(rows, swap[2]!)) return { kind: 'say', reply: `${names} are both on the card already, so nothing changed. Tell me the new food or amount for one of them.` };
  if (/^(?:and|also|plus|add)\b/.test(typed)) return null;
  const changes = recounted(rows, text.replace(/^(?:it was |make it |i had )/, ''));
  return changes && { kind: 'resize', changes };
}

/**
 * One food on the card that was really something else, with the food to look up in its place: "no fries, I had
 * a side salad instead", "the coke was a large", "nonfat yogurt" after Greek yogurt.
 */
export function readTrade(message: string, rows: Row[]): { index: number; food: string } | null {
  if (!rows.length || message.length > 120 || /[?\n]/.test(message)) return null;
  const text = message.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '').replace(/^(?:(?:oh|oops|wait|actually|sorry|and|ok|okay)[\s,]+)*/, '');
  const traded = text.match(/^(?:there (?:was|were) )?no ([a-z][a-z ]*?)(?: actually)?\s*[,.;-]?\s+(?:but |and )?(?:actually )?(?:(?:i )?(?:had|got|ate)\s+(.+?)\s+instead|(?:it|that|they) (?:was|were) (?:actually )?(?:just |only )?(.+?)(?: instead)?)$/);
  const tradedFor = traded?.[2] ?? traded?.[3];
  if (traded && tradedFor && !/^(?:good|great|bad|fine|ok|okay|small|medium|large|big|half|\d.*|not? .*)$/.test(tradedFor)) {
    // "Fries" on the card can be called "Fast food French fries potatoes".
    const match = matchRow(traded[1]!, rows);
    const index = rowCalled(rows, traded[1]!) ?? (match.kind === 'one' ? match.index : null);
    return index === null ? null : { index, food: extraFood(tradedFor, '') };
  }
  // "It was oat milk not cream" keeps the cream's amount.
  const mistaken = text.match(/^(?:(?:it|that) was |it'?s )(?:actually )?([a-z][a-z ]*?),? not (?:the )?([a-z][a-z ]*)$/);
  if (mistaken && !/^(?:not|just|only|more|less|too|very|small|medium|large|big|good|bad)\b/.test(mistaken[1]!)) {
    const index = rowCalled(rows, mistaken[2]!);
    if (index === null) return null;
    const row = rows[index]!;
    const own = /^(?:an?|one|two|three|some|half) /.test(mistaken[1]!);
    return { index, food: `${!own && /^(?:g|grams?|oz|ounces?|cups?|tbsps?|tsps?|slices?)$/i.test(row.unit) ? `${row.quantity} ${row.unit} ` : ''}${mistaken[1]}` };
  }
  const kind = text.match(/^(?:it was |the |it's )?(nonfat|non-fat|fat[ -]free|low[ -]?fat|reduced[ -]fat|full[ -]fat) (yogurt|cottage cheese)$/);
  if (kind) {
    const index = rowCalled(rows, kind[2]!);
    if (index === null) return null;
    const row = rows[index]!;
    const amount = /^(?:g|grams?|oz|ounces?|cups?|tbsps?)$/i.test(row.unit) ? `${row.quantity} ${row.unit} ` : '';
    return { index, food: `${amount}${kind[1]} ${/greek/i.test(row.food_name) ? 'greek ' : ''}${kind[2]}` };
  }
  const sized = text.match(/^the ([a-z][a-z ]*?) (?:was|were) (?:an? )?(small|medium|large)$/);
  if (sized && /\b(?:fries|coke|cola|pepsi|sprite|dr\.? pepper|root beer|lemonade|sweet tea)$/.test(sized[1]!)) {
    const index = rowCalled(rows, sized[1]!);
    return index === null || rows[index]!.quantity !== 1 ? null : { index, food: `${sized[2]} ${sized[1]}` };
  }
  return null;
}
