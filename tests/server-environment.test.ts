import { expect, it } from 'vitest';

it('runs backend tests without browser globals or configured commercial providers', () => {
  expect(typeof window).toBe('undefined');
  expect(typeof document).toBe('undefined');
  expect(process.env.CALORIE_API_KEY).toBe('');
  expect(process.env.FATSECRET_CLIENT_ID).toBe('');
  expect(process.env.OPEN_FOOD_FACTS_ENABLED).toBe('false');
  expect(process.env.UPC_DATABASE_ENABLED).toBe('false');
});
