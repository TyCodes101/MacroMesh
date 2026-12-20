import type { Prisma } from '@prisma/client';

export const guestInactivityDays = 90;

/** Only empty guest profiles with no recent session may be pruned automatically. */
export function emptyGuestCleanupFilter(now: Date): Prisma.UserWhereInput {
  const cutoff = new Date(now.getTime() - guestInactivityDays * 86_400_000);
  return {
    demo: true,
    AND: [
      { OR: [{ email: null }, { email: { endsWith: '@guest.caloriecompass.local' } }] },
      { OR: [{ profile: null }, { profile: { updatedAt: { lt: cutoff } } }] },
    ],
    updatedAt: { lt: cutoff },
    authProviders: { none: {} },
    nativeSessions: { none: { expiresAt: { gte: cutoff } } },
    meals: { none: {} },
    drafts: { none: {} },
    dailyLogs: { none: {} },
    reusableMeals: { none: {} },
    weightEntries: { none: {} },
    adaptiveCheckIns: { none: {} },
  };
}

export async function cleanupEmptyGuests(users: {
  count: (args: { where: Prisma.UserWhereInput }) => Promise<number>;
  deleteMany: (args: { where: Prisma.UserWhereInput }) => Promise<{ count: number }>;
}, now: Date, apply: boolean) {
  const where = emptyGuestCleanupFilter(now);
  return apply ? { deleted: (await users.deleteMany({ where })).count } : { candidates: await users.count({ where }) };
}
