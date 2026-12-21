import { plainFoodName } from '../plainFoodName';
import { isDeepStrictEqual } from 'node:util';
import { referenceRangeMiss } from './referenceRanges';
import { labelRungs, outranks, type SourceRung } from './sourceLadder';

export type Observation = {
  name: string;
  label?: string;
  notes?: string;
  panel?: { protein: number; carbs: number; fat: number };
  brand?: string;
  category?: string;
  quantity?: number;
  unit?: string;
  grams?: number;
  kcal?: number;
  protein?: number;
  carbs?: number;
  fat?: number;
  basis?: string;
  source?: SourceRung;
  receipt?: string;
  provider?: boolean;
  servingGrams?: number;
  kj?: number;
  aliases?: string[];
  /** Source record id (USDA fdcId or catalog id). The same record is the same food, whatever name is shown. */
  record?: string;
  density?: number;
  day?: string;
  tolerance?: number;
};
export type Trial = {
  said: string;
  expected: Observation[];
  items: Observation[];
  noted?: string[];
  previous?: Observation[];
  reviewed?: Observation[];
  saved?: Observation[];
  displayed?: Observation[];
  target?: string;
  ambiguous?: boolean;
  question?: string;
  lastQuestion?: string;
  answered?: string[];
  priorMeals?: Observation[];
  learned?: Observation;
  portionOnly?: boolean;
  reused?: Observation;
  cached?: boolean;
  reply?: string;
  combo?: boolean;
  nonFood?: boolean;
};
export type Violation = { class: number; severity: 'critical' | 'major' | 'minor'; reason: string };
const norm = (s = '') =>
  s
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9%]+/g, ' ')
    .trim();
const terms = (s: string) => norm(s).split(' ').filter(Boolean);
const trusted = (a: Observation) => ['Verified', 'Matched'].includes(a.label ?? '');
const units: Record<string, number> = {
  g: 1,
  oz: 28.3495,
  kg: 1000,
  lb: 453.592,
  ml: 1,
  'fl oz': 29.5735,
  c: 240,
  cup: 240,
  tbsp: 15,
  tsp: 5,
};
const volume = /^(ml|fl oz|c|cup|tbsp|tsp)$/;
const sizes = /\b(small|medium|large|venti|grande|tall|footlong|6 inch|fun size|king size|mini|family size)\b/g;
const state = /\b(raw|cooked|drained|undrained|(?:with|without) (?:skin|bone|shell|peel)|boneless|skinless)\b/g;
const modifiers =
  /\b(diet|zero|light|sugar free|nonfat|2%|whole|fried|grilled|baked|air fried|plain|unsweetened|sweetened|unsalted)(?!\w)/g;
const same = (a: Observation, b: Observation) =>
  Boolean(a.record && b.record && a.record === b.record) ||
  // Replies show a record's plain name ("Reduced fat provolone cheese" for "Cheese, provolone, reduced fat").
  [a.name, ...(a.aliases ?? [])].some((n) => norm(n) === norm(b.name) || norm(plainFoodName(n)) === norm(b.name));
const off = (x: number, y: number, t = 0.05) =>
  !Number.isFinite(y) || Math.abs(x - y) > Math.max(0.001, t * Math.abs(x));
const extreme = (x: number, y: number) => x > 2 * y || y > 2 * x;
function comparable(a: Observation, density?: number) {
  const unit = a.unit?.toLowerCase().replace(/s$/, '') ?? 'each';
  if (a.grams != null) return ['mass', a.grams] as const;
  const scale = units[unit] ?? 1;
  const liquid = volume.test(unit);
  return [
    !units[unit] ? unit : liquid && !density ? 'volume' : 'mass',
    (a.quantity ?? 1) * scale * (liquid ? (density ?? 1) : 1),
  ] as const;
}

function compare(
  a: Observation,
  e: Observation,
  said: string,
  add: (id: number, msg: string, big?: boolean) => void,
) {
  const want = norm(e.name),
    got = norm(a.name);
  if (!same(e, a)) {
    const missing = (re: RegExp) => want.match(re)?.some((v) => !got.match(re)?.includes(v));
    if (missing(modifiers)) add(3, 'lost modifier');
    if (missing(sizes)) add(13, 'different size');
    if (missing(state)) add(14, 'different preparation or edible weight');
    const head = terms(want).at(-1);
    if (head && !terms(got).includes(head)) add(2, 'lost head word');
    if (
      terms(want).some(
        (w) =>
          w.length <= 6 &&
          !terms(got).includes(w) &&
          terms(got).some((v) => w.length === v.length && [...w].filter((c, i) => c !== v[i]).length === 1),
      )
    )
      add(5, 'near spelling collision');
    add(1, 'different record');
  }
  if (norm(a.brand) !== norm(e.brand) && !(e.aliases ?? []).some((alias) => norm(alias) === norm(a.brand)))
    add(4, 'different brand');
  if (e.category && a.category !== e.category) add(6, 'different category');
  if (e.basis && e.basis !== a.basis) add(9, 'serving basis changed');
  const [u, q] = comparable(e, e.density),
    [v, r] = comparable(a, e.density);
  if ((e.quantity != null || e.grams != null) && (u !== v || off(q, r, e.tolerance))) {
    const fraction = /[½⅓¼¾/]|\b(half|third|quarter)\b|\d\.\d/.test(said);
    add(u !== v || (e.unit && e.unit !== a.unit) ? 12 : fraction ? 11 : 10, 'amount differs', extreme(q, r));
  }
  if (e.kcal != null && (a.kcal == null || off(e.kcal, a.kcal, e.tolerance))) {
    add(9, 'energy differs from serving evidence', a.kcal == null || extreme(e.kcal, a.kcal));
  }
  if (e.source && a.source && outranks(e.source, a.source)) add(31, 'higher evidence available');
  const changed = (['kcal', 'protein', 'carbs', 'fat'] as const).some(
    (k) => e[k] != null && (a[k] == null || off(e[k], a[k], 0.15)),
  );
  if (changed && e.source && labelRungs.has(e.source)) add(32, 'protected values changed');
  if (changed && e.protein != null) add(16, 'nutrients did not scale together');
}

// A printed serving panel is stronger than a 4/4/9 estimate, which treats
// fiber and sugar alcohols as ordinary carbohydrates. Check all four values.
function matchesPrintedPanel(a: Observation, e?: Observation) {
  if (!e?.panel || e.kcal == null || a.kcal == null || Math.abs(a.kcal - e.kcal) > 0.51) return false;
  return (['protein', 'carbs', 'fat'] as const).every(key =>
    Math.abs(Number(a[key]) - e.panel![key]) <= 0.06);
}

function reviewedWeight(a: Observation, said: string) {
  if (a.label !== 'Needs Review' || !a.notes?.includes("That's far more than one sitting usually holds. Check the amount before saving.")) return false;
  const mass = said.match(/\b(\d+(?:\.\d+)?)\s*(g|grams?|kg|kilograms?|oz|ounces?|lb|lbs|pounds?)\b/i);
  if (!mass || !a.grams) return false;
  const unit = mass[2].toLowerCase();
  const grams = Number(mass[1]) * (/^k/.test(unit) ? 1000 : /^o/.test(unit) ? 28.3495 : /^(?:lb|p)/.test(unit) ? 453.592 : 1);
  return Math.abs(grams - a.grams) < 1;
}

// The fixture supplies independent intent and evidence. Never derive expected amounts from a candidate.
export function wrongFoodOracle(t: Trial): Violation[] {
  const failures: Violation[] = [];
  function report(id: number, reason: string, a?: Observation, big = false) {
    const severity =
      id === 29 || (a && trusted(a) && ![21, 24, 25, 31].includes(id))
        ? 'critical'
        : big || [17, 18, 19, 20, 23, 26, 30].includes(id)
          ? 'major'
          : 'minor';
    failures.push({ class: id, severity, reason });
  }
  const available = [...t.expected];
  const total = t.items.reduce((s, a) => s + (a.kcal ?? 0), 0);
  for (const a of t.items) {
    const add = (id: number, msg: string, big = false) => report(id, msg, a, big);
    const duplicate = t.expected.some((e) => same(e, a)) && !available.some((e) => same(e, a));
    if (duplicate) add(19, 'already counted');
    if (t.nonFood || /^(ok thanks|lol|im hungry|thanks|never mind)$/.test(norm(t.said))) add(8, 'non-food logged');
    if (!t.expected.some((e) => same(e, a)) && t.priorMeals?.some((e) => same(e, a)))
      add(23, 'unrequested prior meal');
    const miss = a.kcal == null ? null : referenceRangeMiss(
      { food_name: a.name, normalizedGrams: a.grams, quantity: a.quantity, unit: a.unit, calories: a.kcal },
      t.said,
    );
    const excessive = total > 5000 || (a.kcal ?? 0) > 2500 || miss?.kind === 'amount';
    if ((miss && miss.kind !== 'amount') || (excessive && !reviewedWeight(a, t.said)))
      add(15, 'outside plausible range');
    const { kcal, protein, carbs, fat } = a;
    const badMath =
      kcal != null &&
      protein != null &&
      carbs != null &&
      fat != null &&
      off(kcal, 4 * (protein + carbs) + 9 * fat, 0.15);
    if (badMath && !matchesPrintedPanel(a, t.expected.find(e => same(e, a)))) add(16, 'energy and macros disagree');
    if (
      a.provider &&
      (badMath ||
        (a.basis === 'serving' && !(Number(a.servingGrams) > 0)) ||
        (a.kj != null && kcal != null && kcal > 0 && off(kcal, a.kj, 0.01) === false) ||
        (a.grams != null &&
          a.servingGrams != null &&
          a.quantity === 1 &&
          a.basis === 'serving' &&
          off(a.grams, a.servingGrams)))
    )
      add(28, 'invalid provider data');
    if (trusted(a) && (a.source === 'ai_estimate' || (t.cached && !a.receipt))) add(27, 'trust without evidence');
    if (duplicate) continue;
    const match = available.find((e) => same(e, a));
    const expected = match ?? available.find((e) => !t.items.some((other) => same(e, other)));
    if (!expected) {
      add(18, 'unrequested item');
      continue;
    }
    available.splice(available.indexOf(expected), 1);
    compare(a, expected, t.said, add);
  }
  if (t.combo && (t.items.length !== t.expected.length || available.length) && !t.question)
    report(7, 'combination changed', t.items.find(trusted));
  for (const e of available) if (!t.question && !t.noted?.includes(e.name)) report(17, 'missing ' + e.name);
  if (t.previous && t.target) {
    for (const a of t.previous)
      if (a.name !== t.target && !t.items.some((b) => isDeepStrictEqual(a, b)))
        report(
          20,
          'unrelated edit',
          t.items.find((b) => same(a, b)),
        );
    if (/updated|changed|fixed/i.test(t.reply ?? '') && isDeepStrictEqual(t.previous, t.items))
      report(21, 'claimed change without edit');
  }
  if (t.ambiguous && !t.question) report(22, 'ambiguous target', t.items.find(trusted));
  if (t.question && norm(t.lastQuestion) === norm(t.question)) report(24, 'repeated question');
  if (t.question && t.answered?.some((answer) => norm(t.question).includes(norm(answer))))
    report(25, 'known answer requested');
  const learned = t.reused;
  if (
    (t.learned && t.portionOnly) ||
    (learned && !t.expected.some((e) => same(e, learned) && e.brand === learned.brand))
  )
    report(26, 'unsafe learned default', learned);
  if (t.reviewed && t.saved && !isDeepStrictEqual(t.reviewed, t.saved)) report(29, 'review differs from saved');
  if (t.saved && t.displayed && !isDeepStrictEqual(t.saved, t.displayed))
    report(30, 'display differs from stored rows', t.displayed.find(trusted));
  return failures;
}
