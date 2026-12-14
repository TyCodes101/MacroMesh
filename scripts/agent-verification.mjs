// Vitest quotes string parameters in titles. Preserve compatibility with older reports.
export function caseId(id) {
  return id.replace(/^edit-['"]([\w-]+)['"]$/, 'edit-$1');
}

export function checkBaseline(base, grader) {
  if (base?.mode !== 'offline' || base.grader !== grader || !Array.isArray(base.cases)
    || base.cases.length !== 20 || base.cases.some(c => typeof c?.id !== 'string'
      || !Number.isInteger(c.turns) || c.turns < 1 || typeof c.status !== 'string')
    || new Set(base.cases.map(c => caseId(c.id))).size !== 20) {
    throw new Error('Incompatible baseline. Compare the same offline cases and grader.');
  }
}

// Compare only case evidence. Never store failure messages, prompts or tool output.
export function assessRun({ cases, rows, runnerPassed, base }) {
  const byId = new Map(rows.map(row => [row.id, row]));
  const previous = new Map(base?.cases.map(c => [caseId(c.id), c]) ?? []);
  const failures = cases.filter(c => c.status !== 'passed').map(c => c.id);
  const regressions = failures.filter(id => previous.get(id)?.status === 'passed');
  const changed = cases.filter(c => previous.has(c.id) && previous.get(c.id).status !== c.status)
    .map(c => c.id);
  const incomplete = cases.filter(c => {
    const row = byId.get(c.id);
    return !Number.isInteger(c.turns) || c.turns < 1 || !Array.isArray(row?.turns)
      || row.turns.length !== c.turns || !row.outcome
      || row.category !== (c.id.startsWith('edit-') ? 'correction' : 'holdout')
      || row.turns.some(t => !t?.kind || typeof t.asked !== 'boolean' || typeof t.saved !== 'boolean');
  }).map(c => c.id);
  const invalid = cases.length !== 20 || cases.filter(c => c.id.startsWith('edit-')).length !== 10
    || cases.filter(c => c.id.startsWith('meal-')).length !== 10
    || cases.reduce((total, c) => total + c.turns, 0) !== 30 || new Set(cases.map(c => c.id)).size !== 20
    || rows.length !== 20 || byId.size !== 20 || incomplete.length
    || cases.some(c => c.status !== 'passed' && c.status !== 'failed')
    || (base && cases.some(c => previous.get(c.id)?.turns !== c.turns))
    || (!runnerPassed && !failures.length);
  const passed = new Set(cases.filter(c => c.status === 'passed').map(c => c.id));
  const unsafe = rows.filter(row => row.outcome === 'confidently_wrong'
    || (Array.isArray(row.turns) && row.turns.some(t => t?.saved))
    || (passed.has(row.id) && !['evaluated', 'right_confident', 'right_labeled_estimate', 'clarified_ok'].includes(row.outcome)))
    .map(row => row.id);
  const repeated = failures.length > 0 && base && !changed.length;
  const attempts = base?.cases.some(c => c.status === 'failed') ? (base.checkpoint?.attempts ?? 0) + 1 : 0;
  let action = 'verified';
  if (invalid) action = 'inspect_harness';
  else if (unsafe.length || regressions.length) action = 'inspect_regression';
  else if (repeated || (failures.length && attempts >= 2)) action = 'reassess';
  else if (failures.length) action = 'diagnose';
  return { action, attempts, failures, incomplete, regressions, unsafe, changed };
}
