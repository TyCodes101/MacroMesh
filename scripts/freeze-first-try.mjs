import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const root = 'tests/fixtures';
const read = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
const table = read('data/portion-references.json');
const catalog = read('data/nutrition-catalog.json');
const receipts = read('data/chain-receipts.json');
const nutrients = ['calories', 'protein', 'carbs', 'fat'];
const branded = catalog.foods.filter(row => row.id.startsWith('snack_') && row.servingGrams &&
  ['bar', 'cookie', 'piece', 'waffle', 'cake', 'cracker', 'donut', 'sandwich'].includes(row.servingUnit));
const restaurant = catalog.foods.filter(row => row.servingQuantity === 1 &&
  nutrients.every(key => Number.isFinite(receipts[row.id]?.published[key])));
const produce = [0,3,5,7,8,15,20,23,24,28,30,37,38,42,49,83,84,90,94,104,111,119,123,124,125,134,157,159,172,208];
const old = readdirSync(root).filter(name => /^(?:unseen-100|heldout-60|messy-100|zero-wrong-panel).*\.json$/.test(name))
  .flatMap(name => read(root + '/' + name)).flatMap(row => row.turns ?? []);
const previous = new Set(old.map(turn => normalize(turn.text ?? '')));
const known = new Set(old.flatMap(turn => turn.items ?? []).filter(item => item.source).map(key));
const previousText = readFileSync(root + '/simulated-users.mjs', 'utf8').toLowerCase();

function normalize(value) {
  return value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function key(item) {
  return item.source + ':' + (item.grams == null ? item.quantity ?? item.q : Math.round(item.grams * 100) / 100);
}

const openings = [
  'for the diary put', 'my coworker brought me', 'my notebook reads', 'the tray held',
  'the only bit i ate was', 'during the match i had', 'i picked up at the station',
  'the part i finished was', 'i came back and ate', 'while waiting on my ride i had',
  'the scale read', 'my friend gave me', 'at the picnic i took', 'heres my entry for noon',
  'for the tally include', 'i got through', 'i can confirm i ate', 'my portion off the tray was',
  'the food from the cooler was', 'my intake at the break was', 'i grabbed from the canteen',
  'i kept this on my plate', 'these were my leftovers', 'the trolley had', 'my lunchbox had',
  'putting in what i forgot', 'my notes from home say', 'my intake just before work was',
];
const endings = [
  '', ' at the table', ' after our walk', ' before the bus came', ' during my shift', ' between errands',
  ' and nothing else', ' on the way back', ' while on break', ' from my plate', ' right before the meeting',
];
const companions = [
  ['started with ', ' and later had '], ['on the tray was ', '\nnext to it '], ['i brought ', ' n also '],
  ['first was ', '\nsecond was '], ['on the side i had ', ' plus my main '], ['i split lunchtime into ', ' and '],
  ['the box held ', ' w/ '], ['we ordered ', ' and i finished '], ['i tracked ', ' separately from '],
  ['food list: ', ' + '], ['on my plate ', '; then '], ['i had ', ' and went back for '],
  ['i can list the side first ', ', then the main '], ['at the table i had ', ' alongside '],
  ['from the first plate ', '\nfrom the second plate '], ['between us i ate ', ', plus '],
];
const ambiguity = [
  ['a tin of light tuna', ['water','oil']], ['a hotdog', ['on a bun','without a bun']],
  ['a can of tuna', ['water','oil']], ['a bag of Warheads', ['grams','pieces']],
  ['tinned tuna', ['water','oil']], ['a hot dog', ['on a bun','without a bun']],
];

function create(seed) {
  let state = seed;
  return max => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor(state / 2 ** 32 * max);
  };
}

function sourceTarget(group, pick) {
  for (let tries = 0; tries < 5_000; tries++) {
    let target;
    let phrase;
    if (group === 'whole') {
      const row = table[produce[pick(produce.length)]];
      const measure = row.grams.cup && pick(4) === 0 ? 'cup' : pick(3) === 0 ? 'oz' : 'g';
      const q = measure === 'g' ? 21 + pick(270) : (8 + pick(64)) / 8;
      const grams = q * (measure === 'cup' ? row.grams.cup : measure === 'oz' ? 28.349523125 : 1);
      target = { source:String(row.fdcId), basis:row.name, grams, q, measure,
        ref:`https://fdc.nal.usda.gov/food-details/${row.fdcId}/nutrients`,
        ...Object.fromEntries(nutrients.map(k => [k, row.per100g[k] * grams / 100])) };
      phrase = `${q}${measure === 'g' ? 'g' : measure === 'cup' ? ' cups of' : ' oz of'} ${row.name.toLowerCase()}`;
    } else {
      const rows = group === 'restaurant' ? restaurant : branded;
      const row = rows[pick(rows.length)];
      const q = 1 + pick(12);
      const measure = row.servingUnit;
      const receipt = receipts[row.id];
      const values = receipt?.published ?? row;
      target = { source:row.id, basis:row.canonicalName, q, measure,
        ref:receipt?.url ?? row.sourceId,
        ...Object.fromEntries(nutrients.map(k => [k, values[k] * q / row.servingQuantity])) };
      if (group === 'restaurant') Object.assign(target, { quantity:q, unit:measure });
      else target.grams = row.servingGrams * q / row.servingQuantity;
      const portion = ['serving','side','medium order','large order'].includes(measure) ?
        `${measure === 'serving' ? 'serving' : measure.endsWith(' order') ? 'order' : measure}${q===1?'':'s'} of ` : '';
      phrase = `${q} ${portion}${row.canonicalName}`;
    }
    const lookup = key(target);
    if (known.has(lookup)) continue;
    known.add(lookup);
    return { target, phrase };
  }
  throw new Error('Could not find an unused source and portion for ' + group);
}

function panel(label, size, offset) {
  const pick = create(204000 + size);
  const groups = ['whole','branded','restaurant','mixed','correction'];
  const totals = [Math.round(size*.25), size*.2, size*.2, size*.2];
  totals.push(size - totals.reduce((a,b)=>a+b,0));
  const result = [];
  const frames = new Map();
  for (const [groupIndex, group] of groups.entries()) {
    for (let index = 0; index < totals[groupIndex]; index++) {
      const ordinal = result.length;
      let frame;
      let turns;
      if (groupIndex < 3) {
        const ask = index < Math.ceil(size*.034);
        const [uncertain, options] = ambiguity[(index + groupIndex + offset) % ambiguity.length];
        const selected = ask ? { phrase:uncertain } : sourceTarget(group, pick);
        const head = openings[(ordinal + offset) % openings.length];
        const tail = endings[(Math.floor(ordinal / openings.length) + ordinal + offset) % endings.length];
        frame = normalize(head + ' zz ' + tail);
        turns = [{ text:`${head} ${selected.phrase}${tail}`,
          ...(ask ? { items:[], accept:['ask'], options } : {items:[selected.target]}) }];
      } else {
        const left = sourceTarget(group === 'mixed' || index%2===0 ? 'restaurant' : 'branded',pick);
        const right = sourceTarget('whole',pick);
        const [lead, middle] = companions[(index + offset) % companions.length];
        const tail = endings[(Math.floor(index / companions.length) + offset + groupIndex * 2) % endings.length];
        frame = normalize(lead + ' zz ' + middle + ' zz ' + tail);
        turns = [{text:lead+left.phrase+middle+right.phrase+tail, items:[left.target,right.target]}];
        if (group === 'correction') {
          const wording = ['take out the','the entry should omit','leave off the','i did not finish the','scratch the','remove the'];
          turns.push({text:`${wording[index % wording.length]} ${right.target.basis.toLowerCase()}`,items:[left.target]});
        }
      }
      if (ordinal % 3 === 0) {
        turns[0].text += ' lol';
        frame += ' lol';
      } else if (ordinal % 7 === 1) {
        turns[0].text += ' 🙂';
      }
      frames.set(frame,(frames.get(frame) ?? 0)+1);
      const full = normalize(turns[0].text);
      if (previous.has(full) || previousText.includes(turns[0].text.toLowerCase())) throw new Error('Duplicate prompt: ' + full);
      previous.add(full);
      result.push({ id:`${label.toUpperCase()}${ordinal+1}`, group, turns });
    }
  }
  if (frames.size<50 || Math.max(...frames.values())>3) throw new Error('Panel frame diversity failed');
  if (result.filter(row => row.turns[0].accept?.includes('ask')).length < size*.1) throw new Error('Too few ambiguity cases');
  const file = `${root}/first-try-panel-${label}.json`;
  const payload = JSON.stringify(result,null,2)+'\n';
  const hash = createHash('sha256').update(payload).digest('hex');
  writeFileSync(file,payload,{flag:'wx'});
  writeFileSync(file.replace('.json','.sha256'),hash+'  '+file.split('/').at(-1)+'\n',{flag:'wx'});
  console.log({ label, conversations:result.length, turns:result.flatMap(row=>row.turns).length, uniqueFrames:frames.size, hash });
}

panel('g',150,0);
panel('h',120,8);
