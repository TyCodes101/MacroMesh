import { expect, it, vi } from 'vitest';
import { cleanupEmptyGuests } from '@/lib/guest-cleanup';

it('previews without deleting and applies the same guarded predicate on every run', async () => {
  const users = {
    count: vi.fn().mockResolvedValue(1),
    deleteMany: vi.fn().mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 }),
  };
  const now = new Date('2026-12-20T00:00:00Z');
  await expect(cleanupEmptyGuests(users, now, false)).resolves.toEqual({ candidates: 1 });
  expect(users.deleteMany).not.toHaveBeenCalled();
  const filter = users.count.mock.calls[0][0];
  expect(filter.where).toMatchObject({
    demo: true, updatedAt: { lt: new Date('2026-09-21T00:00:00Z') },
    authProviders: { none: {} }, meals: { none: {} }, weightEntries: { none: {} },
    nativeSessions: { none: { updatedAt: { gte: new Date('2026-09-21T00:00:00Z') } } },
  });
  await expect(cleanupEmptyGuests(users, now, true)).resolves.toEqual({ deleted: 1 });
  await expect(cleanupEmptyGuests(users, now, true)).resolves.toEqual({ deleted: 0 });
  expect(users.deleteMany.mock.calls).toEqual([[filter], [filter]]);
});
