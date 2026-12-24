import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getPrismaMigrationPlan, runMigration } from '../scripts/prisma-migrate-deploy-if-configured.mjs';

describe('Prisma migration deploy build guard', () => {
  it('prevents a Vercel preview build from migrating a configured shared database', () => {
    const plan = getPrismaMigrationPlan({ VERCEL_ENV: 'preview', DATABASE_URL: 'postgresql://example.invalid/macromesh' });
    expect(plan).toMatchObject({ shouldRun: false, failed: true });
  });
  const pooled = 'postgresql://user@preview-pooler.example.invalid/db';
  const direct = 'postgresql://user@preview.example.invalid/db';
  const shared = 'postgresql://user@prod.example.invalid/db';
  const preview = {
    VERCEL_ENV: 'preview', DATABASE_URL: shared, DATABASE_URL_UNPOOLED: shared,
    PREVIEW_DB_DATABASE_URL: pooled, PREVIEW_DB_DATABASE_URL_UNPOOLED: direct,
  };

  it('overrides both Prisma variables in the preview child environment only', () => {
    const plan = getPrismaMigrationPlan(preview);
    expect(plan).toMatchObject({ shouldRun: true, childEnv: { DATABASE_URL: pooled, DATABASE_URL_UNPOOLED: direct } });
    expect(preview.DATABASE_URL).toBe(shared);
    expect(preview.DATABASE_URL_UNPOOLED).toBe(shared);
    expect(getPrismaMigrationPlan({ ...preview, VERCEL_ENV: 'production' })).not.toHaveProperty('childEnv');
  });

  it.each([undefined, shared])('fails when the isolated direct URL is missing or points elsewhere', (directUrl) => {
    expect(getPrismaMigrationPlan({ ...preview, PREVIEW_DB_DATABASE_URL_UNPOOLED: directUrl }))
      .toMatchObject({ shouldRun: false, failed: true });
  });

  it('allows skipping migrations only after preview isolation validates', () => {
    expect(getPrismaMigrationPlan({ ...preview, SKIP_PRISMA_MIGRATE_DEPLOY: 'true' })).toMatchObject({ shouldRun: false });
    expect(getPrismaMigrationPlan({ VERCEL_ENV: 'preview', SKIP_PRISMA_MIGRATE_DEPLOY: 'true' }))
      .toMatchObject({ shouldRun: false, failed: true });
  });

  it('skips safely when DATABASE_URL is not configured', () => {
    const plan = getPrismaMigrationPlan({}, process.cwd());

    expect(plan.shouldRun).toBe(false);
    expect(plan.reason).toMatch(/DATABASE_URL/i);
  });

  it('skips migrations when a build has a database but no verified environment', () => {
    const plan = getPrismaMigrationPlan({ DATABASE_URL: 'postgresql://example.invalid/macromesh' });
    expect(plan.shouldRun).toBe(false);
  });

  it('honors the explicit skip override', () => {
    const plan = getPrismaMigrationPlan(
      {
        DATABASE_URL: 'postgresql://example.invalid/macromesh',
        SKIP_PRISMA_MIGRATE_DEPLOY: '1',
      },
      process.cwd()
    );

    expect(plan.shouldRun).toBe(false);
    expect(plan.reason).toMatch(/skip/i);
  });

  it('plans to deploy migrations when a production database URL is present', () => {
    const plan = getPrismaMigrationPlan(
      {
        DATABASE_URL: 'postgresql://example.invalid/macromesh',
        VERCEL_ENV: 'production',
      },
      process.cwd()
    );

    expect(plan.shouldRun).toBe(true);
    expect(plan.command).toContain('prisma');
    expect(plan.args).toEqual(['migrate', 'deploy']);
  });

  it('wires the migration guard into npm build so TestFlight deploys have the current schema', () => {
    const packageJson = JSON.parse(readFileSync(path.join(process.cwd(), 'package.json'), 'utf8')) as {
      scripts?: Record<string, string>;
    };

    expect(packageJson.scripts?.build).toMatch(/prisma-migrate-deploy-if-configured/);
    expect(packageJson.scripts?.build).toMatch(/next build/);
  });
});

describe('Prisma migration deploy retry', () => {
  let directory: string;
  let attemptsFile: string;
  let printed: string;

  beforeEach(() => {
    directory = mkdtempSync(path.join(tmpdir(), 'migrate-retry-'));
    attemptsFile = path.join(directory, 'attempts');
    printed = '';
    const record = (chunk: unknown) => {
      printed += String(chunk);
      return true;
    };
    vi.spyOn(process.stdout, 'write').mockImplementation(record);
    vi.spyOn(process.stderr, 'write').mockImplementation(record);
    vi.spyOn(console, 'log').mockImplementation(record);
    vi.spyOn(console, 'error').mockImplementation(record);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(directory, { recursive: true, force: true });
  });

  /** A real child process that fails with `message` until attempt number `succeedsOn`. */
  function migration(message: string, succeedsOn: number) {
    const script = `
      const fs = require('node:fs');
      fs.appendFileSync(process.argv[1], 'x');
      if (fs.readFileSync(process.argv[1], 'utf8').length < Number(process.argv[3])) {
        console.error(process.argv[2]);
        process.exit(1);
      }
      console.log('No pending migrations to apply.');`;
    return { command: process.execPath, args: ['-e', script, attemptsFile, message, String(succeedsOn)] };
  }
  const attempts = () => readFileSync(attemptsFile, 'utf8').length;
  const asleep = "Error: P1001: Can't reach database server at `db.example.invalid:5432`";

  it('tries again when the database was still waking up', async () => {
    expect(await runMigration(migration(asleep, 3), { delaysMs: [0, 0, 0] })).toBe(0);
    expect(attempts()).toBe(3);
    expect(printed).toContain('No pending migrations to apply.');
  });

  it('still fails the build when the database never answers', async () => {
    expect(await runMigration(migration(asleep, 99), { delaysMs: [0, 0] })).toBe(1);
    expect(attempts()).toBe(3);
    expect(printed).toContain('P1001');
  });

  it('never repeats a migration that failed for another reason', async () => {
    const failed = 'Error: P3018 A migration failed to apply. Migration name: 20261222_example_P10011';
    expect(await runMigration(migration(failed, 2), { delaysMs: [0, 0] })).toBe(1);
    expect(attempts()).toBe(1);
    expect(printed).toContain('docs/backend/BACKUP_RESTORE.md');
  });

  it('retries a preview database without printing its output', async () => {
    const plan = { ...migration(asleep, 2), childEnv: { ...process.env } };
    expect(await runMigration(plan, { delaysMs: [0] })).toBe(0);
    expect(attempts()).toBe(2);
    expect(printed).not.toContain('db.example.invalid');
  });

  it('fails without retrying when Prisma cannot be started', async () => {
    const missing = { command: path.join(directory, 'missing'), args: [] };
    expect(await runMigration(missing, { delaysMs: [0] })).toBe(1);
    expect(printed).toContain('Failed to start migration deploy');
  });
});

describe('migration files', () => {
  const migrations = path.join(process.cwd(), 'prisma/migrations');
  const names = readdirSync(migrations, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);

  // Postgres undoes a whole file when one statement fails, unless the file ends its own transaction.
  it.each(names)('%s is undone as a whole if it fails partway', (name) => {
    const statements = readFileSync(path.join(migrations, name, 'migration.sql'), 'utf8')
      .replace(/--.*$/gm, '').split(';').map((statement) => statement.trim()).filter(Boolean);
    expect(statements.filter((statement) => /^(?:begin|start\s+transaction|commit|end|rollback)\b/i.test(statement))).toEqual([]);
    if (statements.some((statement) => /\bconcurrently\b/i.test(statement))) expect(statements).toHaveLength(1);
  });
});
