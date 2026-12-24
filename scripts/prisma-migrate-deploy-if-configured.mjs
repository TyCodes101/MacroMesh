import { existsSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { resolvePreviewMigrationEnvironment } from '../lib/deployment/databaseTarget.ts';

// Neon suspends an idle database, and waking it can take longer than Prisma's 5 second connect limit.
const RETRY_DELAYS_MS = [3_000, 6_000, 12_000];

function truthy(value) {
  return /^(1|true|yes)$/i.test(String(value ?? '').trim());
}

function resolvePrismaCommand(cwd = process.cwd()) {
  const binaryName = process.platform === 'win32' ? 'prisma.cmd' : 'prisma';
  const localBinary = path.join(cwd, 'node_modules', '.bin', binaryName);
  if (existsSync(localBinary)) {
    return localBinary;
  }

  return process.platform === 'win32' ? 'npx.cmd' : 'npx';
}

/** @param {Readonly<Record<string, string | undefined>>} env */
export function getPrismaMigrationPlan(env = process.env, cwd = process.cwd()) {
  const preview = env.VERCEL_ENV === 'preview';
  const isolated = preview ? resolvePreviewMigrationEnvironment(env) : null;
  if (isolated?.error) return { shouldRun: false, reason: isolated.error, command: null, args: [], failed: true };

  if (truthy(env.SKIP_PRISMA_MIGRATE_DEPLOY)) {
    return {
      shouldRun: false,
      reason: 'SKIP_PRISMA_MIGRATE_DEPLOY is set.',
      command: null,
      args: [],
    };
  }

  const databaseUrl = String(env.DATABASE_URL ?? '').trim();
  if (!databaseUrl) {
    return {
      shouldRun: false,
      reason: 'DATABASE_URL is not configured.',
      command: null,
      args: [],
    };
  }

  if (/^file:/i.test(databaseUrl)) {
    return {
      shouldRun: false,
      reason: 'DATABASE_URL points to a local file database.',
      command: null,
      args: [],
    };
  }

  if (!preview && env.VERCEL_ENV !== 'production') {
    return {
      shouldRun: false,
      reason: 'Only a confirmed Vercel production build can deploy migrations.',
      command: null,
      args: [],
    };
  }

  const command = resolvePrismaCommand(cwd);
  const args = path.basename(command).startsWith('npx')
    ? ['prisma', 'migrate', 'deploy']
    : ['migrate', 'deploy'];

  return {
    shouldRun: true,
    reason: 'DATABASE_URL is configured.',
    command,
    args,
    ...(isolated?.env ? { childEnv: isolated.env } : {}),
  };
}

/**
 * Runs the migration and tries again only on P1001, where Prisma never reached the database
 * and so applied nothing. Any other failure stops the build at once.
 * @param {{ command: string, args: string[], childEnv?: NodeJS.ProcessEnv }} plan
 */
export async function runMigration(plan, { delaysMs = RETRY_DELAYS_MS } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    const result = spawnSync(plan.command, plan.args, {
      cwd: process.cwd(),
      env: plan.childEnv ?? process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      shell: false,
    });
    const stdout = result.stdout ?? '';
    const stderr = result.stderr ?? '';

    // Preview output stays hidden because it names the preview database.
    if (!plan.childEnv) {
      process.stdout.write(stdout);
      process.stderr.write(stderr);
    }

    const unreachable = result.status !== 0 && /Error: P1001\b/.test(stdout + stderr);
    if (unreachable && attempt < delaysMs.length) {
      console.log(`[prisma] The database did not answer. Trying again in ${delaysMs[attempt] / 1000} seconds.`);
      await wait(delaysMs[attempt]);
      continue;
    }

    if (/Error: P30(?:09|18)\b/.test(stdout + stderr)) {
      console.error('[prisma] A database update stopped partway. Every deploy will fail until it is resolved, and the site keeps running the previous version. Steps: docs/backend/BACKUP_RESTORE.md, "A database update failed".');
    }

    if (plan.childEnv) {
      if (result.status !== 0) console.error('[prisma] Preview database migration failed.');
      else console.log('[prisma] Preview database migrations finished.');
    } else if (result.error) {
      console.error(`[prisma] Failed to start migration deploy: ${result.error.message}`);
    }
    return result.status ?? 1;
  }
}

async function run() {
  const plan = getPrismaMigrationPlan(process.env, process.cwd());

  if (plan.failed) {
    console.error('[prisma] ' + plan.reason);
    return 1;
  }
  if (!plan.shouldRun) {
    console.log(`[prisma] Skipping migration deploy: ${plan.reason}`);
    return 0;
  }

  if (truthy(process.env.PRISMA_MIGRATE_DEPLOY_DRY_RUN)) {
    console.log(`[prisma] Dry run: ${plan.command} ${plan.args.join(' ')}`);
    return 0;
  }

  console.log('[prisma] Deploying database migrations before build.');
  return runMigration(plan);
}

const entryPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (entryPath === fileURLToPath(import.meta.url)) {
  process.exitCode = await run();
}
