import { NextResponse } from 'next/server';
import { z } from 'zod';

import { getCurrentUserWithProfile, hasDatabaseConnectionString } from '@/lib/current-user';
import { startOfDayUtc } from '@/lib/date';
import { logWriteFailure } from '@/lib/persistence';
import { prisma } from '@/lib/prisma';
import { newestWeighInFirst } from '@/lib/weigh-ins';
import { boundedJson, bodyErrorResponse } from '@/lib/rate-limit/body';
import { limits } from '@/lib/rate-limit/config';
import { guardRoute } from '@/lib/rate-limit/route';

/** Most samples one sync call can carry. The app sends older history in pages. */
export const maxSyncSamples = 400;

const sampleSchema = z.object({
  /** HealthKit sample UUID. */
  externalId: z.string().min(8).max(64).regex(/^[A-Za-z0-9-]+$/),
  /** The person's local calendar day for the weigh-in. */
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  weightLbs: z.number().min(50).max(1000),
  // Scales sometimes report 0% body fat. Drop that reading, or one glitch would fail every later sync.
  bodyFatPercent: z.number().nullable().optional().transform((value) => (value != null && value >= 2 && value <= 75 ? value : null)),
  measuredAt: z.string().datetime({ offset: true }).optional(),
});

const requestSchema = z.object({
  samples: z.array(sampleSchema).max(maxSyncSamples),
  /** Samples deleted in Apple Health since the last sync. */
  deletedExternalIds: z.array(z.string().min(8).max(64)).max(maxSyncSamples).optional(),
});

/**
 * Bulk import of weigh-ins from Apple Health (and the smart scales that write to it). Idempotent: a sample already
 * synced is updated in place, never duplicated. It keeps its first day: reconnecting Apple Health in another country
 * sends old weigh-ins again with that country's calendar day. Manual entries are never touched.
 */
export async function POST(request: Request) {
  const limited = await guardRoute(request, 'write');
  if (limited) return limited;
  try {
    const user = await getCurrentUserWithProfile();
    if (!user?.profile) {
      return NextResponse.json({ error: 'Set up your goals first.' }, { status: 404 });
    }
    if (!hasDatabaseConnectionString()) {
      return NextResponse.json({ error: 'Weight sync needs a live backend.' }, { status: 503 });
    }

    const payload = requestSchema.parse(await boundedJson(request, limits.writeBody));
    // Last write wins if the same sample shows up twice in one batch.
    // A fixed order, because two phones syncing the same weights in different orders lock each other's rows and one fails.
    const samples = [...new Map(payload.samples.map((sample) => [sample.externalId, sample])).values()]
      .sort((left, right) => (left.externalId < right.externalId ? -1 : 1));
    const today = Date.now();
    const valid = samples.filter((sample) => Date.parse(`${sample.day}T00:00:00.000Z`) <= today + 2 * 86_400_000);

    const result = await prisma.$transaction(async (tx) => {
      const existing = valid.length
        ? await tx.weightEntry.findMany({
            where: { userId: user.id, externalId: { in: valid.map((sample) => sample.externalId) } },
            select: { id: true, externalId: true, weightLbs: true, bodyFatPercent: true },
          })
        : [];
      const byExternalId = new Map(existing.map((entry) => [entry.externalId, entry]));

      const toCreate = valid.filter((sample) => !byExternalId.has(sample.externalId));
      if (toCreate.length) {
        await tx.weightEntry.createMany({
          data: toCreate.map((sample) => ({
            userId: user.id,
            date: startOfDayUtc(sample.day),
            weightLbs: sample.weightLbs,
            bodyFatPercent: sample.bodyFatPercent ?? null,
            source: 'apple_health',
            externalId: sample.externalId,
            measuredAt: sample.measuredAt ? new Date(sample.measuredAt) : null,
          })),
          skipDuplicates: true,
        });
      }

      let updated = 0;
      for (const sample of valid) {
        const current = byExternalId.get(sample.externalId);
        if (!current) continue;
        const bodyFat = sample.bodyFatPercent ?? null;
        if (current.weightLbs === sample.weightLbs && current.bodyFatPercent === bodyFat) continue;
        await tx.weightEntry.update({ where: { id: current.id }, data: { weightLbs: sample.weightLbs, bodyFatPercent: bodyFat } });
        updated += 1;
      }

      const deleted = payload.deletedExternalIds?.length
        ? (await tx.weightEntry.deleteMany({
            where: { userId: user.id, source: 'apple_health', externalId: { in: payload.deletedExternalIds } },
          })).count
        : 0;

      const newestDay = await tx.weightEntry.findFirst({ where: { userId: user.id }, orderBy: { date: 'desc' }, select: { date: true } });
      const [latest] = newestDay
        ? newestWeighInFirst(await tx.weightEntry.findMany({
            where: { userId: user.id, date: newestDay.date },
            select: { date: true, measuredAt: true, createdAt: true, weightLbs: true },
          }))
        : [];
      if (latest && latest.weightLbs !== user.profile?.weightLbs) {
        await tx.userProfile.update({ where: { userId: user.id }, data: { weightLbs: latest.weightLbs } });
      }

      return { inserted: toCreate.length, updated, deleted, latestWeightLbs: latest?.weightLbs ?? null };
    });

    return NextResponse.json({ ...result, skipped: payload.samples.length - result.inserted - result.updated });
  } catch (error) {
    const bodyError = bodyErrorResponse(error);
    if (bodyError) return bodyError;
    logWriteFailure('weight.route.sync', error);
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: 'Some Apple Health weights could not be read.' }, { status: 400 });
    }
    return NextResponse.json({ error: "We couldn't sync your weights right now. They'll sync next time." }, { status: 500 });
  }
}
