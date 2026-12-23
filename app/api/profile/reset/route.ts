import { NextResponse } from 'next/server';
import { guardRoute } from '@/lib/rate-limit/route';

import { resetDemoData } from '@/lib/account-data';
import { logWriteFailure, sessionEndedResponse } from '@/lib/persistence';

export async function POST(request: Request) {
  const limited = await guardRoute(request, 'write');
  if (limited) return limited;
  try {
    const result = await resetDemoData();
    return NextResponse.json({ ok: true, result });
  } catch (error) {
    const ended = sessionEndedResponse(error);
    if (ended) return ended;
    logWriteFailure('profile.reset.route', error);
    return NextResponse.json({ error: 'We couldn’t reset your meal history right now. Please try again.' }, { status: 500 });
  }
}
