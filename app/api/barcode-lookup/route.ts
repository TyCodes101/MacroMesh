import { NextResponse } from 'next/server';

import { normalizeBarcode } from '@/lib/barcode-lookup';
import { getCustomFoodsByBarcode } from '@/lib/custom-foods';
import { lookupBarcodeFoodIntelligence } from '@/lib/food-intelligence/engine';
import { apiFailure } from '@/lib/observability/log';
import { finalizeSearchResults } from '@/lib/nutrition/trust/finalize';
import { applyHotfixesToSearch } from '@/lib/nutrition/trust/hotfixes';
import { loadFoodHotfixes } from '@/lib/nutrition/trust/hotfixStore';
import { guardRoute } from '@/lib/rate-limit/route';

export async function GET(request: Request) {
  const limited = await guardRoute(request, 'lookup');
  if (limited) return limited;
  const rawBarcode = new URL(request.url).searchParams.get('barcode') ?? '';
  const barcode = normalizeBarcode(rawBarcode);

  if (!barcode) {
    return NextResponse.json({ found: false, result: null, error: 'Enter 8 to 14 barcode digits.' }, { status: 400 });
  }

  try {
    const lookup = await lookupBarcodeFoodIntelligence(barcode, {
      customFoods: await getCustomFoodsByBarcode(barcode),
    });
    // A scanned product is the exact item, so a blocked record is flagged for review rather than hidden.
    const result = lookup.result
      ? applyHotfixesToSearch(finalizeSearchResults([lookup.result]), await loadFoodHotfixes(), barcode, { dropBlocked: false })[0]
      : null;
    return NextResponse.json(lookup.result ? { ...lookup, result } : lookup);
  } catch {
    return apiFailure('/api/barcode-lookup');
  }
}
