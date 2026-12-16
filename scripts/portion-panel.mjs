// Generate inputs independently of the assistant. Run once before changing the parser.
// node scripts/portion-panel.mjs output.json [seed] [additional panel to exclude]
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const foods = read('data/nutrition-catalog.json').foods;
const references = read('data/sr-index.json');
let seed = Number(process.argv[3] ?? 794137);
const random = n => Math.floor(((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296) * n);
const pick = list => list[random(list.length)];
const key = s => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const seen = new Set();
for (const file of ['unseen-panel-2026-12-14','meal-evidence-200','heldout-panel-2026-12-15'].map(s => 'tests/fixtures/' + s + '.json').concat(process.argv.slice(4))) {
  for (const c of read(file)) seen.add(key(c.turns[0].text));
}
const snacks = foods.filter(r => r.active && r.id.startsWith('snack_') && r.servingGrams > 0);
const pantry = references.filter(r => r.aliases.length && r.per100g.calories > 10 &&
  r.aliases.some(s => /^[a-z ]{4,30}$/.test(s)) &&
  !/raw (?:pork|turkey|chicken|beef)|spices|seasoning|flour|dried herb|raw fish|babyfood/i.test(r.name));
const restaurants = references.filter(r => !r.aliases.length && Object.keys(r.grams).length === 1 &&
  !('g' in r.grams) && !('oz' in r.grams));
function target(row, grams) {
  const source = row.id ?? String(row.fdcId);
  const values = row.per100g ?? row;
  const factor = grams / (row.servingGrams ?? 100);
  return { source, basis: row.canonicalName ?? row.name, grams,
    ...Object.fromEntries(['calories','protein','carbs','fat'].map(k => [k, values[k] * factor])) };
}
function weigh(row) {
  const mass = row.id || row.per100g.calories > 270 ? 13 + random(48) : 40 + random(142);
  const food = row.canonicalName ?? pick(row.aliases.filter(s => /^[a-z ]{4,30}$/.test(s)));
  const weight = mass + pick([' g','g',' grams']);
  return { item: target(row, mass), food, text: pick([weight + ' ' + food, food + ', ' + weight,
    weight + ' of ' + food, food + ' (' + weight + ')', food + ' weighed ' + weight, food + ' ' + weight + ' total']) };
}
const intro = () => pick(['','i ate ','my portion was ','just had ','please log ','on my break i had ','i weighed out ','snack was ']);
const end = () => pick(['','',' after work',' today',' for lunch',' at home',' this afternoon']);
function order() {
  const row = pick(restaurants);
  const [unit, grams] = Object.entries(row.grams)[0];
  const count = unit === 'piece' ? 4 + random(6) : 1 + random(2);
  const name = row.name.toLowerCase().replace('subway, subway ', 'subway, ').replace(/, analyzed \d+/, '')
    .replace(/, meat and skin with breading/, ' skin on').replace(/, meat only, skin and breading removed/, ' without skin or breading')
    .replace(/^subway, /, 'subway, 6 inch ').replace('14"', '14 inch').replace('12"', '12 inch');
  const [chain, ...rest] = name.split(', ');
  const description = rest.length && !chain.includes('inch') && random(2)
    ? rest.join(' ') + ' from ' + chain : name.replace(/,/g,'');
  const amount = (random(2) ? String(count) : ['','one','two'][count] ?? String(count)) +
    (unit === 'slice' || unit === 'piece' ? ' ' + unit + (count > 1 ? 's' : '') + ' of' : '');
  return [{ text:pick(['log ','i ordered ','i picked up ','']) + amount + ' ' + description + end(), items:[target(row, grams*count)] }];
}

function sample(group) {
  if (group === 'restaurant') return order();
  const row = group === 'packaged' || (group === 'correction' && random(2)) ? pick(snacks) : pick(pantry);
  const a = weigh(row);
  if (group === 'mixed') {
    const b = weigh(pick(pantry));
    if (a.item.source === b.item.source) return null;
    return [{ text:intro() + a.text + pick([' plus ', ', ', ' and ', ' with ', ' alongside ']) + b.text, items:[a.item,b.item] }];
  }
  const turns = [{ text:intro() + a.text + end(), items:[a.item] }];
  if (group === 'correction') {
    const g = a.item.grams + 12 + random(24);
    const [text, mass] = pick([['actually '+g+'g',g],['correction '+g+' grams total',g],['i checked again, '+g+'g',g],
      ['make that '+g+' g instead',g],['i only ate half',a.item.grams/2],['i ate twice that amount',a.item.grams*2]]);
    turns.push({ text, items:[target(row,mass)] });
  }
  return turns;
}
const panel = [];
for (const group of ['restaurant','packaged','weighed','mixed','correction']) {
  for (let i=0; i<200;) {
    const turns = sample(group);
    if (!turns || seen.has(key(turns[0].text))) continue;
    seen.add(key(turns[0].text));
    panel.push({ id:group+'-'+(++i), group, turns });
  }
}
const json = JSON.stringify(panel);
writeFileSync(process.argv[2],json,{flag:'wx'});
console.log(panel.length,createHash('sha256').update(json).digest('hex'));
