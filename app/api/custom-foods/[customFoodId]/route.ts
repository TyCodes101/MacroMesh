import { NextResponse } from 'next/server';
import { guardRoute } from '@/lib/rate-limit/route';

import { deleteCustomFood } from '@/lib/custom-foods';
import { isDatabaseWriteError, logWriteFailure, SavedFoodNotFoundError, sessionEndedResponse } from '@/lib/persistence';

export async function DELETE(request: Request, context: { params: Promise<{ customFoodId: string }> }) {
  const limited = await guardRoute(request, 'write');
  if (limited) return limited;
  const { customFoodId } = await context.params;

  try {
    await deleteCustomFood(customFoodId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof SavedFoodNotFoundError) {
      return NextResponse.json({ error: error.message }, { status: 404 });
    }
    const ended = sessionEndedResponse(error);
    if (ended) return ended;
    logWriteFailure('custom-food.route.delete', error, { customFoodId });

    if (isDatabaseWriteError(error)) {
      return NextResponse.json({ error: "We couldn't delete that custom food right now. Please try again." }, { status: 500 });
    }

    return NextResponse.json({ error: "We couldn't delete that custom food right now. Please try again." }, { status: 500 });
  }
}
