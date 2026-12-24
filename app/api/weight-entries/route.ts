import { NextResponse } from 'next/server';
import { guardRoute } from '@/lib/rate-limit/route';
import { boundedJson, bodyErrorResponse } from '@/lib/rate-limit/body';
import { limits } from '@/lib/rate-limit/config';
import { z } from 'zod';

import { getCurrentUserWithProfile, hasDatabaseConnectionString } from '@/lib/current-user';
import { isValidLogDateInput, startOfDayUtc } from '@/lib/date';
import { summarizeWeightTrend } from '@/lib/growth-metrics';
import { isDatabaseWriteError, logWriteFailure } from '@/lib/persistence';
import { prisma } from '@/lib/prisma';
import { getRequestToday } from '@/lib/request-day';
import { newestWeighInFirst } from '@/lib/weigh-ins';

const requestSchema = z.object({
  weightLbs: z.number().positive().max(1000),
  date: z.string().refine(isValidLogDateInput).optional(),
});

function mapEntry(entry: { id: string; date: Date; weightLbs: number; source?: string | null; bodyFatPercent?: number | null }) {
  return {
    id: entry.id,
    date: entry.date.toISOString(),
    weightLbs: entry.weightLbs,
    source: entry.source ?? 'manual',
    bodyFatPercent: entry.bodyFatPercent ?? null,
  };
}

export async function GET() {
  try {
    const user = await getCurrentUserWithProfile();

    if (!user || !hasDatabaseConnectionString()) {
      return NextResponse.json({ entries: [], trend: summarizeWeightTrend([]) });
    }

    const entries = newestWeighInFirst(await prisma.weightEntry.findMany({
      where: { userId: user.id },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      take: 30,
    }));

    return NextResponse.json({
      entries: entries.map(mapEntry),
      trend: summarizeWeightTrend(entries),
    });
  } catch (error) {
    logWriteFailure('weight.route.get', error);
    return NextResponse.json({ error: "We couldn't load your weigh-ins right now. Please try again." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const limited = await guardRoute(request, 'write');
  if (limited) return limited;
  try {
    const user = await getCurrentUserWithProfile();
    if (!user) {
      return NextResponse.json({ error: 'No user found. Complete onboarding first.' }, { status: 404 });
    }

    if (!hasDatabaseConnectionString()) {
      return NextResponse.json({ error: 'Weight tracking needs a live backend before it can sync.' }, { status: 503 });
    }

    const payload = requestSchema.parse(await boundedJson(request, limits.writeBody));
    const entry = await prisma.weightEntry.create({
      data: {
        userId: user.id,
        date: startOfDayUtc(payload.date ?? await getRequestToday()),
        weightLbs: payload.weightLbs,
      },
    });

    // A weigh-in added for an earlier day is history. Only the newest one is the current weight.
    const newer = await prisma.weightEntry.findFirst({
      where: { userId: user.id, date: { gt: entry.date } },
      select: { id: true },
    });
    if (!newer) {
      await prisma.userProfile.updateMany({
        where: { userId: user.id },
        data: { weightLbs: payload.weightLbs },
      });
    }

    return NextResponse.json({ entry: mapEntry(entry) });
  } catch (error) {
    const bodyError = bodyErrorResponse(error);
    if (bodyError) return bodyError;
    logWriteFailure('weight.route.post', error);

    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: 'Enter a valid weight before saving.' }, { status: 400 });
    }

    if (isDatabaseWriteError(error)) {
      return NextResponse.json({ error: "We couldn't save that weight entry right now. Please try again." }, { status: 500 });
    }

    return NextResponse.json({ error: "We couldn't save that weight entry right now. Please try again." }, { status: 500 });
  }
}
