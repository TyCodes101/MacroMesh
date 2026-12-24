import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AccountSettingsForm, GoalsSettingsForm, PreferencesSettingsForm } from '@/components/profile-settings-client';

const pushMock = vi.fn();
const refreshMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: pushMock,
    refresh: refreshMock,
  }),
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    className,
    ...props
  }: {
    children: ReactNode;
    href: string;
    className?: string;
    [key: string]: unknown;
  }) => (
    <a href={href} className={className} {...props}>
      {children}
    </a>
  ),
}));

describe('profile settings client flows', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    vi.restoreAllMocks();
    pushMock.mockReset();
    refreshMock.mockReset();
  });

  it('shows the result of saving goals beside the button, not at the top of a long page', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"error":"Try again soon."}', { status: 500 }));
    render(<GoalsSettingsForm initial={{ goal: 'MAINTAIN', activityLevel: 'LOW', age: 30 } as never} />);
    fireEvent.click(screen.getByRole('button', { name: 'Build muscle' }));
    const save = screen.getByRole('button', { name: 'Save goals' });
    fireEvent.click(save);
    expect((await screen.findByText('Try again soon.')).parentElement).toBe(save.parentElement);

    fetchMock.mockResolvedValue(new Response('{}'));
    fireEvent.click(save);
    expect((await screen.findByText('Saved')).parentElement).toBe(save.parentElement);
  });

  it('saves preferences to device storage', async () => {
    render(<PreferencesSettingsForm />);

    await screen.findByText('Save start screen');

    fireEvent.change(screen.getByLabelText('Screen that opens first in this browser'), {
      target: { value: 'history' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Save start screen' }));

    await waitFor(() => {
      expect(JSON.parse(window.localStorage.getItem('calorie-compass.preferences') || '{}')).toMatchObject({
        defaultScreen: 'history',
      });
    });
  });

  it('sends profile goal updates through the PATCH profile route', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true }),
    });

    vi.stubGlobal('fetch', fetchMock);

    render(
      <GoalsSettingsForm
        initial={{
          name: 'Tyler',
          age: 21,
          heightCm: 180,
          weightLbs: 180,
          goal: 'MAINTAIN',
          activityLevel: 'MODERATE',
          dailyCalorieGoal: 2200,
          proteinGoal: 160,
          nutritionPreferences: 'high protein',
        }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /build muscle/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Save goals' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/profile',
        expect.objectContaining({
          method: 'PATCH',
        }),
      );
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/profile',
      expect.objectContaining({
        body: JSON.stringify({
          goal: 'GAIN_MUSCLE',
          activityLevel: 'MODERATE',
        }),
      }),
    );
  });

  it('saves nutrition preferences through the account settings PATCH flow', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true }),
    });

    vi.stubGlobal('fetch', fetchMock);

    render(
      <AccountSettingsForm
        initial={{
          name: 'Tyler',
          age: 21,
          heightCm: 180,
          weightLbs: 180,
          goal: 'MAINTAIN',
          activityLevel: 'MODERATE',
          dailyCalorieGoal: 2200,
          proteinGoal: 160,
          nutritionPreferences: 'high protein',
        }}
      />,
    );

    fireEvent.change(screen.getByLabelText('Food preferences'), {
      target: { value: 'high protein, quick breakfast' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/profile',
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({
            name: 'Tyler',
            nutritionPreferences: 'high protein, quick breakfast',
          }),
        }),
      );
    });
  });

  it('shows guest account foundation messaging and planned auth providers', () => {
    render(
      <AccountSettingsForm
        initial={{
          name: 'Tyler',
          age: 21,
          heightCm: 180,
          weightLbs: 180,
          goal: 'MAINTAIN',
          activityLevel: 'MODERATE',
          dailyCalorieGoal: 2200,
          proteinGoal: 160,
          nutritionPreferences: 'high protein',
        }}
        account={{
          mode: 'guest',
          title: 'Guest mode is active',
          description: 'Meals and profile data stay tied to this device session right now.',
          persistenceLabel: 'Live guest session with saved history',
          providers: [
            {
              id: 'apple',
              label: 'Continue with Apple',
              status: 'planned',
              detail: 'Architecture is ready for Apple sign-in wiring when provider credentials are added.',
            },
            {
              id: 'google',
              label: 'Continue with Google',
              status: 'planned',
              detail: 'Architecture is ready for Google sign-in wiring when provider credentials are added.',
            },
          ],
        }}
      />,
    );

    expect(screen.getByText('You’re using a guest profile')).toBeInTheDocument();
    expect(screen.queryByText(/continue with/i)).not.toBeInTheDocument();
  });

  it('frames reset as meal-history cleanup instead of demo data', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true }),
    });

    vi.stubGlobal('fetch', fetchMock);
    const confirmSpy = vi.spyOn(window, 'confirm').mockImplementation(() => {
      throw new Error('native confirm should not be used');
    });

    render(
      <AccountSettingsForm
        initial={{
          name: 'Tyler',
          age: 21,
          heightCm: 180,
          weightLbs: 180,
          goal: 'MAINTAIN',
          activityLevel: 'MODERATE',
          dailyCalorieGoal: 2200,
          proteinGoal: 160,
          nutritionPreferences: 'high protein',
        }}
      />,
    );

    expect(screen.queryByText(/reset demo data/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Reset meal history' }));

    expect(confirmSpy).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog', { name: /reset meal history/i });
    expect(within(dialog).getByText(/clears logged meals and favorites. Your profile and goals stay/)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: /reset history/i }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/profile/reset', { method: 'POST' });
    });

    expect(await screen.findByText(/meal history reset/i)).toBeInTheDocument();
    expect(refreshMock).toHaveBeenCalled();
  });
});
