import { beforeAll, describe, expect, it, vi } from 'vitest';
import { POST } from '@/app/api/meal-assistant/route';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { pastBugs } from './fixtures/past-bugs';
import { buildQaState } from './utils/assistantQaHarness';

vi.mock('@/lib/current-user', () => ({ getCurrentUserWithProfile: vi.fn(async () => null), getCurrentUserId: vi.fn(async () => null), hasDatabaseConnectionString: () => false }));
vi.mock('@/lib/prisma', () => ({ prisma: { reusableMeal: { findMany: async () => [] }, meal: { findMany: async () => [] } } }));
vi.mock('@/lib/learned-foods', () => ({ getLearnedFoods: vi.fn(async () => []), rememberFoodChoice: vi.fn(async () => false) }));
vi.mock('@/lib/nutrition/trust/hotfixStore', () => ({ loadFoodHotfixes: vi.fn(async () => []) }));
vi.mock('@/lib/rate-limit/route', () => ({ guardRoute: vi.fn(async () => null), aiLogIdentity: () => 'anon' }));

async function chat(turns: string[]) {
  let state: unknown = buildQaState();
  let items: ParsedFoodItem[] = [];
  const conversationHistory: Array<{ role: string; text: string }> = [];
  for (const message of turns) {
    const response = await POST(new Request('http://localhost/api/meal-assistant', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message, state, context: {}, conversationHistory }),
    }));
    expect(response.status).toBe(200);
    const reply = await response.json();
    state = reply.next_state;
    items = reply.meal.items;
    conversationHistory.push({ role: 'user', text: message }, { role: 'assistant', text: reply.assistant_reply || '-' });
  }
  return items;
}

const isTrusted = (item: ParsedFoodItem) => /Verified|Matched/.test(item.confidence_label ?? '');

/** These run with the AI off, so they check our own rules and data. The recorded AI sets are in real-users.test.ts. */
describe('bugs that were fixed stay fixed', () => {
  beforeAll(() => {
    vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
    vi.stubEnv('OPENAI_API_KEY', '');
  });

  it.each(pastBugs.map(([pr, turns, expected]) => ({ pr, said: turns.join(' > '), turns, expected })))('#$pr $said', async ({ turns, expected }) => {
    const items = await chat(turns);
    const card = items.map(item => `${item.food_name} ${item.quantity} ${item.unit} ${Math.round(item.calories)} ${item.confidence_label}`).join('; ');
    const calories = items.reduce((sum, item) => sum + item.calories, 0);

    if (expected.rows !== undefined) expect(items.length, card).toBe(expected.rows);
    if (expected.minRows) expect(items.length, card).toBeGreaterThanOrEqual(expected.minRows);
    for (const [name, low, high] of expected.has ?? []) {
      const found = items.some(item => name.test(item.food_name) && item.calories >= low - 0.5 && item.calories <= high + 0.5);
      expect(found, `${name} at ${low} to ${high} calories, got: ${card}`).toBe(true);
    }
    if (expected.not) expect(items.filter(item => expected.not!.test(item.food_name)), card).toEqual([]);
    if (expected.total) {
      expect(calories, card).toBeGreaterThanOrEqual(expected.total[0]);
      expect(calories, card).toBeLessThanOrEqual(expected.total[1]);
    }
    if (expected.trusted !== undefined) expect(items.some(isTrusted), card).toBe(expected.trusted);
    if (expected.untrusted) expect(items.filter(item => expected.untrusted!.test(item.food_name) && isTrusted(item)), card).toEqual([]);
    if (expected.review) expect(items.every(item => item.confidence_label === 'Needs Review'), card).toBe(true);
  });
});
