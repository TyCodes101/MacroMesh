import { chatMetrics, conversationMetrics } from './chat-metrics.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const suites = ['tests/logging-holdout-eval.test.ts', 'tests/agent-turns.test.ts'];
const grader = createHash('sha256');
for (const file of [...suites, 'tests/fixtures/simulated-users.mjs', 'tests/utils/assistantQaHarness.ts', 'vitest.setup.ts']) {
  grader.update(readFileSync(file, 'utf8').replaceAll('\r\n', '\n'));
}
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const folder = 'tmp/agent-evals';
mkdirSync(folder, { recursive: true });
const id = randomUUID();
const artifact = folder + '/' + id + '.jsonl';
writeFileSync(artifact, '');
const raw = folder + '/' + id + '.raw.json';
const result = spawnSync(process.execPath, ['node_modules/vitest/vitest.mjs', 'run', ...suites,
  '--maxWorkers=2', '--reporter=json', '--outputFile=' + raw], {
  stdio: 'inherit', timeout: 90000,
  env: { ...process.env, MM_AGENT_METRICS: artifact, npm_lifecycle_event: 'qa:agents', OPENAI_API_KEY: '', USDA_FDC_API_KEY: '' },
});
if (result.error) throw result.error;
let report;
try {
  report = JSON.parse(readFileSync(raw, 'utf8'));
} finally {
  rmSync(raw, { force: true });
}
const cases = report.testResults.flatMap(suite => suite.assertionResults.map(test => ({
  id: test.title.split(' ')[0], turns: Number(test.title.match(/\[(\d+) turns?\]/)?.[1]),
  status: test.status,
}))).sort((a, b) => a.id.localeCompare(b.id));
const rows = readFileSync(artifact, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
const metrics = chatMetrics(rows);
writeFileSync(artifact, rows.map(row => JSON.stringify({ ...row, ...conversationMetrics(row.turns) })).join('\n') + '\n');
console.log('CHAT1KSUMMARY ' + JSON.stringify(metrics));
const run = {
  metrics,
  time: new Date().toISOString(), revision: git('rev-parse', 'HEAD'),
  dirty: Boolean(git('status', '--porcelain')), grader: grader.digest('hex'),
  mode: 'offline', providerTokens: 0, cases,
};
const path = folder + '/' + id + '.json';
writeFileSync(path, JSON.stringify(run, null, 2) + '\n');
const failed = cases.filter(c => c.status !== 'passed');
console.log(path, cases.length - failed.length, '/ 20 passed, scripted turns', cases.reduce((n,c) => n + c.turns, 0));
for (const c of failed) console.error('Failed case', c.id, '- rerun npm run qa:agents');
if (process.argv[2]) {
  const base = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  if (base.grader !== run.grader || base.mode !== run.mode || base.cases.length !== cases.length ||
      cases.some((c,i) => c.id !== base.cases[i].id || c.turns !== base.cases[i].turns)) {
    throw new Error('Incompatible baseline. Run the same offline cases and grader on both revisions.');
  }
  for (const [i,c] of cases.entries()) {
    if (c.status !== base.cases[i].status) console.log(c.id, base.cases[i].status, '->', c.status);
  }
}
if (result.status !== 0 || failed.length || new Set(cases.map(c => c.id)).size !== 20 ||
    cases.length !== 20 || cases.some(c => !c.turns)) process.exitCode = 1;
