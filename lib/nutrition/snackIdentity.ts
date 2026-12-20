import variants from '@/data/snack-variants.json';

export const countedSnackAliases: Readonly<Record<string, readonly string[]>> = variants.countedAliases;

/** Keep the single-piece amount when the user explicitly rules out the package. */
export function normalizeSingleSnack(text: string): string {
  return text.replace(/^(?:a |one )?single ([^,]+),? not (?:the )?(?:whole|entire) (?:pack|package)$/, '1 $1')
    .replace(/^(?:a |one )?single ([^,]+)$/, '1 $1');
}

// Keep a fuzzy catalog hit from silently changing the package, flavor or product.
// The vocabulary lives in data/snack-variants.json so new products need no code change.
const words = (list: string[]) => list.join('|');
const snackBrand = new RegExp(`^(?:${words(variants.guardedBrands)})\\b`);
const families = variants.families.map(family => ({
  brand: new RegExp(family.brand.map(word => `\\b${word}\\b`).join('|')),
  option: new RegExp(`\\b(${words(family.variants)})\\b`),
  choices: family.choices,
}));

function clean(text: string) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const labelQuestions = new Map(Object.entries(variants.labelQuestions));

export function snackLabelQuestion(text: string) {
  return labelQuestions.get(clean(text).replace(/^(?:a|one|1) /, ''));
}

export function snackConflict(query: string, candidate: string) {
  const a = clean(query);
  const b = clean(candidate);
  return families.some(({ brand, option }) => {
    if (!brand.test(a) || !brand.test(b)) return false;
    const variant = (s: string) => s.match(option)?.[0].replace(/cups$/, 'cup').replace(/stuff$/, 'stuf');
    return variant(a) !== variant(b);
  });
}

export function permitsSnackMatch(query: string, aliases: string[]) {
  const text = clean(query).replace(/^(?:\d+ |a |an )+/, '');
  if (!snackBrand.test(text)) return true;
  if (text === 'doritos') return aliases.includes('doritos nacho cheese');
  if (/^quest .*\bbars?$/.test(text)) return aliases.includes('quest protein bar');
  return aliases.some(alias => {
    const label = clean(alias);
    return label === text || (text.split(' ').every(token => label.split(' ').includes(token)) && !snackConflict(text, label)
      && label.split(' ').filter(word => !text.split(' ').includes(word)).every(word => /^(?:bar|bars|cookies|chips|potato|crackers|protein)$/.test(word)));
  });
}

export const needsBagSize = (text: string) => /^(?:a |one |1 )?bag of warheads[.!]?$/i.test(text.trim());

export function countedCandy(text: string, count: (word: string) => number) {
  const match = clean(text).match(/^(?:i (?:ate|had) |log )?(?:(\d+|a|one|two|three|four|five|six|seven|eight|nine|ten) )?(warheads?(?: extreme sour hard candy| hard candy)?|fun size snickers(?: bars?)?|snickers fun size(?: bars?)?)$/);
  if (!match || /[./+]/.test(text.replace(/\.$/, ''))) return null;
  const quantity = count(match[1] ?? 'one');
  if (!(quantity > 0 && quantity <= 100)) return null;
  return { quantity, warheads: match[2].startsWith('warhead'), assumed: /^warheads?$/.test(match[2]) };
}

export function snackChoices(phrase: string) {
  return families.find(({ brand }) => brand.test(clean(phrase)))?.choices;
}
