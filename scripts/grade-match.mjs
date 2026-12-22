// Scores a panel of { mode, askOk, expect:[{ re, lo, hi }] } cases against the results
// tests/unseen-panel.test.ts writes. Usage: node scripts/grade-match.mjs <panel> <results> [--misses]
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const TRUSTED = new Set(['verified', 'matched']);
const isTrusted = (row) => TRUSTED.has(String(row.label ?? '').toLowerCase());

/** Pairs every expected food with its own row, so one row cannot satisfy two foods. */
function pairs(expect, rows, fits, used = new Set(), i = 0) {
  if (i === expect.length) return true;
  return rows.some((row, r) => !used.has(r) && fits(expect[i], row)
    && pairs(expect, rows, fits, new Set([...used, r]), i + 1));
}

export function gradeCase(panelCase, result) {
  const turn = result?.turns.at(-1);
  if (!turn) return { pass: false, reason: 'no_result', falseTrust: false };
  const rows = turn.actual;
  const fail = (reason, falseTrust = false) => ({ pass: false, reason, falseTrust });
  // A request that failed says nothing about the food, so it is never a pass.
  if (result.turns.some((each) => each.error)) return fail('request_failed');

  if (panelCase.mode === 'no_match') {
    if (rows.some(isTrusted)) return fail('trusted_row_for_unmatchable', true);
    return rows.length && !turn.asked ? fail('logged_unmatchable_without_asking') : { pass: true, falseTrust: false };
  }
  if (panelCase.mode === 'vague') {
    if (rows.some(isTrusted)) return fail('trusted_row_for_vague', true);
    return { pass: true, falseTrust: false };
  }

  const named = (want, row) => new RegExp(want.re, 'i').test(row.name);
  const right = (want, row) => named(want, row) && row.kcal >= want.lo && row.kcal <= want.hi;
  const falseTrust = rows.some((row) => isTrusted(row) && !panelCase.expect.some((want) => right(want, row)));
  if (!rows.length) return fail(turn.asked ? 'asked_instead' : 'empty');
  if (!pairs(panelCase.expect, rows, named)) {
    return fail(rows.length < panelCase.expect.length ? 'missing_food' : 'wrong_food', falseTrust);
  }
  if (rows.length > panelCase.expect.length) return fail('extra_food', falseTrust);
  if (!pairs(panelCase.expect, rows, right)) return fail('wrong_calories', falseTrust);
  if (turn.asked && !panelCase.askOk) return fail('needless_question');
  return { pass: true, falseTrust: false };
}

export function gradePanel(panel, results) {
  const byId = new Map(results.map((r) => [r.id, r]));
  return panel.map((c) => ({ id: c.id, group: c.group, ...gradeCase(c, byId.get(c.id)) }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [panelPath, resultsPath, flag] = process.argv.slice(2);
  const panel = JSON.parse(readFileSync(panelPath, 'utf8'));
  const results = JSON.parse(readFileSync(resultsPath, 'utf8'));
  const grades = gradePanel(panel, results);
  const groups = {};
  for (const g of grades) {
    groups[g.group] ??= [0, 0];
    groups[g.group][0] += g.pass ? 1 : 0;
    groups[g.group][1] += 1;
  }
  console.log(`${grades.filter((g) => g.pass).length}/${grades.length} right, ${grades.filter((g) => g.falseTrust).length} wrong rows trusted`);
  for (const [name, [ok, all]] of Object.entries(groups)) console.log(`  ${name}: ${ok}/${all}`);
  if (flag === '--misses') for (const g of grades.filter((x) => !x.pass)) console.log(`${g.id} ${g.reason}${g.falseTrust ? ' FALSE-TRUST' : ''}`);
}
