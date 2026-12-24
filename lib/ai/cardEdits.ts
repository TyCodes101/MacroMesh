import type { CountCorrection } from '@/lib/ai/mealContract';
import { rowCalled } from '@/lib/ai/shortFollowUp';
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
  const pairs = front.every(Boolean) ? front as string[][] : back.map((match) => match[0]).join('') === text ? back.map((match) => [match[2]!, match[1]!]) : [];
  if (pairs.length < 2) return null;
  const changes = new Map<number, CountCorrection>();
  for (const [amount, name] of pairs) {
    const [, unit, food] = name!.match(/^(slices?|pieces?|cups?|bowls?|strips?|cans?|glass(?:es)?)\s+(?:of\s+)?(.+)$/) ?? [];
    const index = rowCalled(rows, (food ?? name!).replace(/^(?:the|my)\s+/, ''));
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
