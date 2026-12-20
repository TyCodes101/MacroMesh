import { spawnSync } from 'node:child_process';

const run = spawnSync(process.execPath, [
  'node_modules/vitest/vitest.mjs', 'run', 'tests/wrong-food-oracle.test.ts',
  'tests/zero-wrong-mutations.test.mjs', 'tests/zero-wrong-hunt.test.mjs',
  'tests/trust-exit-coverage.test.ts', 'tests/zero-wrong-repairs.test.mjs',
], {
  stdio: 'inherit',
  env: { ...process.env, OPENAI_API_KEY: '', DATABASE_URL: '', MM_HUNT: 'gate', MM_MUTATIONS: 'gate' },
});
process.exitCode = run.status ?? 1;
