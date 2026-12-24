type WeighIn = { date: Date; measuredAt?: Date | null; createdAt?: Date | null };

const takenAt = (entry: WeighIn) => (entry.measuredAt ?? entry.createdAt)?.getTime() ?? 0;

/**
 * Newest weigh-in first. One Apple Health sync saves several readings in the same instant, so a day with a morning
 * and an evening reading is ordered by when each was taken, not by when it was saved.
 */
export function newestWeighInFirst<T extends WeighIn>(entries: T[]) {
  return [...entries].sort((left, right) => right.date.getTime() - left.date.getTime() || takenAt(right) - takenAt(left));
}
