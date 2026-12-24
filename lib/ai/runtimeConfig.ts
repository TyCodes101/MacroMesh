import { AsyncLocalStorage } from 'node:async_hooks';
import { getCalorieApiConfiguration, getFatSecretConfiguration } from '@/lib/nutrition/providers/providerConfig';

type RuntimeEnv = Record<string, string | undefined>;

const DEFAULT_MEAL_MODEL = 'gpt-4.1-mini';
const structuredOnly = new AsyncLocalStorage<true>();

export function withoutExternalAI<T>(run: () => T): T {
  return structuredOnly.run(true, run);
}

/** Runs a route with AI only when the request says the person allowed it. Food then resolves from databases alone. */
export function withAiConsent<T>(request: Request, run: () => T): T {
  return request.headers.get('x-macromesh-ai-consent') === 'granted' ? run() : withoutExternalAI(run);
}

function readNonEmpty(env: RuntimeEnv, key: string) {
  const value = env[key]?.trim();
  return value || null;
}

function parseBoolean(value: string | undefined) {
  return /^(?:1|true|yes|on)$/i.test(value?.trim() ?? '');
}

/**
 * The kill switch: with AI_DISABLED=1 every AI call site sees no key, so meal logging falls back to the
 * database-first path, menu scan reports itself unavailable, and no request reaches OpenAI. No deploy needed
 * beyond setting the variable and redeploying.
 */
export function isAiDisabled(env: RuntimeEnv = process.env) {
  return parseBoolean(env.AI_DISABLED);
}

export function getServerOpenAIApiKey(env: RuntimeEnv = process.env) {
  return structuredOnly.getStore() || isAiDisabled(env) ? null : readNonEmpty(env, 'OPENAI_API_KEY');
}

export function getOpenAIMealModel(env: RuntimeEnv = process.env) {
  const configuredModel = readNonEmpty(env, 'OPENAI_MEAL_MODEL');
  return {
    name: configuredModel ?? DEFAULT_MEAL_MODEL,
    configured: Boolean(configuredModel),
  };
}

// The parser is what splits a meal into foods. When it times out the app falls back to a much weaker parse,
// so give it room: a live run of 141 meals timed out a third of the time at 4.5s.
/** Food search's own model, falling back to the meal model. */
export function getFoodSearchModel(env: RuntimeEnv = process.env) {
  return readNonEmpty(env, 'OPENAI_FOOD_SEARCH_MODEL') ?? getOpenAIMealModel(env).name;
}

export function getOpenAIFoodIntelligenceTimeoutMs(env: RuntimeEnv = process.env) {
  const raw = Number(readNonEmpty(env, 'OPENAI_FOOD_INTELLIGENCE_TIMEOUT_MS'));
  return Number.isFinite(raw) && raw > 0 ? raw : 12_000;
}

// The reply rewrite only polishes a deterministic draft, so it must never hold
// up a logged meal. On timeout the caller falls back to the draft reply.
export function getOpenAIReplyTimeoutMs(env: RuntimeEnv = process.env) {
  const raw = Number(readNonEmpty(env, 'OPENAI_REPLY_TIMEOUT_MS'));
  return Number.isFinite(raw) && raw >= 500 && raw <= 10_000 ? Math.round(raw) : 3000;
}

export function isMockMealParserAllowed(env: RuntimeEnv = process.env) {
  return env.NODE_ENV !== 'production' && parseBoolean(env.ALLOW_MOCK_MEAL_PARSER);
}

export type FoodPipelineEnvironmentStatus = {
  nodeEnv: string;
  openaiApiKey: { present: boolean; nonEmpty: boolean };
  openaiMealModel: { present: boolean; configured: boolean; name: string };
  usdaApiKey: { present: boolean; nonEmpty: boolean; variable: 'USDA_FDC_API_KEY' | null };
  nutritionixAppId: { present: boolean; nonEmpty: boolean };
  nutritionixApiKey: { present: boolean; nonEmpty: boolean };
  fatSecretClientId: { present: boolean; nonEmpty: boolean };
  fatSecretClientSecret: { present: boolean; nonEmpty: boolean };
  calorieApiKey: { present: boolean; nonEmpty: boolean; enabled: boolean; configured: boolean };
  allowMockMealParser: boolean;
  foodPipelineDebug: boolean;
};

export function getFoodPipelineEnvironmentStatus(env: RuntimeEnv = process.env): FoodPipelineEnvironmentStatus {
  const openaiApiKey = readNonEmpty(env, 'OPENAI_API_KEY');
  const configuredModel = readNonEmpty(env, 'OPENAI_MEAL_MODEL');
  const usdaApiKey = readNonEmpty(env, 'USDA_FDC_API_KEY');
  const nutritionixAppId = readNonEmpty(env, 'NUTRITIONIX_APP_ID');
  const nutritionixApiKey = readNonEmpty(env, 'NUTRITIONIX_API_KEY');
  const fatSecret = getFatSecretConfiguration(env);
  const calorieApi = getCalorieApiConfiguration(env);

  return {
    nodeEnv: env.NODE_ENV ?? 'development',
    openaiApiKey: { present: openaiApiKey !== null, nonEmpty: openaiApiKey !== null },
    openaiMealModel: {
      present: configuredModel !== null,
      configured: configuredModel !== null,
      name: configuredModel ?? DEFAULT_MEAL_MODEL,
    },
    usdaApiKey: {
      present: usdaApiKey !== null,
      nonEmpty: usdaApiKey !== null,
      variable: usdaApiKey !== null ? 'USDA_FDC_API_KEY' : null,
    },
    nutritionixAppId: { present: nutritionixAppId !== null, nonEmpty: nutritionixAppId !== null },
    nutritionixApiKey: { present: nutritionixApiKey !== null, nonEmpty: nutritionixApiKey !== null },
    fatSecretClientId: { present: fatSecret.clientId !== null, nonEmpty: fatSecret.clientId !== null },
    fatSecretClientSecret: { present: fatSecret.clientSecret !== null, nonEmpty: fatSecret.clientSecret !== null },
    calorieApiKey: {
      present: calorieApi.apiKey !== null,
      nonEmpty: calorieApi.apiKey !== null,
      enabled: calorieApi.enabled,
      configured: calorieApi.configured,
    },
    allowMockMealParser: isMockMealParserAllowed(env),
    foodPipelineDebug: parseBoolean(env.FOOD_PIPELINE_DEBUG),
  };
}

export { DEFAULT_MEAL_MODEL };
