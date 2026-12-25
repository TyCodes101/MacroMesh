import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { MealLoggerClient } from '@/components/meal-logger-client';
import { assistantMemoryStorageKey } from '@/lib/assistant-memory';
import type { MealAssistantResponse } from '@/lib/ai/mealAssistantSchema';
import type { ParsedFoodItem } from '@/lib/ai/types';
import type { RecentMealQuickLog } from '@/lib/history';
import { quickListsStorageKey } from '@/lib/logger-quicklists';
import { aiConsentStorageKey, writeAiConsent } from '@/lib/ai-consent-client';

function buildItem(overrides?: Partial<ParsedFoodItem>): ParsedFoodItem {
  return {
    food_name: 'Chipotle chicken bowl',
    quantity: 1,
    unit: 'bowl',
    calories: 980,
    protein: 68,
    carbs: 74,
    fat: 34,
    fiber: 10,
    sugar: 4,
    sodium: 1760,
    notes: 'Matched to a trusted Chipotle-style bowl estimate.',
    is_trusted: true,
    source_type: 'OFFICIAL_RESTAURANT',
    source_name: 'Chipotle official nutrition',
    confidence_label: 'Verified',
    matched_query: null,
    original_user_text: null,
    provider_used: null,
    used_ai_fallback: false,
    catalog_food_id: 'chipotle_bowl_double_chicken',
    ...overrides,
  };
}

function buildAssistantResponse(overrides?: Partial<MealAssistantResponse>): MealAssistantResponse {
  const items = overrides?.meal?.items ?? [buildItem()];
  return {
    intent: 'new_food_item',
    assistant_reply: 'Got it, that looks like a Chipotle chicken bowl. Verified match.',
    items: [],
    corrections: [],
    should_lookup_nutrition: true,
    should_save_meal: false,
    should_ask_clarification: false,
    clarification_question: null,
    confidence: 'high',
    meal: {
      items,
      totals: {
        calories: 980,
        protein: 68,
        carbs: 74,
        fat: 34,
        fiber: 10,
        sugar: 4,
        sodium: 1760,
        ...overrides?.meal?.totals,
      },
      confidence_score: 0.96,
      ...overrides?.meal,
    },
    next_state: {
      currentMealItems: items,
      pendingClarification: null,
      lastAssistantQuestion: null,
      userCorrections: [],
      saved: false,
      mealType: 'lunch',
      userName: 'Tyler Cox',
      currentMealText: 'Chipotle bowl with white rice and chicken',
      confidenceScore: 0.96,
      sourceReusableMealId: null,
      editingMealId: null,
      ...overrides?.next_state,
    },
    ...overrides,
  };
}

function buildRecentMeal(overrides?: Partial<RecentMealQuickLog>): RecentMealQuickLog {
  return {
    id: 'recent-1',
    title: 'Chipotle chicken bowl',
    mealType: 'dinner',
    totalCalories: 980,
    createdAt: new Date().toISOString(),
    rawText: 'Chipotle chicken bowl',
    confidenceScore: 0.92,
    items: [buildItem()],
    ...overrides,
  };
}

const refreshMock = vi.fn();
const replaceMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    refresh: refreshMock,
    replace: replaceMock,
  }),
}));

vi.mock('next/link', () => ({
  default: ({ children, href, className, ...props }: { children: ReactNode; href: string; className?: string; [key: string]: unknown }) => (
    <a href={href} className={className} {...props}>
      {children}
    </a>
  ),
}));

describe('meal logger client', () => {
  beforeEach(() => {
    refreshMock.mockReset();
    replaceMock.mockReset();
    vi.restoreAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    // Existing flows assume AI logging was already allowed; the consent tests clear this.
    writeAiConsent('granted');
    Object.defineProperty(window.HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: vi.fn(),
    });
  });

  it('shows quick suggestions on the first screen without cluttering the composer', () => {
    render(
      <MealLoggerClient
        favoriteMeals={[]}
        recentMeals={[buildRecentMeal()]}
        remainingProtein={52}
        remainingCalories={780}
      />,
    );

    expect(screen.getAllByText(/chipotle chicken bowl/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/protein left\?/i)).toBeInTheDocument();
    expect(screen.getByText(/tonight idea/i)).toBeInTheDocument();
    expect(screen.getByText(/sent to OpenAI to estimate nutrition/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy#data-collection');
    expect(screen.getByPlaceholderText(/Tell me what you ate|Add, remove, or correct/)).toBeInTheDocument();
    expect(screen.queryByText(/^log meal$/i)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Log a meal' })).toBeInTheDocument();
  });


  it('opens on a short greeting with today snapshot, and keeps the other ways to log behind the + button', () => {
    render(
      <MealLoggerClient
        favoriteMeals={[]}
        recentMeals={[]}
        remainingCalories={640}
        remainingProtein={38}
        todayMealCount={2}
      />,
    );

    expect(screen.getByText(/half a Chipotle chicken bowl and a Fairlife shake/i)).toBeInTheDocument();
    expect(screen.getByText(/sent to OpenAI/)).toBeInTheDocument();
    expect(screen.queryByText('Favorites')).not.toBeInTheDocument();
    // Opening the page must not scroll it past the greeting.
    expect(window.HTMLElement.prototype.scrollIntoView).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'More ways to log' }));
    for (const name of ['Barcode', 'Nutrition label', 'Saved foods']) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }

    // The label form is taller than a phone, so it opens at its first field instead of its last button.
    const scrollIntoView = vi.mocked(window.HTMLElement.prototype.scrollIntoView);
    fireEvent.click(screen.getByRole('button', { name: 'Nutrition label' }));
    expect(scrollIntoView).toHaveBeenLastCalledWith(expect.objectContaining({ block: 'start' }));
    expect(scrollIntoView.mock.contexts.at(-1)).toHaveClass('chat-message');
  });

  it('puts a message that failed to send back in the box, keeps it after a reload, and says it is not in the meal', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => buildAssistantResponse() })
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({ ok: true, json: async () => buildAssistantResponse({ assistant_reply: 'Added the coke.' }) });
    vi.stubGlobal('fetch', fetchMock);
    const view = render(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} />);
    const box = () => screen.getByLabelText('Meal description');

    fireEvent.change(box(), { target: { value: 'chipotle bowl' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send meal' }));
    await screen.findByRole('button', { name: 'Save meal' });

    fireEvent.change(box(), { target: { value: 'and a can of coke' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send meal' }));
    await screen.findByRole('alert');
    expect(box()).toHaveValue('and a can of coke');
    expect(screen.getByText(/Not in this meal yet: “and a can of coke”/)).toBeInTheDocument();

    view.unmount();
    const reloaded = render(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} />);
    expect(box()).toHaveValue('and a can of coke');

    fireEvent.click(screen.getByRole('button', { name: 'Send meal' }));
    await screen.findByText('Added the coke.');
    expect(box()).toHaveValue('');
    reloaded.unmount();
    render(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} />);
    expect(box()).toHaveValue('');
  });

  it('brings back a checked meal after a reload until it is saved', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => buildAssistantResponse() })
      .mockResolvedValue({ ok: true, json: async () => ({ mealId: 'meal-1' }) });
    vi.stubGlobal('fetch', fetchMock);
    const view = render(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} />);
    fireEvent.change(screen.getByLabelText('Meal description'), { target: { value: 'chipotle bowl' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send meal' }));
    await screen.findByRole('button', { name: 'Save meal' });

    view.unmount();
    const reloaded = render(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Save meal' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save meal' })).not.toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(2);

    reloaded.unmount();
    render(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} />);
    expect(screen.queryByRole('button', { name: 'Save meal' })).not.toBeInTheDocument();
  });

  it.each([false, true])('saves a meal checked before midnight to the day it was entered (reloaded: %s)', async (reloaded) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 7, 19, 23, 50) });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => buildAssistantResponse() })
      .mockResolvedValue({ ok: true, json: async () => ({ meal: { id: 'meal-1', date: '2026-08-19T00:00:00.000Z' } }) });
    vi.stubGlobal('fetch', fetchMock);
    const view = render(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} today="2026-08-19" />);
    fireEvent.change(screen.getByLabelText('Meal description'), { target: { value: 'chipotle bowl' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send meal' }));
    await screen.findByRole('button', { name: 'Save meal' });

    vi.setSystemTime(new Date(2026, 7, 20, 0, 20));
    if (reloaded) {
      view.unmount();
      render(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} today="2026-08-20" />);
    } else {
      view.rerender(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} today="2026-08-20" />);
    }
    fireEvent.click(await screen.findByRole('button', { name: 'Save to Wed, Aug 19' }));
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/history?updated=meal-1'));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({ date: '2026-08-19' });
    vi.useRealTimers();
  });

  it('retries a failed message once, without repeating it in the chat', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'Try again in a minute.' }) })
      .mockResolvedValueOnce({ ok: true, json: async () => buildAssistantResponse() });
    vi.stubGlobal('fetch', fetchMock);
    render(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} />);

    fireEvent.change(screen.getByLabelText('Meal description'), { target: { value: 'my lunch bowl' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send meal' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again in a minute.');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByRole('button', { name: 'Save meal' });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).message).toBe('my lunch bowl');
    expect(screen.getAllByText('my lunch bowl')).toHaveLength(1);
    expect(screen.getByLabelText('Meal description')).toHaveValue('');
  });

  it('asks before a barcode entry drops a meal that is not saved', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => buildAssistantResponse() }));
    render(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} />);
    fireEvent.change(screen.getByLabelText('Meal description'), { target: { value: 'chipotle bowl' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send meal' }));
    await screen.findByRole('button', { name: 'Save meal' });

    fireEvent.click(screen.getByRole('button', { name: 'More ways to log' }));
    fireEvent.click(screen.getByRole('button', { name: 'Barcode' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep reviewing' }));
    expect(screen.getByRole('button', { name: 'Save meal' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'More ways to log' }));
    fireEvent.click(screen.getByRole('button', { name: 'Barcode' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear and start new' }));
    expect(screen.getByLabelText('Barcode digits')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save meal' })).not.toBeInTheDocument();
  });

  it('offers to repeat yesterday by the calendar day a meal was filed under', () => {
    const meal = (date: string) => [buildRecentMeal({ date: `${date}T00:00:00.000Z`, createdAt: '2026-12-21T02:30:00.000Z' })];
    const { rerender } = render(<MealLoggerClient key="a" favoriteMeals={[]} recentMeals={meal('2026-12-20')} today="2026-12-20" />);
    expect(screen.queryByText('Repeat yesterday')).not.toBeInTheDocument();
    rerender(<MealLoggerClient key="b" favoriteMeals={[]} recentMeals={meal('2026-12-20')} today="2026-12-21" />);
    expect(screen.getByText('Repeat yesterday')).toBeInTheDocument();
  });

  it('hydrates assistant memory from server-seeded saved meals', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => buildAssistantResponse(),
    });

    vi.stubGlobal('fetch', fetchMock);

    render(
      <MealLoggerClient
        favoriteMeals={[]}
        recentMeals={[]}
        seedAssistantMemory={{
          version: 1,
          syncStatus: 'local',
          updatedAt: '2026-05-14T19:00:00.000Z',
          recurringMeals: [
            {
              id: 'snack:fairlife elite 42g shake',
              title: 'Fairlife Elite 42g shake',
              rawText: 'Fairlife Elite 42g shake',
              mealType: 'snack',
              totalCalories: 230,
              confidenceScore: 0.96,
              source: 'saved',
              createdAt: '2026-05-14T19:00:00.000Z',
              lastUsedAt: '2026-05-14T19:00:00.000Z',
              count: 2,
              items: [buildItem()],
            },
          ],
          recurringFoods: [],
          commonRestaurants: [],
          commonBrands: [],
          preferredServingSizes: [],
          commonCorrections: [],
          mealTiming: [],
        }}
      />,
    );

    expect(screen.getByText(/fairlife elite 42g shake/i)).toBeInTheDocument();

    fireEvent.change(screen.getByPlaceholderText(/Tell me what you ate|Add, remove, or correct/), {
      target: { value: 'same as usual' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send meal' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
    });

    const request = fetchMock.mock.calls[0]?.[1];
    const body = JSON.parse(String(request?.body ?? '{}'));
    expect(body.context.assistantMemory.recurringMeals[0]).toMatchObject({
      title: 'Fairlife Elite 42g shake',
      mealType: 'snack',
    });
  });

  it('keeps the greeting short however much was logged lately', () => {
    render(
      <MealLoggerClient
        favoriteMeals={[]}
        recentMeals={[
          buildRecentMeal({ id: 'recent-1', createdAt: new Date(Date.now() - 86400000).toISOString() }),
          buildRecentMeal({ id: 'recent-2', createdAt: new Date(Date.now() - 2 * 86400000).toISOString() }),
          buildRecentMeal({ id: 'recent-3', createdAt: new Date(Date.now() - 3 * 86400000).toISOString() }),
          buildRecentMeal({ id: 'recent-4', createdAt: new Date(Date.now() - 4 * 86400000).toISOString() }),
        ]}
      />,
    );

    expect(screen.getByText(/what'd you eat today\?/i)).toBeInTheDocument();
    expect(screen.queryByText(/steady|patterns/i)).not.toBeInTheDocument();
  });

  it('surfaces the week check-in quick action when enough recent meals exist', () => {
    render(
      <MealLoggerClient
        favoriteMeals={[]}
        recentMeals={[
          buildRecentMeal({ id: 'recent-1' }),
          buildRecentMeal({ id: 'recent-2', createdAt: new Date(Date.now() - 86400000).toISOString() }),
          buildRecentMeal({ id: 'recent-3', createdAt: new Date(Date.now() - 2 * 86400000).toISOString() }),
          buildRecentMeal({ id: 'recent-4', createdAt: new Date(Date.now() - 3 * 86400000).toISOString() }),
        ]}
      />,
    );

    expect(screen.getByText(/week check-in/i)).toBeInTheDocument();
  });

  it('can send a quick suggestion as a one-tap assistant prompt', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () =>
        buildAssistantResponse({
          intent: 'nutrition_guidance',
          assistant_reply: "You've got about 52g of protein left today.",
          should_lookup_nutrition: false,
          meal: {
            items: [],
            totals: {
              calories: 0,
              protein: 0,
              carbs: 0,
              fat: 0,
              fiber: 0,
              sugar: 0,
              sodium: 0,
            },
            confidence_score: 0.82,
          },
          next_state: {
            currentMealItems: [],
            pendingClarification: null,
            lastAssistantQuestion: null,
            userCorrections: [],
            saved: false,
            mealType: 'snack',
            userName: 'Tyler Cox',
            currentMealText: null,
            confidenceScore: 0.82,
            sourceReusableMealId: null,
            editingMealId: null,
          },
        }),
    });

    vi.stubGlobal('fetch', fetchMock);

    render(<MealLoggerClient favoriteMeals={[]} recentMeals={[buildRecentMeal()]} remainingProtein={52} remainingCalories={780} userName="Tyler Cox" />);

    fireEvent.click(screen.getByText(/protein left\?/i));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    const request = fetchMock.mock.calls[0]?.[1];
    const body = JSON.parse(String(request?.body ?? '{}'));
    expect(body.message).toBe('how much protein do I have left?');

    await waitFor(() => {
      expect(screen.getByText(/52g of protein left today/i)).toBeInTheDocument();
    });
  });

  it('opens barcode mode from a natural conversational request without calling the assistant API', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(<MealLoggerClient favoriteMeals={[]} recentMeals={[buildRecentMeal()]} />);

    fireEvent.change(screen.getByPlaceholderText(/Tell me what you ate|Add, remove, or correct/), {
      target: { value: 'scan a barcode' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send meal' }));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(await screen.findByText(/type the digits under the barcode/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/barcode digits/i)).toBeInTheDocument();
  });

  it.each([
    '1 cup snap peas with my salmon meal',
    'snap peas and this chicken',
    'chicken salad, took a picture of this meal',
    'use the label, 2 servings of granola',
    'can I log by voice?',
  ])('sends meal text that mentions a mode word to the assistant instead of swallowing it: %s', async (message) => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => buildAssistantResponse({ assistant_reply: 'Here is what I found.' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<MealLoggerClient favoriteMeals={[]} recentMeals={[buildRecentMeal()]} />);

    fireEvent.change(screen.getByPlaceholderText(/Tell me what you ate|Add, remove, or correct/), {
      target: { value: message },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send meal' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body ?? '{}')).message).toBe(message);
    expect(screen.queryByText(/photo logging is on deck|voice logging is next up/i)).not.toBeInTheDocument();
  });

  it('resumes once after consent when storage writes are blocked', async () => {
    window.localStorage.removeItem(aiConsentStorageKey);
    const blocked = vi.spyOn(Object.getPrototypeOf(window.localStorage), 'setItem').mockImplementation(() => { throw new Error('Blocked'); });
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => buildAssistantResponse() });
    vi.stubGlobal('fetch', fetchMock);
    render(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} />);
    fireEvent.change(screen.getByPlaceholderText(/Tell me what you ate/), { target: { value: '2 eggs' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send meal' }));
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: /agree and continue/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(blocked).toHaveBeenCalledWith(aiConsentStorageKey, expect.any(String));
    expect(fetchMock.mock.calls[0][1].headers['x-macromesh-ai-consent']).toBe('granted');
  });

  it('asks before the first meal goes to OpenAI and sends nothing until the person agrees', async () => {
    window.localStorage.removeItem(aiConsentStorageKey);
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => buildAssistantResponse() });
    vi.stubGlobal('fetch', fetchMock);
    render(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} />);

    fireEvent.change(screen.getByPlaceholderText(/Tell me what you ate/), { target: { value: '2 eggs and toast' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send meal' }));

    expect(await screen.findByRole('heading', { name: /use ai to log meals/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Terms of Service' })).toHaveAttribute('href', '/terms');
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /agree and continue/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/meal-assistant', expect.anything()));
    expect(fetchMock.mock.calls[0]?.[1]?.headers).toMatchObject({ 'x-macromesh-ai-consent': 'granted' });
  });

  it('keeps meal text off the network after "Not now" and says how to log without AI', async () => {
    window.localStorage.removeItem(aiConsentStorageKey);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} />);

    fireEvent.change(screen.getByPlaceholderText(/Tell me what you ate/), { target: { value: '2 eggs and toast' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send meal' }));
    fireEvent.click(await screen.findByRole('button', { name: /not now/i }));

    expect(await screen.findByText(/AI logging is off/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Send meal' }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses the meal-assistant route for conversational logging and still saves the reviewed meal', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => buildAssistantResponse(),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ meal: { id: 'meal-9' } }),
      });

    vi.stubGlobal('fetch', fetchMock);

    render(<MealLoggerClient favoriteMeals={[]} recentMeals={[buildRecentMeal()]} userName="Tyler Cox" />);

    fireEvent.change(screen.getByPlaceholderText(/Tell me what you ate|Add, remove, or correct/), {
      target: { value: 'I had a Chipotle bowl with white rice, double chicken, corn salsa, cheese, and lettuce.' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Send meal' }));

    await waitFor(() => {
      expect(screen.getByText(/got it, that looks like a chipotle chicken bowl/i)).toBeInTheDocument();
    });

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      '/api/meal-assistant',
      expect.objectContaining({ method: 'POST' }),
    );

    const firstRequest = fetchMock.mock.calls[0]?.[1];
    const firstBody = JSON.parse(String(firstRequest?.body ?? '{}'));
    expect(firstBody.context).toMatchObject({
      favoriteMeals: [],
      recentMeals: expect.any(Array),
      proteinGoal: null,
      dailyCalorieGoal: null,
    });
    // The canned greeting can carry the first name, so it stays out of what the AI provider sees.
    expect(JSON.stringify(firstBody.conversationHistory)).not.toMatch(/Tyler/);
    expect(firstBody.context.recentMeals[0]).toMatchObject({
      title: 'Chipotle chicken bowl',
      mealType: 'dinner',
    });
    expect(screen.getAllByText(/980/).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Save meal' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Save meal' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenNthCalledWith(
        2,
        '/api/meals',
        expect.objectContaining({ method: 'POST' }),
      );
    });

    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/?saved=meal-9'));
    expect(screen.queryByRole('button', { name: 'Save meal' })).not.toBeInTheDocument();

    await waitFor(() => {
      const stored = JSON.parse(window.localStorage.getItem(assistantMemoryStorageKey) || '{}');
      expect(stored.recurringMeals?.[0]?.title).toMatch(/chipotle bowl with white rice and chicken/i);
    });
  });

  it('shows only the assistant reply from the conversational route for greetings', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () =>
        buildAssistantResponse({
          intent: 'casual_message',
          assistant_reply: "Hey Tyler, what'd you eat?",
          should_lookup_nutrition: false,
          meal: {
            items: [],
            totals: {
              calories: 0,
              protein: 0,
              carbs: 0,
              fat: 0,
              fiber: 0,
              sugar: 0,
              sodium: 0,
            },
            confidence_score: 0.82,
          },
          next_state: {
            currentMealItems: [],
            pendingClarification: null,
            lastAssistantQuestion: null,
            userCorrections: [],
            saved: false,
            mealType: 'snack',
            userName: 'Tyler Cox',
            currentMealText: null,
            confidenceScore: 0.82,
            sourceReusableMealId: null,
            editingMealId: null,
          },
        }),
    });

    vi.stubGlobal('fetch', fetchMock);

    render(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} userName="Tyler Cox" />);

    fireEvent.change(screen.getByPlaceholderText(/Tell me what you ate|Add, remove, or correct/), {
      target: { value: 'hi' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Send meal' }));

    await waitFor(() => {
      expect(screen.getByText("Hey Tyler, what'd you eat?")).toBeInTheDocument();
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/api/meal-assistant', expect.anything());
    expect(screen.queryByText(/980/)).not.toBeInTheDocument();
  });

  it('does not duplicate the initial assistant bubble when the screen rerenders', () => {
    const fetchMock = vi.fn();

    vi.stubGlobal('fetch', fetchMock);

    render(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} />);

    expect(screen.getAllByText(/what'd you eat today\?/i)).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'More ways to log' }));

    expect(screen.getAllByText(/what'd you eat today\?/i)).toHaveLength(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('can repeat the last meal without hitting the assistant route', async () => {
    const fetchMock = vi.fn();

    vi.stubGlobal('fetch', fetchMock);

    render(<MealLoggerClient favoriteMeals={[]} recentMeals={[buildRecentMeal()]} />);

    fireEvent.change(screen.getByPlaceholderText(/Tell me what you ate|Add, remove, or correct/), {
      target: { value: 'repeat my last meal' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Send meal' }));

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText(/i loaded chipotle chicken bowl again/i)).toBeInTheDocument();
    expect(screen.getAllByText(/980/).length).toBeGreaterThan(0);
  });

  it('keeps the reviewed meal on screen when a save fails', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => buildAssistantResponse() })
      .mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'Could not save.' }) }));
    render(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} />);
    fireEvent.change(screen.getByLabelText('Meal description'), { target: { value: 'chipotle bowl' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send meal' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Save meal' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save.');
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(screen.getByRole('button', { name: 'Save meal' })).toBeEnabled();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  it('loads a meal from Log again without calling the assistant', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<MealLoggerClient favoriteMeals={[]} recentMeals={[buildRecentMeal(), buildRecentMeal({ id: 'recent-2' })]} />);
    fireEvent.click(screen.getByRole('button', { name: /^Chipotle chicken bowl.*980/ }));
    expect(screen.getByRole('button', { name: 'Save meal' })).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('scales a saved meal item on a direct quantity edit and still accepts manual macro edits', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ meal: { id: 'meal-1', date: '2026-12-14T00:00:00.000Z' } }) });
    vi.stubGlobal('fetch', fetchMock);
    const nutrition = { calories: 35, protein: 0.8, carbs: 7, fat: 0.2, fiber: 0.4, sugar: 0.1, sodium: 30 };
    const riceCakes = buildItem({
      food_name: 'Rice cakes', quantity: 2, unit: 'cakes', calories: 70, protein: 1.6, carbs: 14, fat: 0.4,
      fiber: 0.8, sugar: 0.2, sodium: 60, normalizedGrams: 18,
      source_type: 'GENERIC_REFERENCE', source_name: 'Generic nutrition reference', confidence_label: 'Matched',
      catalog_food_id: 'generic_rice_cake',
      nutrition_basis: {
        type: 'per_unit', provider_quantity: 1, provider_unit: 'cake', provider_weight_grams: 9,
        scale_factor: 2, base_nutrition: nutrition,
      },
    });
    const topping = buildItem({ food_name: 'Peanut butter', unit: 'tbsp', calories: 95, catalog_food_id: null });

    render(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} today="2026-12-22" initialDraft={{
      title: 'Rice cakes with peanut butter', rawText: '2 rice cakes with peanut butter', mealType: 'snack',
      items: [riceCakes, topping], confidenceScore: 0.9, sourceReusableMealId: null, editingMealId: 'meal-1',
    }} />);

    fireEvent.click(screen.getByRole('button', { name: /^Rice cakes/ }));
    const quantity = screen.getByRole('spinbutton', { name: 'Quantity' });
    fireEvent.change(quantity, { target: { value: '' } });
    fireEvent.blur(quantity);
    expect(quantity).toHaveValue(2);
    quantity.focus();
    fireEvent.change(quantity, { target: { value: '1' } });
    fireEvent.keyDown(quantity, { key: 'Enter' });
    expect(screen.getByRole('spinbutton', { name: 'Quantity' })).toHaveValue(1);
    expect(screen.getByRole('spinbutton', { name: 'Calories' })).toHaveValue(35);

    fireEvent.change(screen.getByRole('spinbutton', { name: 'Protein (g)' }), { target: { value: '0.9' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(replaceMock).toHaveBeenCalledExactlyOnceWith('/history?updated=meal-1'));

    const [path, request] = fetchMock.mock.calls[0];
    expect(path).toBe('/api/meals/meal-1');
    expect(request.method).toBe('PATCH');
    expect(JSON.parse(request.body).items).toEqual([
      { ...riceCakes, ...nutrition, quantity: 1, protein: 0.9, userQuantity: 1, userUnit: 'cakes', normalizedGrams: 9,
        nutrition_basis: { ...riceCakes.nutrition_basis, scale_factor: 1 } },
      topping,
    ]);
  });

  it('can send a conversational correction through the assistant route', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => buildAssistantResponse(),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () =>
          buildAssistantResponse({
            intent: 'correction',
            assistant_reply: 'Got it, I updated that to 2 Chipotle chicken bowls. Verified match.',
            meal: {
              items: [buildItem({ quantity: 2, calories: 1960, protein: 136, carbs: 148, fat: 68 })],
              totals: {
                calories: 1960,
                protein: 136,
                carbs: 148,
                fat: 68,
                fiber: 20,
                sugar: 8,
                sodium: 3520,
              },
              confidence_score: 0.96,
            },
            next_state: {
              currentMealItems: [buildItem({ quantity: 2, calories: 1960, protein: 136, carbs: 148, fat: 68 })],
              pendingClarification: null,
              lastAssistantQuestion: null,
              userCorrections: ['actually it was two'],
              saved: false,
              mealType: 'lunch',
              userName: 'Tyler Cox',
              currentMealText: '2 Chipotle chicken bowls',
              confidenceScore: 0.96,
              sourceReusableMealId: null,
              editingMealId: null,
            },
          }),
      });

    vi.stubGlobal('fetch', fetchMock);

    render(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} userName="Tyler Cox" />);

    fireEvent.change(screen.getByPlaceholderText(/Tell me what you ate|Add, remove, or correct/), {
      target: { value: 'Chipotle bowl with chicken' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send meal' }));

    await waitFor(() => {
      expect(screen.getAllByText(/chipotle chicken bowl/i).length).toBeGreaterThan(0);
    });

    fireEvent.change(screen.getByPlaceholderText(/Tell me what you ate|Add, remove, or correct/), {
      target: { value: 'actually it was two' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send meal' }));

    await waitFor(() => {
      expect(screen.getByText(/updated that to 2 chipotle chicken bowls/i)).toBeInTheDocument();
    });

    expect(screen.getAllByText(/1960/).length).toBeGreaterThan(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('handles save it as a conversational command through the assistant route', async () => {
    const mealResponse = buildAssistantResponse();
    const saveResponse = buildAssistantResponse({
      intent: 'save_meal',
      assistant_reply: 'Saved. Anything else?',
      should_lookup_nutrition: false,
      should_save_meal: true,
      next_state: {
        ...mealResponse.next_state,
        saved: true,
      },
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => mealResponse })
      .mockResolvedValueOnce({ ok: true, json: async () => saveResponse });

    vi.stubGlobal('fetch', fetchMock);

    render(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} userName="Tyler Cox" />);

    fireEvent.change(screen.getByPlaceholderText(/Tell me what you ate|Add, remove, or correct/), {
      target: { value: 'chipotle bowl' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send meal' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save meal' })).toBeInTheDocument();
    });

    fireEvent.change(screen.getByPlaceholderText(/Tell me what you ate|Add, remove, or correct/), {
      target: { value: 'save it' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send meal' }));

    await waitFor(() => {
      expect(screen.getByText(/saved\. anything else\?|all set, that one is logged\.|got it saved\. want to keep going\?|that one is in\. anything else\?/i)).toBeInTheDocument();
    });

    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith('/?saved=1'));
    expect(fetchMock).toHaveBeenNthCalledWith(2, '/api/meal-assistant', expect.anything());
  });

  it('supports barcode lookup for packaged foods', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        needs_clarification: false,
        clarifying_question: null,
        meal_type: 'snack',
        confidence_score: 0.93,
        items: [
          buildItem({
            food_name: 'Coca-Cola Classic',
            unit: 'can',
            calories: 140,
            protein: 0,
            carbs: 39,
            fat: 0,
            fiber: 0,
            sugar: 39,
            sodium: 45,
            is_trusted: true,
            source_type: 'GENERIC_REFERENCE',
            source_name: 'Open Food Facts Coke match',
            catalog_food_id: null,
          }),
        ],
        totals: {
          calories: 140,
          protein: 0,
          carbs: 39,
          fat: 0,
          fiber: 0,
          sugar: 39,
          sodium: 45,
        },
      }),
    });

    vi.stubGlobal('fetch', fetchMock);

    render(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} />);

    fireEvent.click(screen.getByRole('button', { name: 'More ways to log' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Barcode' }).at(-1)!);
    fireEvent.change(screen.getByLabelText('Barcode digits'), {
      target: { value: '5449000000996' },
    });
    fireEvent.click(screen.getByRole('button', { name: /look up barcode/i }));

    await waitFor(() => {
      expect(screen.getAllByText(/coca-cola classic/i).length).toBeGreaterThan(0);
    });

    expect(fetchMock).toHaveBeenCalledWith('/api/ai/parse-meal', expect.anything());
    expect(fetchMock.mock.calls.at(-1)?.[1]?.headers).toMatchObject({ 'x-macromesh-ai-consent': 'granted' });
  });

  it('marks a barcode lookup structured-only when AI consent is not granted', async () => {
    writeAiConsent('denied');
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ code: 'NOT_FOUND', items: [] }) });
    vi.stubGlobal('fetch', fetchMock);
    render(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'More ways to log' }));
    fireEvent.click(screen.getByRole('button', { name: 'Barcode' }));
    fireEvent.change(screen.getByLabelText('Barcode digits'), { target: { value: '049000028911' } });
    fireEvent.click(screen.getByRole('button', { name: /look up barcode/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/ai/parse-meal', expect.anything()));
    expect(fetchMock.mock.calls.at(-1)?.[1]?.headers).toMatchObject({ 'x-macromesh-ai-consent': 'denied' });
  });

  it('supports manual nutrition label entry for packaged foods', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        needs_clarification: false,
        clarifying_question: null,
        meal_type: 'snack',
        confidence_score: 0.95,
        items: [
          buildItem({
            food_name: 'Fairlife Core Power Elite',
            unit: 'bottle',
            calories: 230,
            protein: 42,
            carbs: 8,
            fat: 3,
            fiber: 0,
            sugar: 7,
            sodium: 260,
            is_trusted: true,
            source_type: 'GENERIC_REFERENCE',
            source_name: 'User-provided nutrition label',
            catalog_food_id: null,
          }),
        ],
        totals: {
          calories: 230,
          protein: 42,
          carbs: 8,
          fat: 3,
          fiber: 0,
          sugar: 7,
          sodium: 260,
        },
      }),
    });

    vi.stubGlobal('fetch', fetchMock);

    render(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} />);

    fireEvent.click(screen.getByRole('button', { name: 'More ways to log' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Nutrition label' }).at(-1)!);
    fireEvent.change(screen.getByLabelText('Product name'), {
      target: { value: 'Fairlife Core Power Elite' },
    });
    fireEvent.change(screen.getByLabelText('Calories'), {
      target: { value: '230' },
    });
    fireEvent.change(screen.getByLabelText('Protein (g)'), {
      target: { value: '42' },
    });
    fireEvent.click(screen.getByRole('button', { name: /add food/i }));

    await waitFor(() => {
      expect(screen.getAllByText(/fairlife core power elite/i).length).toBeGreaterThan(0);
    });

    expect(fetchMock).toHaveBeenCalledWith('/api/ai/parse-meal', expect.anything());
  });

  it('renames templates with an in-app modal and duplicate-name validation', async () => {
    const promptSpy = vi.spyOn(window, 'prompt').mockImplementation(() => {
      throw new Error('native prompt should not be used');
    });
    const parsedItem = buildItem({ food_name: 'Fairlife Core Power' });
    const quickFood = {
      id: 'food-1',
      name: 'Fairlife Core Power',
      brand: 'Fairlife',
      servingQuantity: 1,
      servingUnit: 'bottle',
      calories: 230,
      protein: 42,
      carbs: 8,
      fat: 3,
      sourceLabel: 'Verified',
      createdAt: '2026-06-09T00:00:00.000Z',
      lastUsedAt: '2026-06-09T00:00:00.000Z',
      parsedItem,
    };
    window.localStorage.setItem(
      quickListsStorageKey,
      JSON.stringify({
        favorites: [],
        recents: [],
        templates: [
          { id: 'tpl-1', name: 'Weekday breakfast', foods: [quickFood], createdAt: '2026-06-09T00:00:00.000Z', lastUsedAt: '2026-06-09T00:00:00.000Z' },
          { id: 'tpl-2', name: 'Post-lift shake', foods: [quickFood], createdAt: '2026-06-08T00:00:00.000Z', lastUsedAt: '2026-06-08T00:00:00.000Z' },
        ],
      }),
    );

    render(<MealLoggerClient favoriteMeals={[]} recentMeals={[]} />);

    fireEvent.click(screen.getByRole('button', { name: 'More ways to log' }));
    fireEvent.click(screen.getByRole('button', { name: 'Saved foods' }));
    fireEvent.click(screen.getAllByRole('button', { name: /rename/i })[0]!);

    expect(promptSpy).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog', { name: /rename template/i });
    const input = within(dialog).getByLabelText(/template name/i);

    fireEvent.change(input, { target: { value: 'Post-lift shake' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save name' }));

    expect(await within(dialog).findByText(/already exists/i)).toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'Breakfast base' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save name' }));

    await waitFor(() => {
      const state = JSON.parse(window.localStorage.getItem(quickListsStorageKey) ?? '{}');
      expect(state.templates[0].name).toBe('Breakfast base');
    });
  });
});
