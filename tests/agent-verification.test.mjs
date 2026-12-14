import { expect, it } from 'vitest';
import { assessRun, checkBaseline } from '../scripts/agent-verification.mjs';

function fixture(failed = []) {
  const cases = Array.from({ length: 20 }, (_, i) => ({
    id: i < 10 ? 'edit-' + i : 'meal-' + i, turns: i < 10 ? 2 : 1,
    status: failed.includes(i) ? 'failed' : 'passed',
  }));
  const rows = cases.map(c => ({
    id: c.id, category: c.id.startsWith('edit') ? 'correction' : 'holdout',
    turns: Array.from({ length: c.turns }, () => ({ kind: 'log', saved: false, asked: false })),
    outcome: 'evaluated',
  }));
  return { cases, rows, runnerPassed: failed.length === 0, mode: 'offline', grader: 'same' };
}

it('accepts older quoted IDs and compares by case, independent of order', () => {
  const base = fixture([0]);
  base.cases[0].id = "edit-'0'";
  base.cases.reverse();
  checkBaseline(base, 'same');
  expect(assessRun({ ...fixture(), base })).toMatchObject({ action: 'verified', changed: ['edit-0'] });
});

it('rejects an incompatible baseline before a run', () => {
  expect(() => checkBaseline(fixture(), 'different')).toThrow(/Incompatible/);
  expect(() => checkBaseline({ ...fixture(), mode: 'live' }, 'same')).toThrow();
});

it.each(['missing', 'duplicate', 'truncated', 'skipped', 'runner', 'category'])(
  'fails closed on %s evidence', reason => {
    const run = fixture();
    if (reason === 'missing') run.rows.pop();
    if (reason === 'duplicate') run.rows[0] = run.rows[1];
    if (reason === 'truncated') run.rows[0].turns.pop();
    if (reason === 'skipped') run.cases[0].status = 'skipped';
    if (reason === 'runner') run.runnerPassed = false;
    if (reason === 'category') run.rows[0].category = 'holdout';
    expect(assessRun(run).action).toBe('inspect_harness');
  },
);

it('stops on repeated evidence or after two repairs and exits early when verified', () => {
  const base = fixture([0, 1, 2]);
  expect(assessRun(base).action).toBe('diagnose');
  expect(assessRun({ ...base, base }).action).toBe('reassess');
  const improved = fixture([0, 1]);
  const checkpoint = assessRun({ ...improved, base });
  expect(checkpoint.action).toBe('diagnose');
  const previous = { ...improved, checkpoint };
  expect(assessRun({ ...fixture([0]), base: previous }).action).toBe('reassess');
  const success = { ...fixture(), checkpoint: assessRun({ ...fixture(), base: previous }) };
  expect(success.checkpoint.action).toBe('verified');
  expect(assessRun({ ...fixture(), base: success }).attempts).toBe(0);
});

it('blocks a swapped failure, unsafe save or confidently wrong result', () => {
  expect(assessRun({ ...fixture([1]), base: fixture([0]) }).regressions).toEqual(['edit-1']);
  const run = fixture();
  run.rows[3].turns[0].saved = true;
  run.rows[4].outcome = 'confidently_wrong';
  run.rows[11].outcome = 'wrong';
  expect(assessRun(run)).toMatchObject({ action: 'inspect_regression', unsafe: ['edit-3', 'edit-4', 'meal-11'] });
});
