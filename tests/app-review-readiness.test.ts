import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { calculateGoalTargets } from '@/lib/growth-metrics';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { POST as parseMeal } from '@/app/api/ai/parse-meal/route';
import { POST as mealAssistant } from '@/app/api/meal-assistant/route';
import { GET as searchFoods } from '@/app/api/food-search/route';
import { sumNutrition, toProgressValue } from '@/lib/nutrition';
import { getServerOpenAIApiKey } from '@/lib/ai/runtimeConfig';

const mocks = vi.hoisted(() => ({
  runMealAssistant: vi.fn(), parseMealText: vi.fn(), guardRoute: vi.fn(), search: vi.fn(), lookupBarcode: vi.fn(),
}));
vi.mock('@/lib/ai/runMealAssistant', () => ({ runMealAssistant: mocks.runMealAssistant }));
vi.mock('@/lib/ai/openai', async (original) => ({
  ...await original<typeof import('@/lib/ai/openai')>(), parseMealText: mocks.parseMealText,
}));
vi.mock('@/lib/rate-limit/route', () => ({ guardRoute: mocks.guardRoute, aiLogIdentity: () => null }));
vi.mock('@/lib/current-user', () => ({ getCurrentUserWithProfile: async () => null }));
vi.mock('@/lib/reusable-meals', () => ({
  getReusableMealLibrary: async () => ({ favoriteMeals: [], recentMeals: [] }),
  getFavoriteMeals: async () => [],
  getRecentMeals: async () => [],
}));
vi.mock('@/lib/custom-foods', () => ({ getCustomFoods: async () => [], getCustomFoodsByBarcode: async () => [] }));
vi.mock('@/lib/food-intelligence/engine', () => ({
  searchFoodIntelligence: mocks.search, lookupBarcodeFoodIntelligence: mocks.lookupBarcode,
}));

describe('App Review readiness', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.guardRoute.mockResolvedValue(null);
  });

  it('uses adult reference goals and uses maintenance for teen weight-loss requests', () => {
    const input = { weightLbs: 63 / 0.45359237, heightCm: 165, age: 30, sex: 'FEMALE', activityLevel: 'MODERATE' } as const;
    const adult = calculateGoalTargets({ ...input, goal: 'MAINTAIN' });
    expect(adult.dailyCalorieGoal).toBe(2093);
    expect(Math.abs(adult.dailyCalorieGoal - (adult.proteinGoal * 4 + adult.carbsGoal * 4 + adult.fatGoal * 9))).toBeLessThan(10);
    const teen = { ...input, age: 15, ratePerWeekLbs: 2 };
    expect(calculateGoalTargets({ ...teen, goal: 'LOSE_WEIGHT' }).dailyCalorieGoal)
      .toBe(calculateGoalTargets({ ...teen, goal: 'MAINTAIN' }).dailyCalorieGoal);
  });

  it.each([parseMeal, mealAssistant])('returns the consent code before calling AI', async (handler) => {
    const response = await handler(new Request('https://example.com', {
      method: 'POST',
      headers: { 'x-macromesh-ai-consent': 'denied', 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'two eggs and toast', message: 'two eggs and toast' }),
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ code: 'AI_CONSENT_REQUIRED' });
    expect(mocks.parseMealText).not.toHaveBeenCalled();
    expect(mocks.runMealAssistant).not.toHaveBeenCalled();
    expect(mocks.guardRoute).not.toHaveBeenCalled();
  });

  it('resolves a barcode without AI when consent was declined', async () => {
    mocks.guardRoute.mockResolvedValue(null);
    mocks.lookupBarcode.mockResolvedValue({ result: null, warnings: [] });
    const response = await parseMeal(new Request('https://example.com', {
      method: 'POST',
      headers: { 'x-macromesh-ai-consent': 'denied', 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Barcode 012345678905', barcode: '012345678905' }),
    }));
    expect(response.status).toBe(200);
    expect(mocks.lookupBarcode).toHaveBeenCalledWith('012345678905', expect.anything());
    expect(mocks.parseMealText).not.toHaveBeenCalled();
    expect((await response.json()).items).toEqual([]);
  });

  it.each([undefined, 'unknown'])('keeps an assistant request with consent %s offline', async consent => {
    vi.stubEnv('OPENAI_API_KEY', 'synthetic-test-value');
    vi.stubEnv('AI_DISABLED', '');
    try {
      const seen: Array<string | null> = [];
      mocks.runMealAssistant.mockImplementationOnce(async () => {
        await Promise.resolve();
        seen.push(getServerOpenAIApiKey());
        return {
          assistant_reply: 'Ready to review.', next_state: { pendingClarification: null },
          meal: { items: [] },
        };
      });
      const response = await mealAssistant(new Request('https://example.test/api/meal-assistant', {
        method: 'POST', headers: consent ? { 'x-macromesh-ai-consent': consent } : {},
        body: JSON.stringify({
          message: '2 eggs',
          state: { currentMealItems: [], userCorrections: [], mealType: 'breakfast', confidenceScore: 0.8 },
        }),
      }));
      expect(response.status).toBe(200);
      expect(seen).toEqual([null]);
      expect(getServerOpenAIApiKey()).not.toBeNull();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('passes a consented assistant request through the weighted rate limit exactly once', async () => {
    const request = () => new Request('https://example.test/api/meal-assistant', {
      method: 'POST',
      headers: { 'x-macromesh-ai-consent': 'granted' },
      body: JSON.stringify({
        message: '2 eggs',
        state: { currentMealItems: [], userCorrections: [], mealType: 'breakfast', confidenceScore: 0.8 },
      }),
    });
    const limited = request();
    mocks.guardRoute.mockResolvedValueOnce(Response.json({ error: 'Try again shortly, or log with food search.' }, { status: 429 }));
    const refusal = await mealAssistant(limited);
    expect(refusal.status).toBe(429);
    await expect(refusal.json()).resolves.toMatchObject({ error: expect.stringContaining('food search') });
    expect(mocks.guardRoute).toHaveBeenCalledExactlyOnceWith(limited, 'ai', 4, undefined);
    expect(mocks.runMealAssistant).not.toHaveBeenCalled();

    const allowed = request();
    mocks.guardRoute.mockClear();
    mocks.runMealAssistant.mockResolvedValueOnce({
      assistant_reply: 'Here is your meal to review.',
      next_state: { pendingClarification: null },
      meal: { items: [] },
    });
    expect((await mealAssistant(allowed)).status).toBe(200);
    expect(mocks.guardRoute).toHaveBeenCalledExactlyOnceWith(allowed, 'ai', 4, undefined);
    expect(mocks.runMealAssistant).toHaveBeenCalledOnce();
  });

  it('keeps lookup available with AI disabled after consent is revoked', async () => {
    const request = new Request('https://example.test/api/food-search?q=eggs', {
      headers: { 'x-macromesh-ai-consent': 'denied' },
    });
    mocks.search.mockImplementationOnce(async (_input, options) => {
      await expect(options.search.ai.resolveQuery({ rawQuery: 'eggs' })).resolves.toBeNull();
      await expect(options.search.ai.rankCandidates({ originalQuery: 'eggs', resolver: null, candidates: [] })).resolves.toBeNull();
      return { query: 'eggs', normalizedQuery: 'eggs', usedResolver: false, results: [{ id: 'fdc:1', name: 'Eggs', brand: null, restaurant: null, sourceLabel: 'USDA', needsReview: false, items: [] }] };
    });
    const { results } = await (await searchFoods(request)).json();
    expect(results).toContainEqual(expect.objectContaining({ id: 'fdc:1', name: 'Eggs' }));
    expect(mocks.search).toHaveBeenCalledOnce();
    expect(mocks.guardRoute).toHaveBeenCalledExactlyOnceWith(request, 'lookup');
  });

  it('declares the collected data and UserDefaults reason in a valid privacy plist', () => {
    const manifest = readFileSync(resolve('ios/CalorieCompass/PrivacyInfo.xcprivacy'), 'utf8');
    const document = new DOMParser().parseFromString(manifest, 'application/xml');
    expect(document.querySelector('parsererror')).toBeNull();
    expect(document.documentElement.tagName).toBe('plist');
    const declarations = Array.from(document.querySelectorAll('key'), (key) => key.textContent);
    expect(declarations).toEqual(expect.arrayContaining([
      'NSPrivacyTracking', 'NSPrivacyTrackingDomains', 'NSPrivacyCollectedDataTypes',
      'NSPrivacyAccessedAPITypes', 'NSPrivacyAccessedAPITypeReasons',
    ]));
    const dataTypes = Array.from(document.querySelectorAll('string'), (entry) => entry.textContent);
    expect(dataTypes).toEqual(expect.arrayContaining([
      'NSPrivacyCollectedDataTypeName', 'NSPrivacyCollectedDataTypeHealth',
      'NSPrivacyCollectedDataTypeProductInteraction', 'NSPrivacyCollectedDataTypeOtherDiagnosticData',
      'NSPrivacyAccessedAPICategoryUserDefaults', 'CA92.1',
    ]));
  });

  it('excludes unfinished feature copy from shipping Swift source', () => {
    const dir = resolve('ios/CalorieCompass');
    const banned = /"(?:[^"\\n]*)(?:TestFlight Beta|not enabled in this build|coming soon|before App Store account tooling)(?:[^"\\n]*)"/i;
    for (const file of readdirSync(dir).filter((file) => file.endsWith('.swift'))) {
      expect(readFileSync(resolve(dir, file), 'utf8'), file).not.toMatch(banned);
    }
  });

  it('keeps full precision when summing and clamps display progress', () => {
    const items = Array.from({ length: 30 }, () => ({ calories: 1.2451, protein: 0.026 }));
    expect(sumNutrition(items)).toMatchObject({
      calories: expect.closeTo(37.353, 8),
      protein: expect.closeTo(0.78, 8),
    });
    expect(toProgressValue(-40, 25)).toBe(0);
    expect(toProgressValue(40, 25)).toBe(100);
    expect(toProgressValue(40, Infinity)).toBe(0);
  });
});
