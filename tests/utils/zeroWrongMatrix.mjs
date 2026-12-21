import { getCatalogFoods } from '@/lib/nutrition/catalog';
import sr from '@/data/sr-index.json';

export const foods = getCatalogFoods().filter((f) => f.servingGrams > 0 && f.calories > 0);
export const pool = [
  ...foods.map((f) => ({
    name: f.canonicalName,
    aliases: f.aliases,
    grams: f.servingGrams,
    kcal: f.calories,
    record: f.id,
    panel: f,
  })),
  ...sr.map((f) => ({ name: f.name, aliases: f.aliases, record: String(f.fdcId), grams: 100, kcal: f.per100g.calories, panel: f.per100g })),
];
const units = [
  ['g', 1],
  ['oz', 28.3495],
  ['kg', 1000],
  ['lb', 453.592],
];
export function sample(i) {
  const f = pool[(i * 313 + 37) % pool.length];
  const [unit, weight] = units[Math.floor(i / pool.length) % 4];
  const n = [0.5, 1, 1.5, 2, 3, 4, 1.25][Math.floor(i / (4 * pool.length)) % 7];
  const qty = +((n * f.grams) / weight).toFixed(3);
  const name = i % 17 === 0 ? f.name.replace(/([a-z])([a-z])([a-z])/i, '$1$3$2') : f.name;
  const text =
    ['', 'i ate ', 'log ', 'lunch: ', 'had '][i % 5] +
    qty +
    (i % 3 ? ' ' : '') +
    unit +
    ' ' +
    name +
    ['', ' pls', ' lol', ' 🥣'][i % 4];
  return {
    text,
    expected: [
      {
        name: f.name,
        aliases: f.aliases,
        record: f.record,
        grams: qty * weight,
        kcal: (f.kcal * qty * weight) / f.grams,
        tolerance: 0.15,
        panel: f.panel && scaledPanel(f.panel, qty * weight / f.grams),
      },
    ],
  };
}

export function scaledPanel(row, factor) {
  return { protein: row.protein * factor, carbs: row.carbs * factor, fat: row.fat * factor };
}
