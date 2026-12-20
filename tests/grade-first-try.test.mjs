import { describe, expect, it } from 'vitest';
import { gradeFirstTry } from '../scripts/grade-first-try.mjs';

const item = { source:'product-a', q: 2, measure:'bar', grams:100, calories:200, protein:10, carbs:20, fat:8 };
const row = { record:'product-a', name:'Brand A bar', qty:2, unit:'bar', kcal:200, protein:10, carbs:20, fat:8, label:'Verified' };
const evaluate = (...turns) => gradeFirstTry([{ id:'example', turns }]);

describe('first-try grader', () => {
  it('accepts an exact packaged count without an unclaimed gram weight', () => {
    expect(evaluate({ items:[item], actual:[row] }).scores).toMatchObject({ passes:1, portion:1, falseTrust:0 });
  });
  it('counts unsupported trust independently of otherwise accurate nutrition', () => {
    expect(evaluate({ items:[{...item, allowTrusted:false}], actual:[row] }).scores)
      .toMatchObject({ passes:0, identity:1, falseTrust:1 });
  });
  it('flags verified copy when exact nutrition is marked Needs Review', () => {
    expect(evaluate({ items:[item], actual:[{...row,label:'Needs Review'}], reply:'Restaurant verified.' }).scores)
      .toMatchObject({ passes:0, replyContradiction:1, rightButDemoted:1, falseTrust:0 });
  });
  it('counts an unchanged companion that vanishes on correction', () => {
    const second = { ...item, source:'product-b' };
    expect(evaluate({ items:[item,second], actual:[row,{...row,record:'product-b'}] },
      { items:[{...item,q:3},second], actual:[{...row,qty:3}] }).scores)
      .toMatchObject({ passes:0, missing:1, companions:1, correctionDamage:1 });
  });
  it('requires the expected options on an ask turn', () => {
    const ask = { accept:['ask'], options:['in oil','in water'], actual:[] };
    expect(evaluate({...ask,reply:'Was it in oil or in water?'}).scores).toMatchObject({ askTurns:1, passes:1 });
    expect(evaluate({...ask,reply:'Which brand?'}).scores).toMatchObject({ missedAsk:1, passes:0 });
  });
});
