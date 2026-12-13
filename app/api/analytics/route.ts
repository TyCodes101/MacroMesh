import { guardRoute } from '@/lib/rate-limit/route';
import { NextResponse } from 'next/server';

import { getCurrentUserWithProfile, hasDatabaseConnectionString } from '@/lib/current-user';
import { addDaysUtc, startOfDayUtc } from '@/lib/date';
import { buildNutritionAnalytics, summarizeWeightTrend } from '@/lib/growth-metrics';
import { logWriteFailure } from '@/lib/persistence';
import { prisma } from '@/lib/prisma';
import { getRequestToday } from '@/lib/request-day';

export async function GET(request: Request) {
  const limited = await guardRoute(request, 'lookup');
  if (limited) return limited;

  try {
    const user = await getCurrentUserWithProfile();

    if (!user || !user.profile || !hasDatabaseConnectionString()) {
      return NextResponse.json({
        analytics: buildNutritionAnalytics({ meals: [], calorieGoal: 2200, proteinGoal: 160 }),
        weightTrend: summarizeWeightTrend([]),
      });
    }

    const today = startOfDayUtc(await getRequestToday());
    const [meals, weightEntries] = await Promise.all([
      prisma.meal.findMany({
        where: {
          userId: user.id,
          date: {
            gte: addDaysUtc(today, -29),
            lte: today,
          },
        },
        select: {
          date: true,
          mealType: true,
          totalCalories: true,
          totalProtein: true,
          totalCarbs: true,
          totalFat: true,
          items: {
            select: {
              foodName: true,
              nutritionSourceType: true,
              nutritionSourceName: true,
            },
          },
        },
      }),
      prisma.weightEntry.findMany({
        where: { userId: user.id },
        orderBy: { date: 'desc' },
        take: 30,
        select: { id: true, date: true, weightLbs: true },
      }),
    ]);

    return NextResponse.json({
      analytics: buildNutritionAnalytics({
        currentDate: today,
        meals,
        calorieGoal: user.profile.dailyCalorieGoal,
        proteinGoal: user.profile.proteinGoal,
      }),
      weightTrend: summarizeWeightTrend(weightEntries),
      ...(new URL(request.url).searchParams.get('includeWeights') === '1' ? { weightEntries } : {}),
    });
  } catch (error) {
    logWriteFailure('analytics.route.get', error);
    return NextResponse.json({
      analytics: buildNutritionAnalytics({ meals: [], calorieGoal: 2200, proteinGoal: 160 }),
      weightTrend: summarizeWeightTrend([]),
    });
  }
}
