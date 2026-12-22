const neverPlural = new Set([
  'fl', 'g', 'gram', 'grams', 'kg', 'mg', 'ml', 'l', 'oz', 'lb', 'lbs', 'tbsp', 'tsp', 'cal', 'kcal',
  'small', 'medium', 'large', 'each', 'inch',
]);

/** "slice" becomes "slices". Abbreviations and sizes stay as they are. */
export function pluralUnit(unit: string) {
  const [, first, rest] = unit.match(/^([a-z]+)(.*)$/i) ?? [];
  // "slice (28 g)" becomes "slices (28 g)". A phrase such as "large bowl" is left alone.
  if (!first || neverPlural.has(first.toLowerCase()) || (rest && !/^\s*[(,]/.test(rest)) || /s$/i.test(first)) return unit;
  if (/(?:ch|sh|x)$/i.test(first)) return `${first}es${rest}`;
  if (/[^aeiou]y$/i.test(first)) return `${first.slice(0, -1)}ies${rest}`;
  return `${first}s${rest}`;
}

/** A food's amount as a person would write it: "2 bananas", "1.5 cups", "150 g". */
export function formatFoodAmount(quantity: number, unit: string) {
  const amount = Math.round(quantity * 100) / 100;
  const cleanUnit = unit.trim();
  return `${amount} ${amount > 1 ? pluralUnit(cleanUnit) : cleanUnit}`.trim();
}

/** "1 day", "3 days". */
export function countLabel(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}
