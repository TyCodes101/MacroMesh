import { PrismaClient } from '@prisma/client';
import { cleanupEmptyGuests } from '../lib/guest-cleanup.ts';

async function main() {
  const apply = process.argv.includes('--apply');
  if (process.argv.slice(2).some(arg => arg !== '--apply')) throw new Error('Expected no arguments for a dry run, or --apply.');
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL explicitly.');
  // Applying is reserved for a disposable local database until a production retention rollout is approved.
  if (apply && !['localhost', '127.0.0.1', '[::1]'].includes(new URL(process.env.DATABASE_URL).hostname)) {
    throw new Error('Apply requires a local PostgreSQL database.');
  }
  const db = new PrismaClient();
  try {
    console.log(await cleanupEmptyGuests(db.user, new Date(), apply));
  } finally {
    await db.$disconnect();
  }
}

main().catch(error => {
  console.error(error instanceof Error && error.message.startsWith('Apply requires')
    ? error.message : 'Guest cleanup failed. Verify the database URL and arguments.');
  process.exitCode = 1;
});
