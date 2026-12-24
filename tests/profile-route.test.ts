import { beforeEach, describe, expect, it, vi } from 'vitest';

const { saveProfile, getCurrentUserWithProfile } = vi.hoisted(() => ({
  saveProfile: vi.fn(),
  getCurrentUserWithProfile: vi.fn(),
}));

vi.mock('@/lib/profile', () => ({
  saveProfile,
}));

vi.mock('@/lib/current-user', () => ({
  getCurrentUserWithProfile,
}));

import { GET, PATCH, POST } from '@/app/api/profile/route';

describe('profile route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getCurrentUserWithProfile.mockResolvedValue({
      id: 'user_1',
      name: 'Tyler',
      profile: {
        age: 21,
        heightCm: 180,
        weightLbs: 180,
        goal: 'MAINTAIN',
        activityLevel: 'MODERATE',
        dailyCalorieGoal: 2200,
        proteinGoal: 160,
        aiPreferenceNotes: 'high protein',
      },
    });
    saveProfile.mockResolvedValue({ id: 'user_1' });
  });


  it('returns the current profile snapshot for native profile loading', async () => {
    const response = await GET();
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toMatchObject({
      name: 'Tyler',
      age: 21,
      heightCm: 180,
      weightLbs: 180,
      goal: 'MAINTAIN',
      activityLevel: 'MODERATE',
      dailyCalorieGoal: 2200,
      proteinGoal: 160,
      nutritionPreferences: 'high protein',
    });
  });

  it('reports a failed load instead of handing out default goals', async () => {
    getCurrentUserWithProfile.mockRejectedValueOnce(new Error('database unavailable'));

    const response = await GET();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: expect.any(String) });
  });

  it('merges partial updates with the existing profile snapshot', async () => {
    const request = new Request('http://localhost/api/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dailyCalorieGoal: 2400 }),
    });

    const response = await PATCH(request);

    expect(response.status).toBe(200);
    expect(saveProfile).toHaveBeenCalledWith({
      name: 'Tyler',
      age: 21,
      heightCm: 180,
      weightLbs: 180,
      goal: 'MAINTAIN',
      activityLevel: 'MODERATE',
      dailyCalorieGoal: 2400,
      proteinGoal: 160,
      nutritionPreferences: 'high protein',
    });
  });

  // Every iPhone build puts the answer to a save straight on the Profile screen.
  it.each([['PATCH', PATCH], ['POST', POST]] as const)('answers a %s with the same shape as a load', async (method, handler) => {
    vi.stubEnv('DATABASE_URL', 'postgres://test');
    const profile = { age: 30, heightCm: 178, weightLbs: 180, goal: 'LOSE_WEIGHT', activityLevel: 'VERY_HIGH', dailyCalorieGoal: 1900, proteinGoal: 150, aiPreferenceNotes: 'no nuts' };
    saveProfile.mockResolvedValue({ id: 'user_1', name: 'Ana', profile });
    getCurrentUserWithProfile.mockResolvedValue({ id: 'user_1', name: 'Ana', profile });

    const saved = await (await handler(new Request('http://localhost/api/profile', {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Ana', goal: 'LOSE_WEIGHT', activityLevel: 'VERY_HIGH', dailyCalorieGoal: 1900, proteinGoal: 150 }),
    }))).json();

    expect(saved).toMatchObject({ name: 'Ana', age: 30, goal: 'LOSE_WEIGHT', dailyCalorieGoal: 1900, proteinGoal: 150, hasPersonalTargets: true });
    expect(saved).toEqual(await (await GET()).json());
    vi.unstubAllEnvs();
  });

  it('returns default profile settings when a first-launch guest profile is still being created', async () => {
    getCurrentUserWithProfile.mockResolvedValue({
      id: 'guest-user-1',
      name: 'Tyler',
      email: null,
      demo: true,
      profile: null,
    });

    const response = await GET();
    const payload = await response.json();

    expect(response.status).toBe(200);
    expect(payload).toMatchObject({
      name: 'Tyler',
      goal: 'MAINTAIN',
      activityLevel: 'MODERATE',
      dailyCalorieGoal: 2200,
      proteinGoal: 160,
    });
  });

  it('never sends a web guest their stored session id back after a save', async () => {
    saveProfile.mockResolvedValue({ id: 'user_1', email: 'cookie-id@guest.caloriecompass.local' });
    const response = await PATCH(new Request('http://localhost/api/profile', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ proteinGoal: 150 }),
    }));
    expect(response.status).toBe(200);
    expect(await response.text()).not.toContain('cookie-id');
  });

  it('refuses an age under 13 with a clear reason and saves nothing', async () => {
    const response = await PATCH(new Request('http://localhost/api/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ age: 12 }),
    }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ code: 'UNDER_MINIMUM_AGE', error: 'MacroMesh is for ages 13 and up.' });
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it('accepts age 13', async () => {
    const response = await PATCH(new Request('http://localhost/api/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ age: 13 }),
    }));

    expect(response.status).toBe(200);
  });

  it('accepts nutrition preference updates in partial patches', async () => {
    const request = new Request('http://localhost/api/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nutritionPreferences: 'high protein, quick breakfast' }),
    });

    const response = await PATCH(request);

    expect(response.status).toBe(200);
    expect(saveProfile).toHaveBeenCalledWith({
      name: 'Tyler',
      age: 21,
      heightCm: 180,
      weightLbs: 180,
      goal: 'MAINTAIN',
      activityLevel: 'MODERATE',
      dailyCalorieGoal: 2200,
      proteinGoal: 160,
      nutritionPreferences: 'high protein, quick breakfast',
    });
  });

  it('rejects empty patches with a friendly error', async () => {
    const request = new Request('http://localhost/api/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });

    const response = await PATCH(request);
    const payload = await response.json();

    expect(response.status).toBe(400);
    expect(payload).toEqual({ error: 'We couldn’t save your profile right now. Please try again.' });
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it('never names a new guest after a real person', async () => {
    getCurrentUserWithProfile.mockResolvedValue({ id: 'guest-2', name: 'Guest', email: null, demo: true, profile: null });

    const payload = await (await GET()).json();

    expect(payload.name).toBe('Guest');
    expect(payload.name).not.toBe('Tyler');
  });

  it('keeps a guest unnamed when a goal changes', async () => {
    getCurrentUserWithProfile.mockResolvedValue({ id: 'guest-2', name: 'Guest', email: null, demo: true, profile: null });
    const request = new Request('http://localhost/api/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dailyCalorieGoal: 1900 }),
    });

    expect((await PATCH(request)).status).toBe(200);
    expect(saveProfile).toHaveBeenCalledWith(expect.objectContaining({ name: 'Guest', dailyCalorieGoal: 1900 }));
  });

  it('refuses a whitespace-only name instead of saving a blank one', async () => {
    const request = new Request('http://localhost/api/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '   ' }),
    });

    expect((await PATCH(request)).status).toBe(400);
    expect(saveProfile).not.toHaveBeenCalled();
  });

  it.each([
    ['age 9999', { age: 9999 }],
    ['height 1e9 cm', { heightCm: 1_000_000_000 }],
    ['weight 1e300 lb', { weightLbs: 1e300 }],
    ['calorie goal past int32', { dailyCalorieGoal: 2_147_483_648 }],
    ['protein 5000 g', { proteinGoal: 5000 }],
    ['5000-character name', { name: 'A'.repeat(5000) }],
  ])('answers 400 for an impossible profile (%s)', async (_label, override) => {
    vi.stubEnv('DATABASE_URL', 'postgres://test');
    const request = new Request('http://localhost/api/profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Ana', goal: 'LOSE_WEIGHT', activityLevel: 'MODERATE', dailyCalorieGoal: 1800, proteinGoal: 120, ...override }),
    });

    expect((await POST(request)).status).toBe(400);
    expect(saveProfile).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it('still accepts the edges of real profiles', async () => {
    vi.stubEnv('DATABASE_URL', 'postgres://test');
    const request = new Request('http://localhost/api/profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '  Zoë 🍕 ', age: 100, heightCm: 45, weightLbs: 1000, goal: 'GAIN_MUSCLE', activityLevel: 'VERY_HIGH', dailyCalorieGoal: 6000, proteinGoal: 400 }),
    });

    expect((await POST(request)).status).toBe(200);
    expect(saveProfile).toHaveBeenCalledWith(expect.objectContaining({ name: 'Zoë 🍕', age: 100, heightCm: 45 }));
    vi.unstubAllEnvs();
  });
});
