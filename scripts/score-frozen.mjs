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

for (const path of process.argv.slice(2)) {
  const groups = score(JSON.parse(readFileSync(path,'utf8')));
  console.log(path, Object.fromEntries(Object.entries(groups).map(([k,v]) => [k,v.length])), groups.confident.join(','));
}
