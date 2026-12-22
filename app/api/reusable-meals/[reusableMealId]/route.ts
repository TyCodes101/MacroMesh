import { NextResponse } from 'next/server';
import { guardRoute } from '@/lib/rate-limit/route';
import { boundedJson, bodyErrorResponse } from '@/lib/rate-limit/body';
import { limits } from '@/lib/rate-limit/config';
import { z } from 'zod';

import { isDatabaseWriteError, logWriteFailure, SavedFoodNotFoundError } from '@/lib/persistence';
import { prisma } from '@/lib/prisma';
import { getCurrentUserWithProfile } from '@/lib/current-user';
import { removeFavoriteMealTemplate } from '@/lib/reusable-meals';

const patchSchema = z.object({
  is_favorite: z.boolean(),
});

export async function PATCH(request: Request, context: { params: Promise<{ reusableMealId: string }> }) {
  const limited = await guardRoute(request, 'write');
  if (limited) return limited;
  const { reusableMealId } = await context.params;

  try {
    const user = await getCurrentUserWithProfile();
    if (!user) {
      return NextResponse.json({ error: 'No user found. Complete onboarding first.' }, { status: 404 });
    }

    const patch = patchSchema.parse(await boundedJson(request, limits.writeBody));
    const updated = await prisma.reusableMeal.updateMany({
      where: {
        id: reusableMealId,
        userId: user.id,
      },
      data: {
        isFavorite: patch.is_favorite,
      },
    });

    if (updated.count === 0) {
      return NextResponse.json({ error: 'Favorite meal not found.' }, { status: 404 });
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    const bodyError = bodyErrorResponse(error);
    if (bodyError) return bodyError;
    logWriteFailure('favorite.route.patch', error, { reusableMealId });

    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: "We couldn't update that favorite right now. Please try again." }, { status: 400 });
    }

    return NextResponse.json({ error: "We couldn't update that favorite right now. Please try again." }, { status: 500 });
  }
}

export async function DELETE(request: Request, context: { params: Promise<{ reusableMealId: string }> }) {
  const limited = await guardRoute(request, 'write');
  if (limited) return limited;
  const { reusableMealId } = await context.params;

  try {
    await removeFavoriteMealTemplate(reusableMealId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof SavedFoodNotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    logWriteFailure('favorite.route.delete', error, { reusableMealId });

    if (isDatabaseWriteError(error)) {
      return NextResponse.json({ error: "We couldn't remove that favorite right now. Please try again." }, { status: 500 });
    }

    return NextResponse.json({ error: "We couldn't remove that favorite right now. Please try again." }, { status: 500 });
  }
}
