import { getCurrentUserWithProfile } from '@/lib/current-user';
import { logConnectionReady, logWriteFailure, logWriteStart, logWriteSuccess, NoCurrentUserError } from '@/lib/persistence';
import { prisma } from '@/lib/prisma';

function requireUser<T>(value: T | null): T {
  if (!value) {
    throw new NoCurrentUserError();
  }

  return value;
}

export async function resetDemoData() {
  const user = requireUser(await getCurrentUserWithProfile());

  logWriteStart('account.reset', { userId: user.id });

  try {
    await prisma.$connect();
    logConnectionReady('account.reset', { userId: user.id });

    const result = await prisma.$transaction(async (tx) => {
      const reusableMeals = await tx.reusableMeal.deleteMany({ where: { userId: user.id } });
      const meals = await tx.meal.deleteMany({ where: { userId: user.id } });
      const dailyLogs = await tx.dailyLog.deleteMany({ where: { userId: user.id } });
      const weightEntries = await tx.weightEntry.deleteMany({ where: { userId: user.id } });
      await tx.adaptiveCheckIn.deleteMany({ where: { userId: user.id } });

      return {
        reusableMeals: reusableMeals.count,
        meals: meals.count,
        dailyLogs: dailyLogs.count,
        weightEntries: weightEntries.count,
      };
    });

    logWriteSuccess('account.reset', {
      userId: user.id,
      ...result,
    });

    return result;
  } catch (error) {
    logWriteFailure('account.reset', error, { userId: user.id });
    throw error;
  }
}
