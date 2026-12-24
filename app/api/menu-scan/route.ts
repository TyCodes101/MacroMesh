import { NextResponse } from 'next/server';
import { z } from 'zod';

import { getCurrentUserWithProfile } from '@/lib/current-user';
import { getDayBudget } from '@/lib/dashboard';
import { MenuParseError, parseMenuModelOutput } from '@/lib/menu-scan/parse';
import { resolveMenuNutrition } from '@/lib/menu-scan/nutrition';
import { rankMenuDishes, remainingBudget } from '@/lib/menu-scan/rank';
import { MENU_SCAN_LIMITS, menuScanRequestSchema, type MacroBudget, type MenuScanResponse } from '@/lib/menu-scan/types';
import { MENU_SCAN_ROUTE, MenuVisionUnavailable, readMenuPhoto } from '@/lib/menu-scan/vision';
import { getServerOpenAIApiKey } from '@/lib/ai/runtimeConfig';
import { apiFailure, log } from '@/lib/observability/log';
import { bodyErrorResponse, boundedJson } from '@/lib/rate-limit/body';
import { limits } from '@/lib/rate-limit/config';
import { aiLogIdentity, guardRoute } from '@/lib/rate-limit/route';
import { finalizeFoodItem } from '@/lib/nutrition/trust/finalize';
import { applyHotfixToItem } from '@/lib/nutrition/trust/hotfixes';
import { loadFoodHotfixes } from '@/lib/nutrition/trust/hotfixStore';

export const maxDuration = 60;

const base64Pattern = /^[A-Za-z0-9+/]+={0,2}$/;

async function todaysBudget(): Promise<{ remaining: MacroBudget | null; userId: string | null }> {
  try {
    const dashboard = await getDayBudget(await getCurrentUserWithProfile());
    if (!dashboard) return { remaining: null, userId: null };
    return { remaining: remainingBudget(dashboard.macroGoals, dashboard.totals), userId: dashboard.user.id };
  } catch {
    // Ranking still works without a budget (it falls back to protein per calorie), so don't fail the scan.
    return { remaining: null, userId: null };
  }
}

export async function POST(request: Request) {
  // Photos go to OpenAI only after the user has said yes to AI logging (#70). Require an explicit
  // "granted" here rather than "not denied", since an image can hold more than the user meant to share.
  if (request.headers.get('x-macromesh-ai-consent') !== 'granted') {
    return NextResponse.json({
      code: 'AI_CONSENT_REQUIRED',
      error: 'Turn on AI meal logging in Profile to scan menus. You can still log with search or Quick Add.',
    }, { status: 403 });
  }
  if (!getServerOpenAIApiKey()) {
    return NextResponse.json({ code: 'MENU_SCAN_UNAVAILABLE', error: "Menu scan isn't available right now. Try food search instead." }, { status: 503 });
  }

  try {
    const body = await boundedJson(request, MENU_SCAN_LIMITS.maxBodyBytes);
    const { imageBase64, mimeType, restaurantHint } = menuScanRequestSchema.parse(body);
    if (!base64Pattern.test(imageBase64)) {
      return NextResponse.json({ error: 'That photo could not be read. Try taking it again.' }, { status: 400 });
    }

    const menuLimited = await guardRoute(request, 'menu');
    if (menuLimited) return menuLimited;
    const aiLimited = await guardRoute(request, 'ai', limits.menuScanBudgetCost);
    if (aiLimited) return aiLimited;

    const { remaining, userId } = await todaysBudget();
    const userHash = aiLogIdentity(userId);
    const raw = await readMenuPhoto({ imageBase64, mimeType, userHash, restaurantHint });
    const menu = parseMenuModelOutput(raw);
    const { restaurant, chain, dishes } = resolveMenuNutrition(menu, restaurantHint);
    if (!dishes.length) {
      return NextResponse.json({ code: 'NO_DISHES', error: "I found dish names but couldn't estimate them. Try a closer photo, or search for the dish." }, { status: 422 });
    }
    const ranked = rankMenuDishes(dishes, remaining);
    log.info('menu_scan.result', {
      route: MENU_SCAN_ROUTE,
      userHash,
      dishCount: ranked.length,
      officialCount: ranked.filter((dish) => dish.source === 'official').length,
      chainMatched: Boolean(chain),
      budgetKnown: Boolean(remaining),
    });

    const hotfixes = await loadFoodHotfixes();
    const response: MenuScanResponse = {
      restaurant,
      matchedChain: chain,
      remaining,
      dishes: ranked.map(dish => {
        // A menu prints "Large Fries", not "McDonald's Large Fries". Say whose menu it is, or the check calls it another food.
        const named = chain && dish.source === 'official' ? `${chain} ${dish.name}` : dish.name;
        const reviewItem = applyHotfixToItem(finalizeFoodItem(dish.reviewItem, named), hotfixes);
        return reviewItem.confidence_label === 'Needs Review'
          ? { ...dish, source: 'estimate', sourceLabel: 'Needs Review', confidenceLabel: 'Estimated', reviewItem }
          : { ...dish, reviewItem };
      }),
      notice: (menu.more ? 'This menu is long, so not every dish may be listed. Take a closer photo of one section to see the rest. ' : '') + (chain
        ? `Dishes marked Verified use ${chain}'s published nutrition. Everything else is an AI estimate from the menu, so check portions in review.`
        : 'These are AI estimates from the menu text. Restaurant portions vary, so check each one in review before saving.'),
    };
    return NextResponse.json(response, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const invalid = bodyErrorResponse(error);
    if (invalid) return invalid;
    if (error instanceof z.ZodError) return NextResponse.json({ error: 'That photo could not be read. Try taking it again.' }, { status: 400 });
    if (error instanceof MenuParseError) return NextResponse.json({ code: error.code, error: error.message }, { status: 422 });
    if (error instanceof MenuVisionUnavailable) {
      return NextResponse.json({ code: 'MENU_SCAN_UNAVAILABLE', error: "Menu scan isn't available right now. Try food search instead." }, { status: 503 });
    }
    return apiFailure(MENU_SCAN_ROUTE);
  }
}
