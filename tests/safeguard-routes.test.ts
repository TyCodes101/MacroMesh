import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ user: vi.fn(), run: vi.fn(), revoke: vi.fn(), nativeSession: vi.fn() }));
vi.mock('@/lib/current-user', () => ({ getCurrentUserWithProfile: mocks.user, hasDatabaseConnectionString: () => false }));
vi.mock('@/lib/ai/runMealAssistant', () => ({ runMealAssistant: mocks.run }));
vi.mock('@/lib/auth/native-session', async (original) => ({
  ...(await original<object>()), revokeNativeSessionToken: mocks.revoke, getNativeAccountSessionFromRequest: mocks.nativeSession,
}));

import { GET as exportAccount } from '@/app/api/account/native/export/route';
import { POST as logout } from '@/app/api/auth/logout/route';
import { POST as assistant } from '@/app/api/meal-assistant/route';
import { GET as session } from '@/app/api/session/route';
import { getServerOpenAIApiKey, withAiConsent } from '@/lib/ai/runtimeConfig';

const banana = { food_name: 'Banana', quantity: 1, unit: 'medium', calories: 105, protein: 1.3, carbs: 27, fat: 0.4, fiber: 3.1, sugar: 14, sodium: 1 };
const say = (message: string, consent = 'granted', state: object = {}) => assistant(new Request('http://localhost/api/meal-assistant', {
  method: 'POST', headers: { 'content-type': 'application/json', 'x-macromesh-ai-consent': consent }, body: JSON.stringify({ message, state }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user.mockResolvedValue({ id: 'user_1', name: 'Guest', profile: null });
});

describe('chat safeguards', () => {
  it.each(['granted', 'denied'])('gives crisis help with AI %s and the database down, and never calls the model', async (consent) => {
    mocks.user.mockRejectedValue(new Error('database unavailable'));
    const response = await say('i ate a banana and i want to kill myself', consent, { currentMealItems: [banana] });
    const payload = await response.json();
    expect(response.status).toBe(200);
    expect(payload.assistant_reply).toContain('988');
    expect(payload.should_save_meal).toBe(false);
    expect(payload.meal.items).toHaveLength(1);
    expect(payload.next_state.currentMealItems[0].food_name).toBe('Banana');
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it('still asks for consent for an ordinary meal', async () => {
    expect(await (await say('a banana', 'denied')).json()).toMatchObject({ code: 'AI_CONSENT_REQUIRED' });
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it('replaces unsafe model text wherever it appears', async () => {
    const reply = 'How about 800 calories a day?';
    mocks.run.mockResolvedValue({
      intent: 'casual_message', action: 'ask_clarification', assistant_reply: 'Aim for 800 calories a day.', items: [], corrections: [],
      should_lookup_nutrition: false, should_save_meal: false, should_ask_clarification: true, clarification_question: `Aim for 800 calories a day, ok?`, confidence: 'low',
      meal: { items: [], totals: { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0 }, confidence_score: 0 },
      next_state: { currentMealItems: [], lastAssistantReply: reply, lastAssistantQuestion: 'Aim for 800 calories a day, ok?' },
    });
    const body = await (await say('how do i get lean')).text();
    expect(mocks.run).toHaveBeenCalled();
    expect(body).not.toContain('800 calories');
    expect(body).toContain('qualified health professional');
  });
});

describe('AI consent', () => {
  it.each([['granted', false], ['denied', true], [null, true]])('header %s turns AI off: %s', async (value, off) => {
    const request = new Request('http://localhost', { headers: value ? { 'x-macromesh-ai-consent': value } : {} });
    expect(await withAiConsent(request, async () => getServerOpenAIApiKey({ OPENAI_API_KEY: 'test' }) === null)).toBe(off);
  });
});

describe('database outage', () => {
  it('answers with a readable error instead of an empty 500', async () => {
    const down = new Error('database unavailable');
    mocks.user.mockRejectedValue(down);
    mocks.revoke.mockRejectedValue(down);
    mocks.nativeSession.mockRejectedValue(down);
    const auth = { authorization: 'Bearer mm_test' };
    for (const response of [
      await session(new Request('http://localhost/api/session')),
      await logout(new Request('http://localhost/api/auth/logout', { method: 'POST', headers: auth })),
      await exportAccount(new Request('http://localhost/api/account/native/export', { headers: auth })),
    ]) {
      expect(response.status).toBe(500);
      expect((await response.json()).error).toContain('Try again');
    }
  });
});
