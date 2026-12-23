import type { Prisma } from '@prisma/client';

/** Matches the page size History has always loaded, so builds that never ask for more see the same list. */
export const DEFAULT_HISTORY_PAGE_SIZE = 50;
export const MAX_HISTORY_PAGE_SIZE = 100;

export type MealHistoryCursor = {
  date: Date;
  createdAt: Date;
  id: string;
};

export type MealHistoryPageRequest = {
  limit: number;
  cursor: MealHistoryCursor | null;
};

export class MealHistoryCursorError extends Error {
  constructor() {
    super('That history page link is no longer valid.');
    this.name = 'MealHistoryCursorError';
  }
}

export function encodeMealHistoryCursor(meal: { date: Date; createdAt: Date; id: string }) {
  const payload = JSON.stringify({ d: meal.date.toISOString(), c: meal.createdAt.toISOString(), i: meal.id });
  return Buffer.from(payload, 'utf8').toString('base64url');
}

export function decodeMealHistoryCursor(raw: string): MealHistoryCursor {
  if (!raw || raw.length > 512) throw new MealHistoryCursorError();

  try {
    const parsed: unknown = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8'));
    if (typeof parsed !== 'object' || parsed === null) throw new MealHistoryCursorError();
    const { d, c, i } = parsed as Record<string, unknown>;
    if (typeof d !== 'string' || typeof c !== 'string' || typeof i !== 'string' || !i || i.includes('\0')) throw new MealHistoryCursorError();
    const date = new Date(d);
    const createdAt = new Date(c);
    if (Number.isNaN(date.getTime()) || Number.isNaN(createdAt.getTime())) throw new MealHistoryCursorError();
    return { date, createdAt, id: i };
  } catch {
    throw new MealHistoryCursorError();
  }
}

/** Reads `limit` and `before` from the History request. A bad cursor throws; a bad limit falls back to the default. */
export function parseMealHistoryPageRequest(url: string): MealHistoryPageRequest {
  const params = new URL(url).searchParams;
  const rawLimit = Number.parseInt(params.get('limit') ?? '', 10);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0
    ? Math.min(rawLimit, MAX_HISTORY_PAGE_SIZE)
    : DEFAULT_HISTORY_PAGE_SIZE;
  const before = params.get('before');

  return { limit, cursor: before ? decodeMealHistoryCursor(before) : null };
}

/** Newest first, with createdAt and id as tie-breakers so a page boundary never repeats or skips a meal. */
export const mealHistoryOrderBy: Prisma.MealOrderByWithRelationInput[] = [
  { date: 'desc' },
  { createdAt: 'desc' },
  { id: 'desc' },
];

export function buildMealHistoryWhere(userId: string, cursor: MealHistoryCursor | null): Prisma.MealWhereInput {
  if (!cursor) return { userId };

  return {
    userId,
    OR: [
      { date: { lt: cursor.date } },
      { date: cursor.date, createdAt: { lt: cursor.createdAt } },
      { date: cursor.date, createdAt: cursor.createdAt, id: { lt: cursor.id } },
    ],
  };
}

/** Takes the `limit + 1` rows a query fetched and splits them into this page and the next page's cursor. */
export function splitMealHistoryPage<T extends { date: Date; createdAt: Date; id: string }>(rows: T[], limit: number) {
  const hasMore = rows.length > limit;
  const meals = hasMore ? rows.slice(0, limit) : rows;
  const last = meals.at(-1);
  return {
    meals,
    nextCursor: hasMore && last ? encodeMealHistoryCursor(last) : null,
  };
}
