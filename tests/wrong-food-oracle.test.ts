import { it, expect } from 'vitest';
import { wrongFoodOracle, type Observation as Row, type Trial } from '@/lib/nutrition/trust/wrongFoodOracle';

const row = (name: string, props: Partial<Row> = {}): Row => ({ name, label: 'Verified', ...props });
const tea = row('tea'),
  oat = row('oats'),
  pear = row('pear');
const base: Trial = { said: 'tea', expected: [tea], items: [tea] };
const pair = (a: Partial<Row>, b: Partial<Row>, said = 'tea'): Trial => ({
  said,
  expected: [row('tea', a)],
  items: [row('tea', b)],
});
const names = (a: string, b: string) => ({ said: a, expected: [row(a)], items: [row(b)] });
const qty = (a: number, b: number, text: string) => pair({ quantity: a }, { quantity: b }, text);
const stored = (a: Partial<Row>, b: Partial<Row>) => ({ reviewed: [row('tea', a)], saved: [row('tea', b)] });
function cases(
  id: number,
  bad1: Partial<Trial>,
  bad2: Partial<Trial>,
  bad3: Partial<Trial>,
  good1: Partial<Trial>,
  good2: Partial<Trial>,
) {
  for (const [index, data] of [bad1, bad2, bad3, good1, good2].entries()) {
    it('class ' + id + ' example ' + (index + 1), () => {
      const found = wrongFoodOracle({ ...base, ...data }).some((f) => f.class === id);
      expect(found).toBe(index < 3);
    });
  }
}

cases(
  1,
  names('whopper', 'whopper jr'),
  names('big mac', 'quarter pounder'),
  names('mcflurry', 'shake'),
  names('whopper', 'Whopper'),
  pair({ aliases: ['chai'] }, { name: 'chai' }),
);
cases(
  2,
  names('apple juice', 'apple'),
  names('caesar salad', 'chicken'),
  names('peanut butter cups', 'peanut butter'),
  names('orange juice', 'juice'),
  names('iced tea', 'tea'),
);
cases(
  3,
  names('diet soda', 'soda'),
  names('air fried fish', 'fried fish'),
  names('2% milk', 'whole milk'),
  names('unsalted nuts', 'unsalted nuts'),
  names('light mayo', 'light mayonnaise'),
);
cases(
  4,
  pair({ brand: 'A' }, {}),
  pair({}, { brand: 'B' }),
  pair({ brand: 'A' }, { brand: 'B' }),
  pair({ brand: 'A' }, { brand: 'a' }),
  pair({ aliases: ['McDonalds'] }, { brand: "McDonald's" }),
);
cases(
  5,
  names('elote', 'elite'),
  names('ham', 'yam'),
  names('rice', 'rise'),
  names('yams', 'yams'),
  names('cream', 'coffee'),
);
cases(
  6,
  pair({ category: 'fruit' }, { category: 'supplement' }),
  pair({ category: 'meat' }, { category: 'pet' }),
  pair({ category: 'dinner' }, { category: 'baby' }),
  pair({ category: 'drink' }, { category: 'drink' }),
  base,
);
cases(
  7,
  { combo: true, items: [tea, oat] },
  { combo: true, expected: [tea, oat] },
  { combo: true, items: [] },
  { combo: true, items: [], question: 'Which?' },
  { combo: true },
);
cases(
  8,
  { said: 'lol' },
  { said: 'ok thanks' },
  { nonFood: true, said: '8 pm' },
  { said: 'lol', items: [] },
  { said: 'tea thanks' },
);
cases(
  9,
  pair({ basis: 'piece' }, { basis: '100g' }),
  pair({ basis: 'bag' }, { basis: 'serving' }),
  pair({ kcal: 155 }, { kcal: 4480 }),
  pair({ basis: 'piece' }, { basis: 'piece' }),
  pair({ kcal: 72 }, { kcal: 71 }),
);
cases(
  10,
  qty(12, 1, 'dozen'),
  qty(2, 20, '2 eggs'),
  qty(1, 140, '140 calories'),
  qty(2, 2, 'couple'),
  qty(3, 3, 'three'),
);
cases(
  11,
  qty(0.5, 1, '½'),
  qty(1.5, 1, 'one and a half'),
  qty(1 / 3, 3, 'a third'),
  qty(0.5, 0.5, '1/2'),
  qty(1.5, 1.5, '1 1/2'),
);
cases(
  12,
  pair({ quantity: 3, unit: 'oz' }, { grams: 3 }),
  pair({ quantity: 1, unit: 'cup' }, { quantity: 1, unit: 'tsp' }),
  pair({ quantity: 1, unit: 'bag' }, { quantity: 1, unit: 'piece' }),
  pair({ quantity: 1, unit: 'lb' }, { grams: 454 }),
  pair({ quantity: 100, unit: 'ml', density: 1.1 }, { grams: 110 }),
);
cases(
  13,
  names('venti coffee', 'tall coffee'),
  names('mini cookie', 'cookie'),
  names('footlong sub', '6 inch sub'),
  names('large tea', 'large tea'),
  names('large soda', 'large cola'),
);
cases(
  14,
  names('raw steak', 'cooked steak'),
  names('drained beans', 'beans'),
  names('chicken without skin', 'chicken with skin'),
  names('raw kale', 'raw kale'),
  names('boneless chicken', 'boneless chicken breast'),
);
cases(
  15,
  pair({}, { kcal: 3000 }),
  { items: [row('a', { kcal: 1800 }), row('b', { kcal: 2200 }), row('c', { kcal: 1200 })] },
  pair({}, { name: 'butter', grams: 100, kcal: 50 }),
  pair({}, { kcal: 60 }),
  pair({}, { kcal: 500 }),
);
cases(
  16,
  pair({}, { kcal: 90, protein: 0, carbs: 0, fat: 0 }),
  pair({ protein: 20 }, { protein: 10 }),
  pair({ protein: 0, carbs: 20 }, { protein: 0, carbs: 40 }),
  pair({}, { kcal: 90, protein: 0, carbs: 0, fat: 10 }),
  pair({ protein: 10 }, { protein: 11 }),
);
cases(
  17,
  { items: [] },
  { expected: [oat, tea] },
  { expected: [tea, pear] },
  { items: [], noted: ['tea'] },
  { items: [], question: 'Which?' },
);
cases(18, { expected: [] }, { items: [tea, pear] }, { items: [oat, tea] }, base, {
  expected: [tea, pear],
  items: [pear, tea],
});
cases(
  19,
  { items: [tea, tea] },
  { expected: [oat], items: [oat, oat] },
  { expected: [pear], items: [pear, pear] },
  base,
  { items: [tea, tea], expected: [tea, tea] },
);
cases(
  20,
  { previous: [tea, pear], target: 'tea' },
  { previous: [oat], target: 'pear' },
  { previous: [tea], target: 'oats', items: [row('tea', { grams: 100 })] },
  { previous: [tea], target: 'tea' },
  { previous: [tea], target: 'pear' },
);
cases(
  21,
  { previous: [tea], target: 'tea', reply: 'Updated.' },
  { previous: [tea], target: 'tea', reply: 'changed' },
  { previous: [tea], target: 'tea', reply: 'fixed!' },
  { previous: [tea], target: 'tea', reply: 'which?' },
  { previous: [oat], target: 'oats', reply: 'Updated' },
);
cases(
  22,
  { ambiguous: true },
  { ambiguous: true, items: [tea, oat] },
  { ambiguous: true, reply: 'Done.' },
  { ambiguous: true, question: 'Which one?' },
  { ambiguous: false },
);
cases(
  23,
  { expected: [], priorMeals: [tea] },
  { items: [pear], priorMeals: [pear] },
  { items: [tea, oat], priorMeals: [oat] },
  { priorMeals: [tea] },
  { priorMeals: [oat] },
);
cases(
  24,
  { question: 'Size?', lastQuestion: 'size' },
  { question: 'Which?', lastQuestion: 'which?' },
  { question: 'How much?', lastQuestion: 'how much' },
  { question: 'How big?', lastQuestion: 'What?' },
  { lastQuestion: 'Size?' },
);
cases(
  25,
  { answered: ['tea'], question: 'Which tea?' },
  { answered: ['size'], question: 'Size?' },
  { answered: ['brand'], question: 'What brand?' },
  { answered: ['tea'], question: 'Which milk?' },
  { answered: ['tea'] },
);
cases(
  26,
  { learned: tea, portionOnly: true },
  { reused: oat },
  { reused: row('tea', { brand: 'Z' }) },
  { reused: tea },
  { portionOnly: true },
);
cases(
  27,
  { cached: true },
  pair({}, { source: 'ai_estimate' }),
  { cached: true, items: [row('tea', { label: 'Matched' })] },
  { cached: true, items: [row('tea', { receipt: 'id' })] },
  pair({}, { source: 'ai_estimate', label: 'Estimated' }),
);
cases(
  28,
  pair({}, { provider: true, basis: 'serving' }),
  pair({}, { provider: true, kcal: 500, kj: 500 }),
  pair({}, { provider: true, quantity: 1, basis: 'serving', servingGrams: 20, grams: 200 }),
  pair({}, { provider: true, kcal: 100, kj: 418 }),
  pair({}, { provider: true, basis: 'serving', servingGrams: 200 }),
);
cases(
  29,
  stored({ kcal: 120 }, { kcal: 100 }),
  stored({ source: 'barcode' }, {}),
  stored({ label: 'Estimated' }, { label: 'Matched' }),
  stored({}, {}),
  stored({ grams: 55 }, { grams: 55 }),
);
cases(
  30,
  { saved: [tea], displayed: [pear] },
  { saved: [tea], displayed: [] },
  { saved: [tea], displayed: [row('tea', { day: 'tomorrow' })] },
  { saved: [tea], displayed: [tea] },
  { saved: [tea] },
);
cases(
  31,
  pair({ source: 'barcode' }, { source: 'ai_estimate' }),
  pair({ source: 'restaurant_official' }, { source: 'provider_generic' }),
  pair({ source: 'usda_generic' }, { source: 'ai_estimate' }),
  pair({ source: 'ai_estimate' }, { source: 'barcode' }),
  pair({ source: 'barcode' }, { source: 'barcode' }),
);
cases(
  32,
  pair({ source: 'barcode', kcal: 100 }, { kcal: 180 }),
  pair({ source: 'restaurant_official', fat: 8 }, { fat: 12 }),
  pair({ source: 'branded_exact', protein: 8 }, { protein: 2 }),
  pair({ source: 'barcode', kcal: 150 }, { kcal: 150 }),
  pair({ source: 'ai_estimate', fat: 8 }, { fat: 10 }),
);
