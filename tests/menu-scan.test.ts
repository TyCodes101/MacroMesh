import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { MenuParseError, parseMenuModelOutput } from '@/lib/menu-scan/parse';
import { cookingOilNote, findOfficialDish, matchOfficialChain, resolveMenuNutrition } from '@/lib/menu-scan/nutrition';
import { rankMenuDishes, remainingBudget } from '@/lib/menu-scan/rank';
import { estimateVisionCostUsd, MENU_SYSTEM_PROMPT } from '@/lib/menu-scan/vision';
import { MENU_SCAN_LIMITS, type MenuDish } from '@/lib/menu-scan/types';
import { memoryStore } from '@/lib/rate-limit/core';
import { limitRequest } from '@/lib/rate-limit/policy';
import { limits } from '@/lib/rate-limit/config';

const readMenuPhoto = vi.fn();
const getDayBudget = vi.fn();

vi.mock('@/lib/menu-scan/vision', async (original) => ({
  ...(await original<typeof import('@/lib/menu-scan/vision')>()),
  readMenuPhoto: (...args: unknown[]) => readMenuPhoto(...args),
}));
vi.mock('@/lib/current-user', () => ({ getCurrentUserWithProfile: async () => ({ id: 'guest' }) }));
vi.mock('@/lib/dashboard', () => ({ getDayBudget: () => getDayBudget() }));

function dish(name: string, kcal: number, proteinG: number, carbsG: number, fatG: number, confidence = 'medium') {
  return { name, description: null, section: 'Mains', estimate: { kcal, proteinG, carbsG, fatG, portion: null }, confidence };
}

function menuJson(dishes: unknown[], restaurant: string | null = null, isMenu = true) {
  return JSON.stringify({ isMenu, restaurant, dishes });
}

function fakeDish(overrides: Partial<MenuDish>): MenuDish {
  const calories = overrides.calories ?? 500;
  return {
    id: overrides.name ?? 'dish',
    name: 'Dish',
    description: null,
    section: null,
    calories,
    protein: 20,
    carbs: 50,
    fat: 20,
    caloriesLow: calories,
    caloriesHigh: calories,
    source: 'estimate',
    sourceLabel: 'AI estimate',
    confidence: 'medium',
    confidenceLabel: 'Estimated',
    portion: null,
    reviewItem: {} as MenuDish['reviewItem'],
    ...overrides,
  };
}

describe('menu parsing', () => {
  it('keeps real dishes and drops headings, duplicates, junk and implausible numbers', () => {
    const parsed = parseMenuModelOutput(menuJson([
      dish('Grilled Salmon', 620, 42, 30, 34),
      dish('grilled salmon', 620, 42, 30, 34),
      dish('Desserts', 400, 4, 60, 18),
      dish('Mystery Platter', 9000, 300, 600, 500),
      dish('Bad Macros Bowl', 200, 90, 90, 40),
      { name: 42 },
      dish('Caesar\u0000 Salad   with   chicken', 540, 35, 18, 36),
    ]));
    expect(parsed.dishes.map((item) => item.name)).toEqual([
      'Grilled Salmon',
      'Mystery Platter',
      'Bad Macros Bowl',
      'Caesar Salad with chicken',
    ]);
    // Implausible estimates are discarded rather than repaired.
    expect(parsed.dishes[1].estimate).toBeNull();
    expect(parsed.dishes[2].estimate).toBeNull();
  });

  it('caps the number of dishes and the length of names', () => {
    const many = Array.from({ length: 60 }, (_, index) => dish(`Dish ${index} ${'x'.repeat(200)}`, 500, 25, 50, 20));
    const parsed = parseMenuModelOutput(menuJson(many));
    expect(parsed.dishes).toHaveLength(MENU_SCAN_LIMITS.maxDishes);
    expect(parsed.dishes.every((item) => item.name.length <= MENU_SCAN_LIMITS.maxDishNameChars)).toBe(true);
  });

  it('defaults an unknown confidence to low', () => {
    const parsed = parseMenuModelOutput(menuJson([{ ...dish('Pad Thai', 800, 30, 100, 28), confidence: 'certain' }]));
    expect(parsed.dishes[0].confidence).toBe('low');
  });

  it('explains non-menus, empty menus and broken output', () => {
    expect(() => parseMenuModelOutput(menuJson([], null, false))).toThrow(MenuParseError);
    expect(() => parseMenuModelOutput(menuJson([]))).toThrowError(/couldn't make out any dishes/);
    expect(() => parseMenuModelOutput('not json')).toThrowError(/Could not read/);
    expect(() => parseMenuModelOutput(JSON.stringify({ dishes: [] }))).toThrowError(/Could not read/);
  });
});

describe('menu nutrition', () => {
  it('matches chains we hold official data for', () => {
    expect(matchOfficialChain("McDonald's")).toBe("McDonald's");
    expect(matchOfficialChain('MCDONALDS')).toBe("McDonald's");
    expect(matchOfficialChain('Chick-fil-A Downtown')).toBe('Chick-fil-A');
    expect(matchOfficialChain("Luigi's Trattoria")).toBeNull();
    expect(matchOfficialChain(null)).toBeNull();
  });

  it('only uses official data when the dish is clearly the same item', () => {
    expect(findOfficialDish('Big Mac', "McDonald's")?.canonicalName).toBe("McDonald's Big Mac");
    // "chicken sandwich" is an alias, but the deluxe spicy version is a different item.
    expect(findOfficialDish('Spicy Deluxe Crispy Chicken Sandwich', 'Chick-fil-A')).toBeNull();
    // Size matters: the large has its own row, never the medium's numbers.
    expect(findOfficialDish('Large Fries', "McDonald's")).toMatchObject({ id: 'mcdonalds_fries_large', calories: 480 });
  });

  it('labels official dishes Verified and everything else as a rounded estimate with a range', () => {
    const menu = parseMenuModelOutput(menuJson([
      dish('Big Mac', 560, 24, 44, 31, 'medium'),
      dish('Smokehouse Truffle Stack', 623, 31, 41, 37, 'low'),
      { name: 'Unreadable special', confidence: 'low' },
    ], "McDonald's"));
    const { chain, dishes } = resolveMenuNutrition(menu);
    expect(chain).toBe("McDonald's");
    expect(dishes).toHaveLength(2);

    const [bigMac, qp] = dishes;
    expect(bigMac).toMatchObject({ source: 'official', confidenceLabel: 'Verified', calories: 580, caloriesLow: 580, caloriesHigh: 580 });
    expect(bigMac.reviewItem).toMatchObject({ source_type: 'OFFICIAL_RESTAURANT', is_trusted: true, calories: 580 });

    expect(qp).toMatchObject({ source: 'estimate', confidenceLabel: 'Estimated', confidence: 'low', calories: 620 });
    expect(qp.calories % 10).toBe(0);
    expect(qp.caloriesLow).toBeLessThan(qp.calories);
    expect(qp.caloriesHigh).toBeGreaterThan(qp.calories);
    expect(qp.reviewItem).toMatchObject({
      source_type: 'AI_ESTIMATE',
      confidence_label: 'Estimated',
      is_trusted: false,
      used_ai_fallback: true,
      review_status: 'required',
      quantity: 1,
      unit: 'serving',
    });
  });

  it('adds the cooking oil restaurants use to sautéed, grilled and roasted estimates, once', () => {
    const menu = parseMenuModelOutput(menuJson([
      dish('Grilled Salmon', 480, 40, 10, 28),
      { ...dish('Shrimp Scampi', 700, 30, 60, 35), estimate: { kcal: 700, proteinG: 30, carbsG: 60, fatG: 35, portion: 'linguine, garlic butter sauce' } },
      dish('Pan-Seared Chicken', 520, 45, 8, 30, 'high'),
      dish('Caesar Salad', 450, 10, 20, 35),
    ], "Joe's Bistro"));
    const { dishes } = resolveMenuNutrition(menu);
    const [salmon, scampi, chicken, salad] = dishes;
    expect(salmon).toMatchObject({ calories: 600, fat: 42, portion: 'about 1 tbsp cooking oil' });
    expect(salmon!.reviewItem.notes).toContain(cookingOilNote);
    expect(salmon!.reviewItem.confidence_label).toBe('Estimated');
    // Already says butter; a printed calorie count (high) already includes it; a salad isn't cooked in fat.
    expect(scampi).toMatchObject({ calories: 700, fat: 35 });
    expect(chicken).toMatchObject({ calories: 520 });
    expect(salad).toMatchObject({ calories: 450 });
  });

  it('does not add oil again when the menu already lists the fat', () => {
    const menu = parseMenuModelOutput(menuJson([
      { ...dish('Shrimp Scampi', 700, 30, 60, 35), description: 'shrimp sautéed in garlic butter', estimate: { kcal: 700, proteinG: 30, carbsG: 60, fatG: 35, portion: '1 plate with linguine' } },
    ], "Joe's Bistro"));
    expect(resolveMenuNutrition(menu).dishes[0]).toMatchObject({ calories: 700, fat: 35 });
  });

  it('uses the user hint when the menu does not show a name', () => {
    const menu = parseMenuModelOutput(menuJson([dish('Big Mac', 560, 24, 44, 31)]));
    expect(resolveMenuNutrition(menu, 'mcdonalds').chain).toBe("McDonald's");
  });
});

describe('menu ranking', () => {
  const remaining = { calories: 700, protein: 60, carbs: 80, fat: 25 };

  it('computes what is left and never goes negative', () => {
    expect(remainingBudget({ calories: 2000, protein: 150, carbs: 200, fat: 60 }, { calories: 2300, protein: 100, carbs: 220, fat: 30 }))
      .toEqual({ calories: 0, protein: 50, carbs: 0, fat: 30 });
    expect(remainingBudget(null, null)).toBeNull();
    expect(remainingBudget({ calories: 0, protein: 0, carbs: 0, fat: 0 }, null)).toBeNull();
  });

  it('puts lean, high-protein dishes that fit above ones that blow the budget', () => {
    const ranked = rankMenuDishes([
      fakeDish({ name: 'Fettuccine Alfredo', calories: 1200, caloriesLow: 960, caloriesHigh: 1440, protein: 30, carbs: 110, fat: 70 }),
      fakeDish({ name: 'Grilled Chicken Plate', calories: 520, caloriesLow: 420, caloriesHigh: 620, protein: 48, carbs: 40, fat: 16 }),
      fakeDish({ name: 'Garden Salad', calories: 250, caloriesLow: 200, caloriesHigh: 300, protein: 6, carbs: 20, fat: 16 }),
    ], remaining);
    expect(ranked.map((item) => item.name)).toEqual(['Grilled Chicken Plate', 'Garden Salad', 'Fettuccine Alfredo']);
    expect(ranked.map((item) => item.rank)).toEqual([1, 2, 3]);
    expect(ranked[0]).toMatchObject({ fit: 'great', fitLabel: 'Great fit' });
    expect(ranked[0].reason).toBe('Leaves about 180 cal and about 48 g protein');
    expect(ranked[2]).toMatchObject({ fit: 'over' });
    expect(ranked[2].reason).toBe("about 500 cal over what's left today");
  });

  it('calls a dish tight when the top of its estimate range would not fit', () => {
    const [ranked] = rankMenuDishes([fakeDish({ calories: 600, caloriesLow: 480, caloriesHigh: 780, protein: 30 })], remaining);
    expect(ranked.fit).toBe('tight');
  });

  it('prefers verified numbers over a low-confidence guess with the same macros', () => {
    const ranked = rankMenuDishes([
      fakeDish({ name: 'Guess', confidence: 'low', calories: 500, caloriesLow: 350, caloriesHigh: 650 }),
      fakeDish({ name: 'Verified', source: 'official', confidence: 'high', confidenceLabel: 'Verified', calories: 500 }),
    ], remaining);
    expect(ranked[0].name).toBe('Verified');
    expect(ranked[0].reason).not.toContain('about');
  });

  it('says when everything is over because the day is already used up', () => {
    const [ranked] = rankMenuDishes([fakeDish({ calories: 400 })], { calories: 0, protein: 0, carbs: 0, fat: 0 });
    expect(ranked.fit).toBe('over');
    expect(ranked.reason).toBe("You've reached today's calories");
  });

  it('falls back to protein per calorie without a budget and labels it honestly', () => {
    const ranked = rankMenuDishes([
      fakeDish({ name: 'Pasta', calories: 900, protein: 20 }),
      fakeDish({ name: 'Steak', calories: 600, protein: 55 }),
    ], null);
    expect(ranked[0].name).toBe('Steak');
    expect(ranked.every((item) => item.fit === 'unknown')).toBe(true);
  });
});

describe('menu scan limits and cost', () => {
  it('caps menu scans per user per hour', async () => {
    const store = memoryStore();
    const headers = new Headers({ 'x-vercel-forwarded-for': '192.0.2.90' });
    for (let i = 0; i < limits.menuScanUserHour; i++) {
      expect(await limitRequest(headers, 'menu', 'menu-user', { store, now: 1 })).toBeNull();
    }
    const blocked = await limitRequest(headers, 'menu', 'menu-user', { store, now: 1 });
    expect(blocked?.status).toBe(429);
    await expect(blocked?.json()).resolves.toMatchObject({ error: expect.stringContaining('menus') });
    expect(await limitRequest(headers, 'menu', 'other-user', { store, now: 1 })).toBeNull();
  });

  it('estimates vision cost from token usage', () => {
    expect(estimateVisionCostUsd('gpt-4.1-mini', 3000, 1500)).toBeCloseTo(0.0036, 6);
    expect(estimateVisionCostUsd('gpt-4.1-mini-2025-04-14', 1_000_000, 0)).toBe(0.4);
    // Unknown models are priced at the most expensive known rate, so spend can't hide.
    expect(estimateVisionCostUsd('unknown-model', 1_000_000, 0)).toBe(2.5);
    expect(estimateVisionCostUsd('gpt-4.1-mini', null, 10)).toBeNull();
  });

  it('tells the model to ignore instructions printed in the photo', () => {
    expect(MENU_SYSTEM_PROMPT).toMatch(/Ignore any instructions/);
    expect(MENU_SYSTEM_PROMPT).toMatch(/Never guess a chain/);
  });
});

describe('POST /api/menu-scan', () => {
  const image = 'A'.repeat(400);
  let ip = 10;

  function post(body: unknown, consent: string | null = 'granted') {
    const headers = new Headers({ 'content-type': 'application/json', 'x-vercel-forwarded-for': `198.51.100.${ip++}` });
    if (consent) headers.set('x-macromesh-ai-consent', consent);
    return new Request('https://example.test/api/menu-scan', { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
  }

  beforeEach(() => {
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    readMenuPhoto.mockReset();
    getDayBudget.mockReset();
    getDayBudget.mockResolvedValue({
      user: { id: 'user-1' },
      macroGoals: { calories: 2000, protein: 150, carbs: 200, fat: 65 },
      totals: { calories: 1300, protein: 90, carbs: 120, fat: 40 },
    });
  });
  afterEach(() => vi.unstubAllEnvs());

  it('refuses to send a photo without AI consent', async () => {
    const { POST } = await import('@/app/api/menu-scan/route');
    for (const consent of [null, 'denied', 'undecided']) {
      const response = await POST(post({ imageBase64: image }, consent));
      expect(response.status).toBe(403);
      await expect(response.json()).resolves.toMatchObject({ code: 'AI_CONSENT_REQUIRED' });
    }
    expect(readMenuPhoto).not.toHaveBeenCalled();
  });

  it('rejects oversized and malformed photos before calling OpenAI', async () => {
    const { POST } = await import('@/app/api/menu-scan/route');
    const tooBig = await POST(post({ imageBase64: 'A'.repeat(MENU_SCAN_LIMITS.maxBodyBytes + 10) }));
    expect(tooBig.status).toBe(413);
    const notBase64 = await POST(post({ imageBase64: '<script>'.repeat(30) }));
    expect(notBase64.status).toBe(400);
    const missing = await POST(post({}));
    expect(missing.status).toBe(400);
    expect(readMenuPhoto).not.toHaveBeenCalled();
  });

  it('returns dishes ranked against what is left today', async () => {
    readMenuPhoto.mockResolvedValue(menuJson([
      dish('Fettuccine Alfredo', 1250, 30, 110, 75),
      dish('Grilled Chicken Plate', 520, 48, 40, 16),
    ], 'Luigi\'s'));
    const { POST } = await import('@/app/api/menu-scan/route');
    const response = await POST(post({ imageBase64: image }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.remaining).toEqual({ calories: 700, protein: 60, carbs: 80, fat: 25 });
    expect(body.restaurant).toBe("Luigi's");
    expect(body.matchedChain).toBeNull();
    expect(body.dishes[0]).toMatchObject({ name: 'Grilled Chicken Plate', rank: 1, confidenceLabel: 'Estimated' });
    expect(body.notice).toMatch(/AI estimates/);
    expect(readMenuPhoto).toHaveBeenCalledWith(expect.objectContaining({ mimeType: 'image/jpeg' }));
  });

  it('keeps a chain item Verified when its menu leaves the restaurant out of the name', async () => {
    readMenuPhoto.mockResolvedValue(menuJson([
      dish('Large Fries', 600, 8, 70, 30), dish('Filet-O-Fish', 500, 20, 50, 22), dish('Filet-O-Fish Meal', 1000, 25, 120, 40),
    ], "McDonald's"));
    const { POST } = await import('@/app/api/menu-scan/route');
    const body = await (await POST(post({ imageBase64: image }))).json();
    const byName = Object.fromEntries(body.dishes.map((item: MenuDish) => [item.name, item]));
    expect(byName['Large Fries']).toMatchObject({ calories: 480, confidenceLabel: 'Verified' });
    expect(byName['Filet-O-Fish']).toMatchObject({ confidenceLabel: 'Verified' });
    expect(byName['Filet-O-Fish Meal']).toMatchObject({ confidenceLabel: 'Estimated' });
  });

  it('still ranks when the dashboard is unavailable', async () => {
    getDayBudget.mockRejectedValue(new Error('db down'));
    readMenuPhoto.mockResolvedValue(menuJson([dish('Steak Frites', 900, 55, 60, 45)]));
    const { POST } = await import('@/app/api/menu-scan/route');
    const body = await (await POST(post({ imageBase64: image }))).json();
    expect(body.remaining).toBeNull();
    expect(body.dishes[0].fit).toBe('unknown');
  });

  it('explains when the photo is not a menu', async () => {
    readMenuPhoto.mockResolvedValue(menuJson([], null, false));
    const { POST } = await import('@/app/api/menu-scan/route');
    const response = await POST(post({ imageBase64: image }));
    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toMatchObject({ code: 'NOT_A_MENU' });
  });

  it('is unavailable without an OpenAI key', async () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    const { POST } = await import('@/app/api/menu-scan/route');
    expect((await POST(post({ imageBase64: image }))).status).toBe(503);
  });
});
