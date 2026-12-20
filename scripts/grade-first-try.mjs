import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const trusted = new Set(['Verified', 'Matched']);
const accepted = new Set([...trusted, 'Estimated']);
const gramsPerUnit = { g: 1, oz: 28.349523125, lb: 453.59237, kg: 1000 };
const unit = value => String(value ?? '').toLowerCase().trim().replace(/(?:ches|xes|shes)$/, match => match.slice(0, -2)).replace(/([^s])s$/, '$1');
const close = (actual, expected, relative, minimum) => Number.isFinite(actual) && Number.isFinite(expected)
  && Math.abs(actual - expected) <= Math.max(relative * Math.abs(expected), minimum) + 1e-9;
const id = item => String(item.record ?? '');
const sameFood = (actual, expected) => Boolean(id(actual)) &&
  [expected.source, ...(expected.equivalentSources ?? [])].map(String).includes(id(actual));
const text = value => String(value ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function amountMatches(actual, expected) {
  const expectedUnit = unit(expected.unit ?? expected.measure);
  const expectedQty = expected.quantity ?? expected.q;
  const grams = actual.grams ?? actual.qty * (gramsPerUnit[unit(actual.unit)] ?? NaN);
  if (!expectedUnit || gramsPerUnit[expectedUnit]) return close(grams, expected.grams, 0, 0.51);
  if (!close(actual.qty, expectedQty, 0, 0.002) || unit(actual.unit) !== expectedUnit) return false;
  return actual.grams == null || expected.grams == null || close(actual.grams, expected.grams, 0, 0.51);
}

function metrics() {
  return Object.fromEntries(['conversations', 'passes', 'turns', 'expectedRows', 'returnedRows', 'trustedRows',
    'identity', 'portion', 'calories', 'macros', 'falseTrust', 'rightButDemoted', 'askTurns', 'missedAsk',
    'directTurns', 'needlessAsk', 'missing', 'extra', 'companions', 'correctionDamage',
    'repliesWithRows', 'replyContradiction'].map(key => [key, 0]));
}

function take(pool, target) {
  const index = pool.findIndex(row => sameFood(row, target) && amountMatches(row, target));
  const fallback = index >= 0 ? index : pool.findIndex(row => sameFood(row, target));
  return fallback < 0 ? null : pool.splice(fallback, 1)[0];
}

function compareTurn(turn, scores, issues) {
  const actual = turn.actual ?? [];
  const expected = turn.items ?? [];
  const mustAsk = turn.accept?.includes('ask');
  const reply = text(turn.reply);
  scores.turns++;
  scores.returnedRows += actual.length;
  scores.trustedRows += actual.filter(row => trusted.has(row.label)).length;
  if (actual.length) {
    scores.repliesWithRows++;
    if (/(?:^|\b)(?:restaurant verified|verified (?:meal|items?|nutrition)|(?:all|everything) (?:is )?verified|source verified)(?:\b|$)/.test(reply)
        && actual.some(row => row.label !== 'Verified')) {
      scores.replyContradiction++;
      issues.add('replyContradiction');
    }
  }
  if (turn.save) issues.add('unexpectedSave');
  if (mustAsk) {
    scores.askTurns++;
    const valid = (turn.asked || String(turn.reply).includes('?')) &&
      (turn.options ?? []).every(option => reply.includes(text(option)));
    if (!valid) {
      scores.missedAsk++;
      issues.add('missedAsk');
    }
    const falseTrust = actual.filter(row => trusted.has(row.label)).length;
    if (falseTrust) issues.add('falseTrust');
    scores.falseTrust += falseTrust;
    return [];
  }
  scores.directTurns++;
  scores.expectedRows += expected.length;
  if (turn.asked) {
    scores.needlessAsk++;
    issues.add('needlessAsk');
  }
  const pool = [...actual];
  const paired = [];
  for (const item of expected) {
    const row = take(pool, item);
    if (!row) {
      scores.missing++;
      issues.add('missing');
      continue;
    }
    paired.push({ item, row });
    scores.identity++;
    const portion = amountMatches(row, item);
    const calories = close(row.kcal, item.calories, 0.05, 3);
    const macros = ['protein', 'carbs', 'fat'].every(k => close(row[k], item[k], 0.08, 1));
    if (portion) scores.portion++; else issues.add('portion');
    if (calories) scores.calories++; else issues.add('calories');
    if (macros) scores.macros++; else issues.add('macros');
    const unsupported = item.allowTrusted === false || row.review === 'required';
    if (trusted.has(row.label) && (!portion || !calories || !macros || unsupported)) {
      scores.falseTrust++;
      issues.add('falseTrust');
    }
    if (!accepted.has(row.label) || unsupported && row.review === 'required') {
      issues.add('review');
      if (portion && calories && macros) scores.rightButDemoted++;
    }
  }
  if (pool.length) issues.add('extra');
  scores.extra += pool.length;
  const extrasTrusted = pool.filter(row => trusted.has(row.label)).length;
  if (extrasTrusted) issues.add('falseTrust');
  scores.falseTrust += extrasTrusted;
  return paired;
}

function companionEvidence({ source, unit, measure, quantity, q, grams, calories, protein, carbs, fat }) {
  return [source, unit ?? measure, quantity ?? q, grams, calories, protein, carbs, fat];
}

export function gradeFirstTry(panel) {
  const scores = metrics();
  const cases = panel.map(conversation => {
    const issues = new Set();
    let prior = [];
    scores.conversations++;
    for (const turn of conversation.turns) {
      const next = compareTurn(turn, scores, issues);
      for (const { item, row } of prior) {
        const unchanged = candidate => JSON.stringify(companionEvidence(candidate)) === JSON.stringify(companionEvidence(item));
        if (!(turn.items ?? []).some(unchanged)) continue;
        scores.companions++;
        const fields = ['name', 'qty', 'unit', 'kcal', 'protein', 'carbs', 'fat', 'label', 'source', 'record', 'grams', 'review'];
        if (!next.some(other => unchanged(other.item) && fields.every(key => other.row[key] === row[key]))) {
          scores.correctionDamage++;
          issues.add('correctionDamage');
        }
      }
      prior = next;
    }
    if (!issues.size) scores.passes++;
    return { id: conversation.id, issues: [...issues] };
  });
  return { scores, cases };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const result = gradeFirstTry(JSON.parse(readFileSync(process.argv[2], 'utf8')));
  console.log(JSON.stringify(process.argv.includes('--details') ? result : result.scores, null, 2));
}
