import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => {
  const client = {
    weightEntry: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      createMany: vi.fn(),
      update: vi.fn(),
      deleteMany: vi.fn(),
    },
    meal: { findMany: vi.fn() },
    adaptiveCheckIn: { findMany: vi.fn(), create: vi.fn() },
    userProfile: { update: vi.fn() },
    $transaction: vi.fn(),
  };
  client.$transaction.mockImplementation(async (callback: (tx: typeof client) => Promise<unknown>) => callback(client));
  return client;
});

const currentUser = vi.hoisted(() => ({
  getCurrentUserWithProfile: vi.fn(),
  hasDatabaseConnectionString: vi.fn(),
}));

vi.mock('@/lib/prisma', () => ({ prisma: db }));
vi.mock('@/lib/current-user', () => currentUser);
vi.mock('@/lib/request-day', () => ({ getRequestToday: vi.fn(async () => '2026-12-04') }));
vi.mock('@/lib/rate-limit/route', () => ({ guardRoute: vi.fn(async () => null) }));

import { GET, PATCH } from '@/app/api/adaptive-targets/route';
import { POST as checkIn } from '@/app/api/adaptive-targets/check-in/route';
import { POST as sync } from '@/app/api/weight-entries/sync/route';

const profile = {
  id: 'profile-1',
  userId: 'user-1',
  age: 30,
  heightCm: 178,
  weightLbs: 200,
  goal: 'LOSE_WEIGHT',
  activityLevel: 'MODERATE',
  dailyCalorieGoal: 2000,
  proteinGoal: 160,
  goalWeightLbs: 175,
  weeklyRateLbs: 1,
  adaptiveTargetsEnabled: true,
};

function day(offset: number) {
  const date = new Date('2026-12-04T00:00:00.000Z');
  date.setUTCDate(date.getUTCDate() + offset);
  return date;
}

/** 28 days of someone eating 2,000 and losing about 1 lb a week: real maintenance near 2,500. */
function seedHistory() {
  db.weightEntry.findMany.mockResolvedValue(
    Array.from({ length: 28 }, (_, index) => ({ date: day(index - 27), weightLbs: 204 - index / 7 + Math.sin(index * 12.9898) })),
  );
  db.meal.findMany.mockResolvedValue(Array.from({ length: 21 }, (_, index) => ({ date: day(index - 21), totalCalories: 2000 })));
}

function json(body: unknown, method = 'POST') {
  return new Request('http://localhost/api', {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('adaptive targets API', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.$transaction.mockImplementation(async (callback: (tx: typeof db) => Promise<unknown>) => callback(db));
    currentUser.hasDatabaseConnectionString.mockReturnValue(true);
    currentUser.getCurrentUserWithProfile.mockResolvedValue({ id: 'user-1', name: 'Tyler', profile });
    db.adaptiveCheckIn.findMany.mockResolvedValue([]);
    db.adaptiveCheckIn.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...data, createdAt: new Date() }));
    db.userProfile.update.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ ...profile, ...data }));
    seedHistory();
  });

  it('shows maintain, lose and gain without changing anything', async () => {
    const response = await GET();
    const payload = await response.json();
    expect(response.status).toBe(200);
    expect(payload.preview.options.maintain.calories).toBeGreaterThan(payload.preview.options.lose.calories);
    expect(payload.preview.options.gain.calories).toBeGreaterThan(payload.preview.options.maintain.calories);
    expect(payload.checkInDue).toBe(true);
    expect(db.userProfile.update).not.toHaveBeenCalled();
    expect(db.adaptiveCheckIn.create).not.toHaveBeenCalled();
  });

  it('applies a due weekly check-in and records it', async () => {
    const response = await checkIn(json({}));
    const payload = await response.json();
    expect(payload.status).toBe('checked_in');
    expect(payload.checkIn.previousCalorieGoal).toBe(2000);
    expect(Math.abs(payload.checkIn.newCalorieGoal - 2000)).toBeLessThanOrEqual(150);
    expect(db.adaptiveCheckIn.create).toHaveBeenCalledTimes(1);
  });

  it('does nothing when adaptive targets are off', async () => {
    currentUser.getCurrentUserWithProfile.mockResolvedValue({ id: 'user-1', name: 'Tyler', profile: { ...profile, adaptiveTargetsEnabled: false } });
    const payload = await (await checkIn(json({}))).json();
    expect(payload.status).toBe('disabled');
    expect(db.adaptiveCheckIn.create).not.toHaveBeenCalled();
  });

  it('waits a full week between check-ins unless asked, and never runs twice a day', async () => {
    const last = {
      day: day(-3), mode: 'adaptive', confidence: 'high', trendWeightLbs: 200, weeklyTrendChangeLbs: -1,
      estimatedMaintenance: 2500, maintainCalories: 2500, loseCalories: 2000, gainCalories: 2750,
      previousCalorieGoal: 2100, newCalorieGoal: 2000, applied: true, summary: 'x',
    };
    db.adaptiveCheckIn.findMany.mockResolvedValue([last]);
    expect((await (await checkIn(json({}))).json()).status).toBe('not_due');
    expect(db.weightEntry.findMany).not.toHaveBeenCalled();
    expect(db.meal.findMany).not.toHaveBeenCalled();
    expect(db.adaptiveCheckIn.findMany).toHaveBeenCalledTimes(1);
    expect((await (await checkIn(json({ force: true }))).json()).status).toBe('checked_in');

    db.adaptiveCheckIn.findMany.mockResolvedValue([{ ...last, day: day(0) }]);
    expect((await (await checkIn(json({ force: true }))).json()).status).toBe('already_checked_in');
  });

  it('keeps what it measured through several check-ins without enough logs', async () => {
    db.weightEntry.findMany.mockResolvedValue([]);
    db.meal.findMany.mockResolvedValue([]);
    const carried = {
      day: day(-7), mode: 'formula', confidence: 'medium', trendWeightLbs: 200, weeklyTrendChangeLbs: null,
      estimatedMaintenance: 2310, maintainCalories: 2310, loseCalories: 1810, gainCalories: 2560,
      previousCalorieGoal: 2000, newCalorieGoal: 2000, applied: false, summary: 'x',
    };
    db.adaptiveCheckIn.findMany.mockResolvedValue([carried]);
    expect((await (await checkIn(json({}))).json()).checkIn).toMatchObject({ estimatedMaintenance: 2310, confidence: 'medium' });

    db.adaptiveCheckIn.findMany.mockResolvedValue([{ ...carried, confidence: 'low' }]);
    expect((await (await checkIn(json({}))).json()).checkIn).toMatchObject({ confidence: 'low' });
  });

  it('saves goal weight, pace and the on switch', async () => {
    const response = await PATCH(json({ enabled: true, goalWeightLbs: 170, weeklyRateLbs: 0.75 }, 'PATCH'));
    expect(response.status).toBe(200);
    expect(db.userProfile.update).toHaveBeenCalledWith({
      where: { userId: 'user-1' },
      data: { adaptiveTargetsEnabled: true, goalWeightLbs: 170, weeklyRateLbs: 0.75 },
    });
  });

  it('rejects an unsafe pace', async () => {
    const response = await PATCH(json({ weeklyRateLbs: 5 }, 'PATCH'));
    expect(response.status).toBe(400);
  });
});

describe('Apple Health weight sync', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    db.$transaction.mockImplementation(async (callback: (tx: typeof db) => Promise<unknown>) => callback(db));
    currentUser.hasDatabaseConnectionString.mockReturnValue(true);
    currentUser.getCurrentUserWithProfile.mockResolvedValue({ id: 'user-1', name: 'Tyler', profile });
    db.weightEntry.findFirst.mockResolvedValue({ weightLbs: 198.4 });
    db.weightEntry.deleteMany.mockResolvedValue({ count: 1 });
  });

  const sample = (id: string, weightLbs: number, bodyFatPercent?: number) => ({
    externalId: `AAAAAAAA-0000-0000-0000-${id.padStart(12, '0')}`,
    day: '2026-12-03',
    weightLbs,
    bodyFatPercent,
    measuredAt: '2026-12-03T07:12:00-05:00',
  });

  it('takes the latest reading of the newest day as the current weight, whatever order they were saved in', async () => {
    const createdAt = new Date('2026-12-03T23:00:00.000Z');
    const date = new Date('2026-12-03T00:00:00.000Z');
    db.weightEntry.findFirst.mockResolvedValue({ date });
    db.weightEntry.findMany.mockResolvedValueOnce([]).mockResolvedValueOnce([
      { date, createdAt, measuredAt: new Date('2026-12-03T12:00:00.000Z'), weightLbs: 198.4 },
      { date, createdAt, measuredAt: new Date('2026-12-03T22:00:00.000Z'), weightLbs: 200.1 },
    ]);
    const payload = await (await sync(json({ samples: [sample('2', 200.1), sample('1', 198.4)] }))).json();
    expect(payload.latestWeightLbs).toBe(200.1);
    expect(db.userProfile.update).toHaveBeenCalledWith({ where: { userId: 'user-1' }, data: { weightLbs: 200.1 } });
  });

  it('inserts new samples, updates changed ones, and never duplicates', async () => {
    db.weightEntry.findMany.mockResolvedValue([{ date: new Date('2026-12-03T00:00:00.000Z'), weightLbs: 198.4 }]).mockResolvedValueOnce([
      { id: 'w1', externalId: sample('1', 0).externalId, weightLbs: 199, bodyFatPercent: null, date: new Date('2026-12-03T00:00:00.000Z') },
    ]);
    const response = await sync(json({ samples: [sample('1', 198.4, 22.1), sample('2', 198.6), sample('2', 198.6)] }));
    const payload = await response.json();
    expect(response.status).toBe(200);
    expect(payload).toMatchObject({ inserted: 1, updated: 1, latestWeightLbs: 198.4 });
    const created = db.weightEntry.createMany.mock.calls[0][0];
    expect(created.skipDuplicates).toBe(true);
    expect(created.data).toHaveLength(1);
    expect(created.data[0]).toMatchObject({ source: 'apple_health', userId: 'user-1', weightLbs: 198.6 });
    expect(db.weightEntry.update).toHaveBeenCalledWith({
      where: { id: 'w1' },
      data: { weightLbs: 198.4, bodyFatPercent: 22.1 },
    });
    expect(db.userProfile.update).toHaveBeenCalledWith({ where: { userId: 'user-1' }, data: { weightLbs: 198.4 } });
  });

  it('keeps the day a weigh-in was first saved on when Apple Health is connected again in another country', async () => {
    db.weightEntry.findMany.mockResolvedValue([{ date: new Date('2026-12-03T00:00:00.000Z'), weightLbs: 198.4 }]).mockResolvedValueOnce([
      { id: 'w1', externalId: sample('1', 0).externalId, weightLbs: 198.4, bodyFatPercent: null, date: new Date('2026-12-02T00:00:00.000Z') },
    ]);
    const payload = await (await sync(json({ samples: [{ ...sample('1', 198.4), day: '2026-12-03' }] }))).json();
    expect(payload).toMatchObject({ inserted: 0, updated: 0 });
    expect(db.weightEntry.update).not.toHaveBeenCalled();
  });

  it('writes in one fixed order, so two phones syncing the same weights cannot lock each other out', async () => {
    const date = new Date('2026-12-03T00:00:00.000Z');
    const saved = ['1', '2', '3'].map((id) => ({ id: `w${id}`, externalId: sample(id, 0).externalId, weightLbs: 150, bodyFatPercent: null, date }));
    db.weightEntry.findMany.mockResolvedValue([{ date, weightLbs: 198 }]).mockResolvedValueOnce(saved);
    await sync(json({ samples: [sample('3', 198), sample('1', 198), sample('2', 198)] }));
    expect(db.weightEntry.update.mock.calls.map(([args]) => args.where.id)).toEqual(['w1', 'w2', 'w3']);
  });

  it('only deletes Apple Health samples, never manual entries', async () => {
    db.weightEntry.findMany.mockResolvedValue([]);
    await sync(json({ samples: [], deletedExternalIds: ['AAAAAAAA-0000-0000-0000-000000000009'] }));
    expect(db.weightEntry.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', source: 'apple_health', externalId: { in: ['AAAAAAAA-0000-0000-0000-000000000009'] } },
    });
  });

  it('keeps the weight and drops a glitched body fat reading', async () => {
    db.weightEntry.findMany.mockResolvedValue([]);
    const response = await sync(json({ samples: [sample('1', 180, 0)] }));
    expect(response.status).toBe(200);
    expect(db.weightEntry.createMany.mock.calls[0][0].data[0]).toMatchObject({ weightLbs: 180, bodyFatPercent: null });
  });

  it('rejects impossible weights and oversized batches', async () => {
    expect((await sync(json({ samples: [sample('1', 2000)] }))).status).toBe(400);
    const many = Array.from({ length: 401 }, (_, index) => sample(String(index), 180));
    expect((await sync(json({ samples: many }))).status).toBe(400);
  });
});
