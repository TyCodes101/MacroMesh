import { assessRun, caseId, checkBaseline } from './agent-verification.mjs';
import { chatMetrics, conversationMetrics } from './chat-metrics.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const roles = ['builder', 'designer', 'verifier'].map(role => 'calorie-compass-' + role);
for (const [dir, ext] of [['.codex/agents', '.toml'], ['.claude/agents', '.md']]) {
  const ids = readdirSync(dir).filter(f => f.endsWith(ext)).map(f => {
    const id = f.slice(0, -ext.length);
    const declared = readFileSync(dir + '/' + f, 'utf8').match(/^name\s*[:=]\s*["']?([\w-]+)/m)?.[1];
    if (declared !== id) throw new Error(dir + '/' + f + ' has a mismatched role ID');
    return id;
  }).sort();
  if (ids.join() !== roles.join()) throw new Error(dir + ' must define ' + roles.join(', '));
}

const suites = ['tests/logging-holdout-eval.test.ts', 'tests/agent-turns.test.ts'];
const grader = createHash('sha256');
for (const file of [...suites, 'tests/fixtures/simulated-users.mjs', 'tests/utils/assistantQaHarness.ts', 'vitest.setup.ts']) {
  grader.update(readFileSync(file, 'utf8').replaceAll('\r\n', '\n'));
}
const fingerprint = grader.digest('hex');
const base = process.argv[2] ? JSON.parse(readFileSync(process.argv[2], 'utf8')) : null;
if (process.argv[2]) checkBaseline(base, fingerprint);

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
const path = folder + '/' + id + '.json';
let report;
let rows;
try {
  if (result.error) throw result.error;
  report = JSON.parse(readFileSync(raw, 'utf8'));
  if (!Array.isArray(report?.testResults)) throw new Error('Missing Vitest results');
  rows = readFileSync(artifact, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
  if (rows.some(row => typeof row?.id !== 'string')) throw new Error('Invalid evidence');
} catch {
  const checkpoint = { action: 'inspect_harness', reason: result.error?.code ?? 'missing_or_invalid_report' };
  writeFileSync(path, JSON.stringify({ time: new Date().toISOString(), mode: 'offline', checkpoint }) + '\n');
  console.error(path, 'AGENT_CHECKPOINT', JSON.stringify(checkpoint));
  throw new Error('Agent checks could not establish a result.');
} finally {
  rmSync(raw, { force: true });
}
const cases = report.testResults.flatMap(suite => suite.assertionResults.map(test => ({
  id: caseId(test.title.split(' ')[0]), turns: Number(test.title.match(/\[(\d+) turns?\]/)?.[1]),
  status: test.status,
}))).sort((a, b) => a.id.localeCompare(b.id));
const checkpoint = assessRun({ cases, rows, runnerPassed: result.status === 0, base });
const metrics = checkpoint.action === 'inspect_harness' ? null : chatMetrics(rows);
if (metrics) writeFileSync(artifact, rows.map(row => JSON.stringify({ ...row, ...conversationMetrics(row.turns) })).join('\n') + '\n');
if (metrics) console.log('CHAT1KSUMMARY ' + JSON.stringify(metrics));
const run = {
  metrics,
  time: new Date().toISOString(), revision: git('rev-parse', 'HEAD'),
  dirty: Boolean(git('status', '--porcelain')), grader: fingerprint, checkpoint,
  mode: 'offline', providerTokens: 0, cases,
};
writeFileSync(path, JSON.stringify(run, null, 2) + '\n');
const failed = cases.filter(c => c.status !== 'passed');
console.log(path, cases.length - failed.length, '/ 20 passed, scripted turns', cases.reduce((n,c) => n + c.turns, 0));
console.log('AGENT_CHECKPOINT ' + JSON.stringify(checkpoint));
if (checkpoint.action !== 'verified') process.exitCode = 1;
