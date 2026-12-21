import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';

import StartPage from '@/app/start/page';
import { sampleMeal } from '@/lib/sample-meal';
import { buildQaState } from './utils/assistantQaHarness';

vi.mock('next/font/google', () => ({ Archivo: () => ({ className: 'archivo' }) }));
vi.mock('@/lib/current-user', () => ({ getCurrentUserWithProfile: vi.fn(async () => null), hasDatabaseConnectionString: () => false }));
vi.mock('@/lib/prisma', () => ({ prisma: { reusableMeal: { findMany: async () => [] }, meal: { findMany: async () => [] } } }));
vi.mock('@/lib/learned-foods', () => ({ getLearnedFoods: vi.fn(async () => []), rememberFoodChoice: vi.fn(async () => false) }));
vi.mock('@/lib/nutrition/trust/hotfixStore', () => ({ loadFoodHotfixes: vi.fn(async () => []) }));
vi.mock('@/lib/rate-limit/route', () => ({ guardRoute: vi.fn(async () => null), aiLogIdentity: () => 'anon' }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('shows a sample meal the app really returns', async () => {
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubGlobal('fetch', async () => { throw new Error('Offline'); });
  const { POST } = await import('@/app/api/meal-assistant/route');
  const response = await POST(new Request('http://localhost/api/meal-assistant', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: sampleMeal.message, state: buildQaState(), context: {}, conversationHistory: [] }),
  }));
  const { meal } = await response.json();

  expect(meal.items).toHaveLength(sampleMeal.items.length);
  sampleMeal.items.forEach((item, index) => {
    const actual = meal.items[index];
    expect(actual).toMatchObject({ food_name: item.name, calories: item.calories, confidence_label: item.label });
    expect(actual.source_name).toContain(item.source);
    expect(`${actual.quantity} ${actual.unit}`).toBe(item.portion);
  });
  for (const key of ['calories', 'protein', 'carbs', 'fat'] as const) {
    const total = meal.items.reduce((sum: number, item: Record<typeof key, number>) => sum + item[key], 0);
    expect(Math.round(total)).toBe(sampleMeal.totals[key]);
  }
}, 30_000);

it('sends people to the web logger until the App Store page exists', () => {
  const html = renderToStaticMarkup(<StartPage />);
  expect(html.match(/href="\/logger"/g)).toHaveLength(2);
  expect(html).not.toContain('Get the iPhone app');
});
