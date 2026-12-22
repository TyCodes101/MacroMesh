import { afterEach } from 'vitest';

import { resetProviderCaches } from '@/lib/nutrition/providers/providerCache';

// Fixture tests import getMockParsedMeal directly; runtime tests keep the production-safe default.
process.env.ALLOW_MOCK_MEAL_PARSER = 'false';
// Automated tests must never consume live nutrition-provider quota, even when
// a developer has credentials in an ignored local environment file.
if (['qa:replay', 'qa:agents'].includes(process.env.npm_lifecycle_event ?? '')) {
  process.env.OPENAI_API_KEY = '';
  process.env.USDA_FDC_API_KEY = '';
  globalThis.fetch = async () => { throw new Error('Network disabled during offline logging replay'); };
}
process.env.CALORIE_API_KEY = '';
process.env.FATSECRET_CLIENT_ID = '';
process.env.FATSECRET_CLIENT_SECRET = '';
process.env.FATSECRET_CONSUMER_KEY = '';
process.env.FATSECRET_CONSUMER_SECRET = '';
process.env.OPEN_FOOD_FACTS_ENABLED = 'false';
process.env.UPC_DATABASE_ENABLED = 'false';
process.env.UPC_DATABASE_API_KEY = '';

// Provider answers are cached across calls (USDA, Open Food Facts, AI resolver). Each test mocks
// its own provider responses, so start every test with an empty cache.
afterEach(() => {
  resetProviderCaches();
});
