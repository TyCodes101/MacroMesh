// Independent of application parsing, trust and serving math. Require the reference ID,
// the requested portion and its nutrition on every turn, including the pending state.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function gradeConversation(row) {
  const issues = new Set();
  let prior;
  for (const turn of row.turns) {
    const remaining = [...turn.items];
    if (turn.asked) issues.add('asked');
    if (turn.save) issues.add('unexpectedSave');
    const visible = turn.actual.map(i => [i.name,i.qty,i.unit,i.kcal,i.protein,i.carbs,i.fat]);
    if (JSON.stringify(visible) !== JSON.stringify(turn.stateItems)) issues.add('stateMismatch');
    for (const i of turn.actual) {
      const index = remaining.findIndex(t => t.source === i.record);
      const expected = index < 0 ? null : remaining.splice(index,1)[0];
      const errors = [];
      if (!expected) errors.push('differentOrMissingRecord');
      else {
        const grams = i.unit === 'g' ? i.qty : i.unit === 'oz' ? i.qty * 28.3495 : i.grams;
        if (expected.unit) {
          // A menu sold by the item has a count, not a published gram weight.
          if (i.unit !== expected.unit || i.qty !== expected.quantity) errors.push('count');
          if (i.source !== 'OFFICIAL_RESTAURANT' || i.label !== 'Verified') errors.push('menuSource');
        } else if (expected.source.startsWith('snack_') && expected.measure && expected.q != null) {
          if (i.unit !== expected.measure || i.qty !== expected.q) errors.push('count');
          if (i.grams != null && !(Math.abs(i.grams - expected.grams) <= 0.51)) errors.push('weight');
        } else if (!(Math.abs(grams - expected.grams) <= 0.51) ||
            (i.grams != null && Math.abs(i.grams - expected.grams) > 0.51)) errors.push('weight');
        if (!(Math.abs(i.kcal - expected.calories) <= Math.max(2, expected.calories * 0.025))) errors.push('calories');
        if (['protein','carbs','fat'].some(k => !(Math.abs(i[k] - expected[k]) <= Math.max(0.5,expected[k]*0.04)))) errors.push('macros');
      }
      if (!['Verified','Matched','Estimated'].includes(i.label) || i.review === 'required') errors.push('review');
      if (errors.length && ['Verified','Matched'].includes(i.label)) issues.add('trustedMismatch');
      for (const code of errors) issues.add(code);
    }
    if (remaining.length) issues.add('unresolved');
    if (prior && prior.actual.length && prior.items[0].grams !== turn.items[0].grams &&
        JSON.stringify(prior.stateItems) === JSON.stringify(turn.stateItems)) issues.add('unchanged');
    prior = turn;
  }
  return [...issues];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const fixture = JSON.parse(readFileSync(process.argv[2],'utf8'));
  const scores = process.argv.slice(3).map(file => {
    const rows = JSON.parse(readFileSync(file,'utf8'));
    if (rows.length !== fixture.length) throw Error('Incomplete panel');
    const passed = new Set(), groups = {}, failures = {};
    for (const [index,row] of rows.entries()) {
      const frozen = fixture[index];
      if (row.id !== frozen.id || row.turns.length !== frozen.turns.length ||
          row.turns.some((t,j) => t.text !== frozen.turns[j].text || JSON.stringify(t.items) !== JSON.stringify(frozen.turns[j].items)))
        throw Error('Input mismatch at ' + index);
      const errors = gradeConversation(row);
      groups[frozen.group] ??= 0;
      if (!errors.length) { passed.add(row.id); groups[frozen.group]++; }
      for (const code of errors) failures[code] = (failures[code] ?? 0) + 1;
    }
    console.log(file, { passed:passed.size, groups, failures });
    return passed;
  });
  if (scores.length === 2) console.log('Lost passes', [...scores[0]].filter(id => !scores[1].has(id)));
}
