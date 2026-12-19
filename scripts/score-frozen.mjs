import { readFileSync } from 'node:fs';

export function score(rows) {
  const groups = { confident:[], correct:[], needless:[], missing:[], range:[], wrongTarget:[] };
  for (const { id, turns } of rows) {
    const errors = new Set();
    let previous;
    for (const t of turns) {
      const ask = t.accept.includes('ask');
      if (ask !== t.asked) errors.add(ask ? 'unresolved' : 'needless');
      const remaining = [...t.items];
      for (const a of t.actual) {
        const trusted = ['Verified','Matched'].includes(a.label);
        const index = remaining.findIndex(i => new RegExp(i.re,'i').test(a.name));
        const expected = index >= 0 ? remaining.splice(index,1)[0] : null;
        const outside = expected && !(a.kcal >= expected.min && a.kcal <= expected.max);
        if (outside && !ask) errors.add('range');
        if (!expected) errors.add('extra');
        if (trusted && (!expected || outside || !t.accept.includes('trusted'))) errors.add('confident');
        if (!ask && !t.accept.includes(trusted ? 'trusted' : a.label?.toLowerCase())) errors.add('label');
      }
      if (remaining.length && !ask) errors.add('missing');
      if (previous) {
        // A previously correct, unchanged companion must not disappear or change during an edit.
        for (const i of t.items) {
          if (!previous.items.some(p => p.re === i.re && p.min === i.min && p.max === i.max)) continue;
          const find = turn => turn.actual.find(a => new RegExp(i.re,'i').test(a.name));
          const old = find(previous), now = find(t);
          if (old && old.kcal >= i.min && old.kcal <= i.max &&
              (!now || ['name','kcal','qty','unit'].some(k => old[k] !== now[k]))) errors.add('wrongTarget');
        }
      }
      previous = t;
    }
    if (!errors.size) groups.correct.push(id);
    for (const key of errors) groups[key]?.push(id);
  }
  return groups;
}

if (['baseline','final'].includes(process.argv[2])) {
  for (const panel of ['A','B','C']) frozenScore(process.argv[2], panel);
} else for (const path of process.argv.slice(2)) {
  const groups = score(JSON.parse(readFileSync(path,'utf8')));
  console.log(path, Object.fromEntries(Object.entries(groups).map(([k,v]) => [k,v.length])), groups.confident.join(','));
}
// Grade each conversation once per metric, even when several turns fail.
function frozenScore(stage, panel) {
  const read = path => JSON.parse(readFileSync(path,'utf8'));
  const samples = read('tests/fixtures/zero-wrong-panel-'+panel+'-2026-12-18.json');
  const rows = read('tmp/'+stage+'-'+panel+'.json');
  if (samples.length !== rows.length) throw Error('Incomplete panel');
  const totals = {correct:0, critical:0, major:0, minor:0, asked:0, missing:0, range:0};
  const failures = [];
  for (const [index, sample] of samples.entries()) {
    const row = rows[index];
    if (row.id !== sample.id || row.results.length !== sample.turns.length) throw Error('Misaligned sample');
    const flags = new Set();
    for (const [i, {items, asked}] of row.results.entries()) {
      const remaining = [...sample.turns[i].items];
      if (asked) {
        flags.add('asked');
        if (!remaining.some(f=>f.ask)) flags.add('minor');
      }
      for (const a of items) {
        const name = a.food_name.toLowerCase().replace(/['’]/g,'');
        const trusted = ['Verified','Matched'].includes(a.confidence_label);
        const pos = remaining.findIndex(f=>new RegExp(f.must,'i').test(name) && !new RegExp(f.mustNot,'i').test(name));
        if (pos < 0) {
          flags.add(trusted ? 'critical' : 'major');
          continue;
        }
        const [f] = remaining.splice(pos,1);
        const same = a.unit===f.unit || f.unit==='each' && !/^(g|grams?|ml|oz|cups?|lb|tbsp|tsp)$/i.test(a.unit);
        const wrongQuantity = same && Math.abs(a.quantity-f.amount)>f.tolerance*f.amount;
        const wrongEnergy = f.kcal!==null && Math.abs(a.calories-f.kcal)>Math.max(2,f.kcal*f.kcalTolerance);
        const unproven = !same && f.kcal===null;
        if (wrongQuantity || wrongEnergy || unproven || !f.labels.includes(a.confidence_label)) {
          if (wrongQuantity || wrongEnergy) flags.add('range');
          const extreme = (f.kcal!==null && (a.calories>2*f.kcal || a.calories<f.kcal/2)) ||
            (same && (a.quantity>2*f.amount || a.quantity<f.amount/2));
          flags.add(trusted ? 'critical' : extreme ? 'major' : 'minor');
        }
      }
      if (remaining.some(f=>!asked || !f.ask)) {
        flags.add('missing');
        flags.add('major');
      }
    }
    for (const flag of flags) totals[flag]++;
    if (![...flags].some(f=>f!=='asked')) totals.correct++;
    else failures.push([sample.id,...flags]);
  }
  console.log(panel,JSON.stringify(totals));
  if (stage==='final') console.log('Critical IDs',failures.filter(r=>r.includes('critical')).map(r=>r[0]));
}
