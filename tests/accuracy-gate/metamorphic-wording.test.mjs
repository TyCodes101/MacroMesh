import { readFileSync, writeFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { chat, offline, search } from '../utils/zeroWrongOffline.mjs';
import catalog from '@/data/nutrition-catalog.json';
import usda from '@/data/portion-references.json';

const sources = new Map(catalog.sources.map(row => [row.id, row.sourceType]));
const whole = usda.filter(row => row.fdcId && row.per100g).slice(0, 60);
const branded = catalog.foods.filter(row => row.id.startsWith('snack_') && row.servingGrams).slice(0, 35);
const restaurant = catalog.foods.filter(row => sources.get(row.sourceId) === 'OFFICIAL_RESTAURANT').slice(0, 35);
const cases = [
  ...whole.map((row, index) => `${73+index} g ${row.name}`),
  ...branded.map((row, index) => `${2+index%4} ${row.canonicalName}`),
  ...restaurant.map((row, index) => row.servingUnit === 'count' ? row.canonicalName : `${2+index%3} ${row.canonicalName}`),
  ...whole.slice(0,20).map((row, index) => `${85+index} g ${row.name} and ${43+index} g ${whole[index+20].name}`),
];
const heads = ['Log ', 'I ate ', 'I had ', 'I finished all ', 'I measured ', 'Put down ',
  'My order was ', 'Dinner order: ', 'Snack portion was ', 'For my snack I ate ', 'just had ', 'add ', ''];
const tails = ['', ' today', ' lol', ' for dinner', ' earlier', ' to my snack', ' this afternoon'];
const frames = heads.flatMap(head => tails.map(tail => ({ head, tail })));
const basePath = 'tests/fixtures/metamorphic-wording-baseline.json';
const trustedOrder = { 'Needs Review':0, Estimated:1, Matched:2, Verified:3 };
const semantic = row => [row.catalog_food_id ?? row.sourceId ?? row.food_name.toLowerCase(), row.quantity, row.unit, row.calories];
const record = row => JSON.stringify(semantic(row));
const sorted = rows => rows.map(record).sort();

function equivalent(base, framed) {
  return base.asked === framed.asked && JSON.stringify(sorted(base.items)) === JSON.stringify(sorted(framed.items))
    && framed.items.every(item => base.items.some(old => record(old) === record(item)
       && (trustedOrder[item.confidence_label] ?? 0) <= (trustedOrder[old.confidence_label] ?? 0)));
}

function replyContradicts(result) {
  return result.items.some(item => item.confidence_label !== 'Verified') &&
    /\b(?:restaurant verified|verified meal|everything is verified)\b/i.test(result.reply ?? '');
}

it('ratchets framing, companions and reply evidence without calling providers', async () => {
  offline();
  expect(cases).toHaveLength(150);
  expect(frames.length).toBeGreaterThanOrEqual(80);
  const failures = [];
  const totals = {};
  function check(key, relation, passed) {
    totals[relation] ??= { tested:0, passed:0 };
    totals[relation].tested++;
    if (passed) totals[relation].passed++;
    else failures.push(key);
  }
  for (const [index, text] of cases.entries()) {
    for (const [surface, run] of [
      ['chat', async value => (await chat([{text:value}]))[0]],
      ['search', search],
    ]) {
      const base = await run(text);
      for (const frameIndex of [index % frames.length, (index * 37 + 17) % frames.length]) {
        const { head, tail } = frames[frameIndex];
        const result = await run(head + text + tail);
        const key = `${surface}:${index}:${frameIndex}`;
        check(key + ':frame', surface + ':frame', equivalent(base,result));
        check(key + ':reply', surface + ':reply', !replyContradicts(result));
        check(key + ':leak', surface + ':leak', result.items.every(item =>
          !/\b(?:to my snack|dinner order|i had|my order was|snack portion was)\b/i.test(item.food_name)));
      }
    }
  }
  for (let index = 0; index < 20; index++) {
    const a = cases[index];
    const b = cases[index+60];
    const [left] = await chat([{text:a}]);
    const [right] = await chat([{text:b}]);
    const expected = sorted([...left.items,...right.items]);
    for (const [form,text] of [
      ['with',`${a} with ${b}`],
      ['prefix',`With ${b}, I had ${a}`],
      ['plus',`${b} + ${a}`],
      ['lines',`${a}\n${b}`],
    ]) {
      const [combined] = await chat([{text}]);
      check(`chat:${index}:${form}:companion`,'chat:companion',
        expected.length>0 && JSON.stringify(sorted(combined.items)) === JSON.stringify(expected));
    }
    const [, added] = await chat([{text:a},{text:`add ${b}`}]);
    check(`chat:${index}:add:companion`,'chat:add',
      expected.length>0 && JSON.stringify(sorted(added.items)) === JSON.stringify(expected));
  }
  const output = process.env.MM_WORDING_EVIDENCE;
  if (output) writeFileSync(output,JSON.stringify({ failures, totals },null,2),{flag:'wx'});
  const baseline = new Set(JSON.parse(readFileSync(basePath,'utf8')));
  expect(failures.filter(key=>!baseline.has(key))).toEqual([]);
}, 90_000);
