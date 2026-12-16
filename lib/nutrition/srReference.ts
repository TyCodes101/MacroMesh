import data from '@/data/sr-index.json';

type Reference = {
  aliases: string[];
  fdcId: number; name: string; grams: Record<string, number | undefined>;
  per100g: { calories: number; protein: number; fat: number; carbs: number;
    fiber?: number; sugar?: number; sodium?: number };
};

const ingredients = new Map<string, Reference | null>();
const menu = new Map<string, Reference | null>();
const chain = /\b(?:mcdonalds|burger king|wendys|kfc|popeyes|subway|taco bell|pizza hut|dominos)\b/g;

// Restaurant first or last, adjective order and plurals may vary. Compare all
// remaining tokens, never a nearest name. Negations stay part of the key.
function menuKey(text: string) {
  const clean = text.toLowerCase().replace(/\b6in\b/g, '6 inch').replace(/\b(?:1\/4|0\.25)\s*lb\b/g, 'quarter pound').replace(/['’]/g, '').replace(/["”]/g, ' inch ')
    // Keep a candy name atomic before treating an ampersand as a conjunction.
    .replace(/\bm\s*(?:&|and)\s*ms?\b/g, 'mms').replace(/&/g, ' and ')
    .replace(/[.,()-]/g, ' ').replace(/\s+/g, ' ').trim();
  const brands = clean.match(chain);
  if (brands?.length !== 1) return '';
  const words = clean.replace(chain, '').replace(/\banalyzed \d+\b/, '')
    .replace(/\bthin (?:and|n|&) crispy\b|\bcrunchy thin\b/g, 'thin')
    .replace(/\bclassic hand tossed\b/g, 'hand tossed')
    .replace(/\b(thin|pan|hand tossed|deep dish|stuffed) crust\b/g, '$1')
    .replace(/\bmeat and skin with breading\b|\bskin on\b/g, 'with skin')
    .replace(/\bmeat only skin and breading removed\b/g, 'without skin or breading')
    .replace(/\bfried chicken\b(?=.*\b(?:breast|thigh|wing|drumstick)s?\b)/, '')
    .replace(/\b(?:six|6) (?:in|inch)\b/g, '6 inch').replace(/\bn\b/g, 'and').replace(/\b(?:on )?white(?: bread)?\b/g, 'white')
    .replace(/\bwithout (?:the )?/g, 'no ')
    .replace(/\bjunior\b/g, 'jr')
    .replace(/\b(?:tacos|wraps|muffins|biscuits|sundaes|cones)\b/g, word => word.slice(0, -1))
    .replace(/\bb l t\b/g, 'blt')
    .replace(/\bfrost(?:ys|ies)\b/g, 'frosty')
    .replace(/\b(?:strips|biscuits|burgers|cheeseburgers|hamburgers|wings|drumsticks|thighs|breasts|burritos|sandwiches|slices|mcgriddles)\b/g,
      w => w === 'sandwiches' ? 'sandwich' : w.slice(0, -1))
    .replace(/\b(?:slice|order|serving|side of|from|at|of|a|the|with|and|sub)\b/g, ' ')
    .trim().split(/\s+/).sort();
  return brands[0] + ':' + words.join(' ');
}

function insert(index: typeof menu, key: string, row: Reference) {
  if (key && index.get(key)?.fdcId !== row.fdcId) index.set(key, index.has(key) ? null : row);
}

for (const row of data as Reference[]) {
  if (row.aliases.length) {
    for (const alias of row.aliases) {
      insert(ingredients, alias, row);
      // Only move an explicit preparation, never drop or infer it.
      const moved = alias.replace(/^(.+) (raw|cooked|boiled|baked|dried|roasted)$/, '$2 $1');
      if (moved !== alias) insert(ingredients, moved, row);
    }
    continue;
  }
  const name = row.grams.sub ? row.name.replace(/^SUBWAY, (?:SUBWAY )?/i, 'Subway 6 inch ') : row.name;
  insert(menu, menuKey(name), row);
  if (/^McDONALD'S, BIG MAC \(without/i.test(name)) insert(menu, menuKey(name.replace('Big Mac Sauce', 'sauce')), row);
  if (/fried chicken/i.test(name) && /\b(?:breast|thigh|wing|drumstick)\b/i.test(name)) {
    insert(menu, menuKey(name.replace(/fried chicken/i, 'chicken')), row);
  }
  if (row.grams.sub && /\bcheese\b.*\bamerican cheese\b/i.test(name)) {
    insert(menu, menuKey(name.replace(/american cheese/i, 'american')), row);
  }
  if (row.grams.sub && /\bb\.l\.t\./i.test(name)) insert(menu, menuKey(name.split(' with ')[0]), row);
  // Short menu names can omit a redundant noun, but never a flavor,
  // preparation, size or exclusion. Ambiguous aliases fail closed via insert.
  if (/^WENDY'S, CLASSIC (?:SINGLE|DOUBLE) Hamburger/i.test(name)) {
    insert(menu, menuKey(name.replace(/ Hamburger/i, '')), row);
  }
  if (/\bchicken fillet sandwich\b/i.test(name)) {
    insert(menu, menuKey(name.replace(/ fillet/i, '')), row);
  }
  if (/\bhot caramel sundae\b/i.test(name)) insert(menu, menuKey(name.replace(/hot caramel/i, 'caramel')), row);
  if (row.grams.regular && /\bmcflurry\b/i.test(name)) {
    const product = name.replace(/\s+(cookies|candies)$/i, '');
    insert(menu, menuKey(product), row);
    insert(menu, menuKey('regular ' + product), row);
    insert(menu, menuKey('regular ' + name), row);
  }
  if (/\bFrosty Dairy Dessert$/i.test(name)) {
    const shortened = name.replace(/ Dairy Dessert$/i, '');
    insert(menu, menuKey(shortened), row);
    if (/\bjunior\b/i.test(name)) insert(menu, menuKey(shortened.replace(/junior/i, 'jr')), row);
  }
  if (row.grams.piece) insert(menu, menuKey(name.replace(/s$/, '')), row);
  if (row.grams.slice) insert(menu, menuKey(name.replace(/ pizza,/i, ',')), row);
}

export function weighedReference(food: string) {
  return ingredients.get(food);
}

export function menuReference(food: string, unit?: string) {
  const row = menu.get(menuKey(food));
  if (!row) return;
  // A pizza diameter does not imply a single slice.
  if (row.grams.slice && !/^(?:slices?|g|grams?|oz|ounces?)$/.test(unit ?? '') && !/\bslices?\b/.test(food)) return;
  return row;
}
