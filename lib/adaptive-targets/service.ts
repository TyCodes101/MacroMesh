import type { ActivityLevel, GoalType, Prisma, PrismaClient } from '@prisma/client';

import { addDaysUtc, isoDay, startOfDayUtc } from '@/lib/date';
import { minimumCalorieGoalFor } from '@/lib/goal-safety';
import { prisma as defaultPrisma } from '@/lib/prisma';

import {
  adaptiveConfig,
  computeAdaptiveTargets,
  isCheckInDue,
  nextCheckInDay,
  type AdaptiveResult,
  type PreviousCheckIn,
} from './engine';

type Db = PrismaClient | Prisma.TransactionClient;

export type AdaptiveProfileRecord = {
  age: number | null;
  heightCm: number | null;
  weightLbs: number | null;
  goal: GoalType;
  activityLevel: ActivityLevel;
  dailyCalorieGoal: number;
  proteinGoal: number;
  goalWeightLbs: number | null;
  weeklyRateLbs: number | null;
  adaptiveTargetsEnabled: boolean;
};

export type AdaptiveUser = { id: string; profile: AdaptiveProfileRecord | null };

type CheckInRecord = {
  day: Date;
  mode: string;
  confidence: string;
  trendWeightLbs: number | null;
  weeklyTrendChangeLbs: number | null;
  estimatedMaintenance: number;
  maintainCalories: number;
  loseCalories: number;
  gainCalories: number;
  previousCalorieGoal: number;
  newCalorieGoal: number;
  applied: boolean;
  summary: string;
};

/** How far back the engine reads. The trend needs some history before the 21-day window to settle. */
const WEIGHT_LOOKBACK_DAYS = 60;

export function mapCheckIn(record: CheckInRecord) {
  return {
    day: isoDay(record.day),
    mode: record.mode,
    confidence: record.confidence,
    trendWeightLbs: record.trendWeightLbs,
    weeklyTrendChangeLbs: record.weeklyTrendChangeLbs,
    estimatedMaintenance: record.estimatedMaintenance,
    maintainCalories: record.maintainCalories,
    loseCalories: record.loseCalories,
    gainCalories: record.gainCalories,
    previousCalorieGoal: record.previousCalorieGoal,
    newCalorieGoal: record.newCalorieGoal,
    applied: record.applied,
    summary: record.summary,
  };
}

function settingsFrom(profile: AdaptiveProfileRecord) {
  return {
    enabled: profile.adaptiveTargetsEnabled,
    goal: profile.goal,
    goalWeightLbs: profile.goalWeightLbs,
    weeklyRateLbs: profile.weeklyRateLbs,
    dailyCalorieGoal: profile.dailyCalorieGoal,
    proteinGoal: profile.proteinGoal,
  };
}

function loadHistory(db: Db, userId: string) {
  return db.adaptiveCheckIn.findMany({ where: { userId }, orderBy: { day: 'desc' }, take: 8 });
}

async function loadInputs(db: Db, userId: string, today: string, alreadyRead?: CheckInRecord[]) {
  const todayDate = startOfDayUtc(today);
  const [weights, meals, history] = await Promise.all([
    db.weightEntry.findMany({
      where: { userId, date: { gte: addDaysUtc(todayDate, -WEIGHT_LOOKBACK_DAYS), lte: todayDate } },
      select: { date: true, weightLbs: true },
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    }),
    db.meal.findMany({
      where: { userId, date: { gte: addDaysUtc(todayDate, -adaptiveConfig.windowDays), lt: todayDate } },
      select: { date: true, totalCalories: true },
    }),
    alreadyRead ?? loadHistory(db, userId),
  ]);
  return {
    weights: weights.map((entry) => ({ day: isoDay(entry.date), weightLbs: entry.weightLbs })),
    intake: meals.map((meal) => ({ day: isoDay(meal.date), calories: meal.totalCalories })),
    history,
  };
}

function previousFrom(history: CheckInRecord[]): PreviousCheckIn | null {
  const latest = history[0];
  if (!latest) return null;
  return {
    day: isoDay(latest.day),
    estimatedMaintenance: latest.estimatedMaintenance,
    trendWeightLbs: latest.trendWeightLbs,
    // The engine only gives a formula check-in medium confidence when it carries a measured estimate forward.
    learned: latest.mode === 'adaptive' || latest.confidence === 'medium',
  };
}

function evaluate(
  profile: AdaptiveProfileRecord,
  today: string,
  inputs: Awaited<ReturnType<typeof loadInputs>>,
  averageActiveEnergyKcal?: number | null,
): AdaptiveResult {
  return computeAdaptiveTargets({
    today,
    profile: {
      age: profile.age,
      heightCm: profile.heightCm,
      sex: 'UNSPECIFIED',
      weightLbs: profile.weightLbs,
      goal: profile.goal,
      activityLevel: profile.activityLevel,
      goalWeightLbs: profile.goalWeightLbs,
      weeklyRateLbs: profile.weeklyRateLbs,
      currentCalorieGoal: Math.max(minimumCalorieGoalFor(profile.age), profile.dailyCalorieGoal),
      proteinGoal: profile.proteinGoal,
    },
    weights: inputs.weights,
    intake: inputs.intake,
    previous: previousFrom(inputs.history),
    averageActiveEnergyKcal,
  });
}

/** Read-only view: settings, today's three numbers, and when the next check-in is due. Never changes anything. */
export async function getAdaptiveState(user: AdaptiveUser, today: string, db: Db = defaultPrisma) {
  if (!user.profile) return null;
  const inputs = await loadInputs(db, user.id, today);
  const lastDay = inputs.history[0] ? isoDay(inputs.history[0].day) : null;
  return {
    settings: settingsFrom(user.profile),
    preview: evaluate(user.profile, today, inputs),
    lastCheckIn: inputs.history[0] ? mapCheckIn(inputs.history[0]) : null,
    checkInDue: isCheckInDue(lastDay, today),
    nextCheckInDay: nextCheckInDay(lastDay, today),
    history: inputs.history.map(mapCheckIn),
    recentIntake: recentIntake(inputs.intake, today),
  };
}

/** Totals for the last 7 finished days. The app can write these to Apple Health as dietary energy. */
function recentIntake(intake: Array<{ day: string; calories: number }>, today: string) {
  const start = isoDay(addDaysUtc(startOfDayUtc(today), -7));
  const totals = new Map<string, number>();
  for (const entry of intake) {
    if (entry.day < start || entry.day >= today) continue;
    totals.set(entry.day, (totals.get(entry.day) ?? 0) + entry.calories);
  }
  return [...totals.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([day, calories]) => ({ day, calories: Math.round(calories) }));
}

/**
 * Weekly check-in. When adaptive targets are on and a week has passed (or the person asked for it now), saves the
 * check-in and moves the daily calorie target. Running it twice the same day returns the saved check-in; it never
 * stacks two adjustments.
 */
export async function runAdaptiveCheckIn(
  user: AdaptiveUser,
  today: string,
  options: { averageActiveEnergyKcal?: number | null; force?: boolean } = {},
  db: PrismaClient = defaultPrisma as PrismaClient,
) {
  const profile = user.profile;
  if (!profile) return { status: 'no_profile' as const };
  if (!profile.adaptiveTargetsEnabled) return { status: 'disabled' as const };

  return db.$transaction(async (tx) => {
    const history = await loadHistory(tx, user.id);
    const latest = history[0];
    const lastDay = latest ? isoDay(latest.day) : null;
    if (latest && lastDay === today) {
      return { status: 'already_checked_in' as const, checkIn: mapCheckIn(latest), profile: settingsFrom(profile) };
    }
    if (!options.force && !isCheckInDue(lastDay, today)) {
      return { status: 'not_due' as const, nextCheckInDay: nextCheckInDay(lastDay, today), profile: settingsFrom(profile) };
    }

    const inputs = await loadInputs(tx, user.id, today, history);
    const result = evaluate(profile, today, inputs, options.averageActiveEnergyKcal);
    const applied = result.recommendedCalories !== profile.dailyCalorieGoal || result.macros.protein !== profile.proteinGoal;
    const record = await tx.adaptiveCheckIn.create({
      data: {
        userId: user.id,
        day: startOfDayUtc(today),
        mode: result.mode,
        confidence: result.confidence,
        trendWeightLbs: result.trendWeightLbs,
        weeklyTrendChangeLbs: result.weeklyTrendChangeLbs,
        estimatedMaintenance: result.estimatedMaintenance,
        maintainCalories: result.options.maintain.calories,
        loseCalories: result.options.lose.calories,
        gainCalories: result.options.gain.calories,
        previousCalorieGoal: profile.dailyCalorieGoal,
        newCalorieGoal: result.recommendedCalories,
        applied,
        summary: result.summary,
      },
    });

    const updatedProfile = applied
      ? await tx.userProfile.update({
          where: { userId: user.id },
          data: { dailyCalorieGoal: result.recommendedCalories, proteinGoal: result.macros.protein },
        })
      : profile;

    return {
      status: 'checked_in' as const,
      checkIn: mapCheckIn(record),
      result,
      profile: settingsFrom({ ...profile, ...updatedProfile }),
    };
  });
}
