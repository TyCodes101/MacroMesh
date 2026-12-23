import { describe, expect, it } from 'vitest';

import { shortenReviewRecap } from '@/components/meal-logger/logger-helpers';

describe('shortenReviewRecap', () => {
  it('keeps only the total and the source when the review lists the rest', () => {
    expect(shortenReviewRecap('Ready to review 2 Eggs, Toast, Peanut butter and Banana for snack: 440 calories, P21g C50g F19g. Estimated. Save when ready.'))
      .toBe('About 440 calories. Estimated.');
    expect(shortenReviewRecap('Reviewing Eggs and Toast for breakfast: 240 calories, P14g C20g F11g. 1 of 2 estimated. Save when ready.'))
      .toBe('About 240 calories. 1 of 2 estimated.');
  });

  it('leaves questions, notes and advice as they were', () => {
    for (const text of [
      'Which size was the latte?',
      'Ready to review Latte for snack: 190 calories, P13g C19g F7g. Estimated. Was it a large?',
      'Something with protein would fit.',
      'I left out the sauce. Ready to review Pasta for dinner: 400 calories, P14g C80g F3g. Estimated. Save when ready.',
    ]) expect(shortenReviewRecap(text)).toBe(text);
  });
});
