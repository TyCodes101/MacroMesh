import spoken from '@/data/usda-spoken.json';
import { detectBrands } from '@/lib/nutrition/trust/brandLexicon';
import { isFoodWord } from '@/lib/nutrition/trust/foodVocabulary';
import { singular, usdaNameWords } from '@/lib/nutrition/usdaTable';

/** Edits between two words, counting swapped neighbours ("tenderlion") as one. */
export function edits(a: string, b: string) {
  const rows = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i && j ? 0 : i + j)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      rows[i]![j] = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i]![j] = Math.min(rows[i]![j]!, rows[i - 2]![j - 2]! + 1);
    }
  }
  return rows[a.length]![b.length]!;
}

/** Words of the names we know USDA foods by. "Jello" was corrected to jelly and "icee" to iced. */
let spokenWords: Set<string> | null = null;
const isSpokenWord = (word: string) => (spokenWords ??= new Set(Object.keys(spoken.names).flatMap(name => name.split(' ')))).has(word);

const undouble = (word: string) => word.replace(/(.)\1+/g, '$1');

/** USDA food words this unknown word is most likely a typo of. A short word only counts when a double letter was missed. */
export function closest(word: string): string[] {
  const vocabulary = usdaNameWords();
  const stem = singular(word);
  const missedDouble = [...vocabulary].filter(known => known.length > stem.length && undouble(known) === undouble(stem));
  const plural = word.endsWith('s') && word.length === 3 ? [...vocabulary].filter(known => undouble(known) === undouble(word.slice(0, -1)) && known.length > 2) : [];
  if (missedDouble.length || plural.length) return [...missedDouble, ...plural];
  if (stem.length < 5) return [];
  const limit = stem.length >= 8 ? 2 : 1;
  let best = limit;
  let found: string[] = [];
  for (const known of vocabulary) {
    if (known.length < 4 || Math.abs(known.length - stem.length) > best) continue;
    const distance = edits(stem, known);
    if (distance > best) continue;
    if (distance < best) found = [];
    best = distance;
    found.push(known);
  }
  return found;
}

/**
 * Other spellings of a food phrase, for a phrase nothing matched: typos ("bakon"), a name written as
 * two words ("cous cous") and two words run together ("icecream"). The caller keeps one only when
 * the whole phrase then names a USDA food, so a word that merely looks like a food changes nothing.
 */
export function respellings(phrase: string): string[] {
  if (detectBrands(phrase).length) return [];
  const vocabulary = usdaNameWords();
  const tokens = phrase.split(' ');
  const joined = tokens.slice(1).flatMap((token, i) => (/^[a-z]+$/.test(tokens[i]! + token) && vocabulary.has(singular(tokens[i]! + token))
    ? [[...tokens.slice(0, i), tokens[i]! + token, ...tokens.slice(i + 2)].join(' ')] : []));
  if (joined.length) return joined;
  let options = [''];
  let changed = false;
  for (const token of tokens) {
    const [, word = '', tail = ''] = token.match(/^([a-z]{3,})([^a-z]*)$/) ?? [];
    let choices = [token];
    if (word && !vocabulary.has(singular(word)) && !isFoodWord(word) && !isSpokenWord(word)) {
      const halves = Array.from({ length: word.length - 5 > 0 ? word.length - 5 : 0 }, (_, i) => [word.slice(0, i + 3), word.slice(i + 3)])
        .filter(([left, right]) => vocabulary.has(left!) && vocabulary.has(singular(right!))).map(pair => pair.join(' '));
      const fixes = [...halves, ...closest(word)];
      if (fixes.length && fixes.length <= 6) { choices = fixes.map(fix => fix + tail); changed = true; }
    }
    options = options.flatMap(text => choices.map(choice => `${text} ${choice}`)).slice(0, 24);
  }
  return changed ? options.map(text => text.trim()) : [];
}
