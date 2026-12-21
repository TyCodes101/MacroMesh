import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { gradeCase } from '../scripts/grade-match.mjs';

const row = (name, kcal, label = 'Estimated') => ({ name, kcal, label });
const result = (actual, asked = false) => ({ turns: [{ actual, asked }] });
const meal = { mode: 'match', askOk: false, expect: [{ re: 'rice', lo: 90, hi: 110 }, { re: 'rice|bean', lo: 190, hi: 210 }] };

describe('match grader', () => {
  it('needs a separate row for every food', () => {
    expect(gradeCase(meal, result([row('Beans', 200), row('Rice', 100)])).pass).toBe(true);
    expect(gradeCase(meal, result([row('Rice', 100)])).reason).toBe('missing_food');
    expect(gradeCase(meal, result([row('Rice', 100), row('Beans', 200), row('Tea', 2)])).reason).toBe('extra_food');
  });

  it('flags a wrong amount shown as trusted', () => {
    expect(gradeCase(meal, result([row('Rice', 100), row('Beans', 400, 'Verified')])))
      .toEqual({ pass: false, reason: 'wrong_calories', falseTrust: true });
  });

  it('fails a needless question', () => {
    expect(gradeCase(meal, result([row('Beans', 200), row('Rice', 100)], true)).reason).toBe('needless_question');
  });

  it('never accepts a trusted row for a vague or unknown food', () => {
    for (const mode of ['vague', 'no_match']) {
      expect(gradeCase({ mode, expect: [] }, result([row('Soup', 90, 'Matched')], true)).falseTrust).toBe(true);
      expect(gradeCase({ mode, expect: [] }, result([])).pass).toBe(true);
    }
  });
});

it('gives every holdout food a source and a usable range', () => {
  const panel = JSON.parse(readFileSync('tests/fixtures/match-holdout.json', 'utf8'));
  expect(panel.length).toBeGreaterThanOrEqual(60);
  expect(new Set(panel.map((c) => c.id)).size).toBe(panel.length);
  for (const c of panel) {
    expect(c.mode === 'match' ? c.expect.length > 0 : Boolean(c.why), c.id).toBe(true);
    for (const e of c.expect) expect(Boolean(e.source) && e.lo <= e.hi, c.id).toBe(true);
  }
});
