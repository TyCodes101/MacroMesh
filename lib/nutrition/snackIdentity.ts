// Keep a fuzzy catalog hit from silently changing the package, flavor or product.
const snackBrand = /^(?:butterfinger|twix|jolly rancher|warheads?|snickers|reese s|reeses|m m s|doritos|lay s|lays|fritos|cheetos|popcorners|smartfood|kettle brand|oreo|nutter butter|famous amos|tate s|grandma s|ritz|cheez it|quest|barebells|clif|rxbar|kind dark|pure protein|david|nature valley|little debbie)\b/;
const families = [
  { brand: /\bwarheads?\b/, option: /\b(soda|cubes|jelly beans|hard candy)\b/ },
  { brand: /\bsnickers\b/, option: /\b(protein|fun size|almond|king size|mini)\b/ },
  { brand: /\breese s\b|\breeses\b/, option: /\b(pieces|cups?)\b/ },
  { brand: /\bdoritos\b/, option: /\b(cool ranch|nacho cheese|spicy sweet chili|flamin hot|salsa verde)\b/ },
  { brand: /\boreo[s]?\b/, option: /\b(double stuf+|golden|thins|mega stuf+|mini)\b/ },
];

function clean(text: string) {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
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
  const pairs = [
    ['Warheads hard candy', 'Warheads soda'],
    ['Snickers', 'Snickers protein bar'],
    ["Reese's Cups", "Reese's Pieces"],
    ['Doritos Nacho Cheese', 'Doritos Cool Ranch'],
    ['Oreo', 'Oreo Double Stuf'],
  ];
  const index = families.findIndex(({ brand }) => brand.test(clean(phrase)));
  return pairs[index];
}
