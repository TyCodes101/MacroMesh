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

function singularUnit(unit: string) {
  if (!/^[a-z]+s$/i.test(unit) || /ss$/i.test(unit) || neverPlural.has(unit.toLowerCase())) return unit;
  if (/ies$/i.test(unit) && unit.length > 4 && !/^cookies$/i.test(unit)) return `${unit.slice(0, -3)}y`;
  if (/(?:ch|sh|x)es$/i.test(unit)) return unit.slice(0, -2);
  return unit.slice(0, -1);
}

/** A food counted by its own name reads in the right number: "1 Banana", "2 Large eggs". */
export function nameForAmount(name: string, quantity: number, unit: string) {
  const one = singularUnit(unit.trim());
  const many = pluralUnit(one);
  if (one === many || !/^[a-z ]+$/i.test(one)) return name;
  return name.replace(new RegExp(`\\b(?:${many}|${one})\\b`, 'i'), (word) => {
    const next = quantity > 1 ? many : one;
    return /^[A-Z]/.test(word) ? next.charAt(0).toUpperCase() + next.slice(1) : next;
  });
}

/** A food's amount as a person would write it: "2 bananas", "1.5 cups", "150 g". */
export function formatFoodAmount(quantity: number, unit: string) {
  const amount = Math.round(quantity * 100) / 100;
  const cleanUnit = unit.trim();
  return `${amount} ${amount > 1 ? pluralUnit(cleanUnit) : singularUnit(cleanUnit)}`.trim();
}

/** "1 day", "3 days". */
export function countLabel(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}
