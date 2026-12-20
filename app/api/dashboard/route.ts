import { finalizeStoredFoods } from '@/lib/nutrition/trust/finalize';
import { guardRoute } from '@/lib/rate-limit/route';
import { NextResponse } from 'next/server';

import { getDashboardData } from '@/lib/dashboard';
import { getRequestToday } from '@/lib/request-day';
import { isValidLogDateInput } from '@/lib/date';
import { apiFailure } from '@/lib/observability/log';
import { startTiming } from '@/lib/observability/timing';

export async function GET(request: Request) {
  const limited = await guardRoute(request, 'lookup');
  if (limited) return limited;

  const timing = startTiming('/api/dashboard');
  try {
    const url = new URL(request.url);
    const requested = url.searchParams.get('date');
    if (requested !== null && requested !== '' && !isValidLogDateInput(requested)) {
      return NextResponse.json({ error: 'That day could not be loaded.', code: 'INVALID_DATE' }, { status: 400 });
    }
    const date = requested || await getRequestToday();
    const dashboard = await timing.data(() => getDashboardData(date));
    if (!dashboard) return NextResponse.json({ error: 'No user profile found.' }, { status: 404 });
    return NextResponse.json(finalizeStoredFoods(dashboard));
  } catch {
    return apiFailure('/api/dashboard');
  } finally {
    timing.finish();
  }
}
