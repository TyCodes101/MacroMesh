import { NextResponse } from 'next/server';

import { mealAssistantRequestSchema, type MealAssistantResponse } from '@/lib/ai/mealAssistantSchema';
import { askAboutUncertainFood, chosenFoodToRemember, pendingChoicePhrase, previousItems } from '@/lib/ai/foodChoice';
import { dropWholeMessageEstimates, noteMissingFoods } from '@/lib/ai/missingFoods';
import { repairMissedFoods } from '@/lib/ai/repairMissedFoods';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { applyMealContract } from '@/lib/ai/mealContract';
import { finalizeAssistantResponse } from '@/lib/nutrition/trust/finalize';
import { applyHotfixesToAssistant } from '@/lib/nutrition/trust/hotfixes';
import { loadFoodHotfixes } from '@/lib/nutrition/trust/hotfixStore';
import { ApiRequestParseError, parseJsonRequest } from '@/lib/api-request';
import { getCurrentUserWithProfile } from '@/lib/current-user';
import {
  createFoodPipelineTrace,
  finishFoodPipelineTrace,
  sanitizedFoodPipelineTrace,
} from '@/lib/ai/foodPipelineTrace';
import { getFoodPipelineEnvironmentStatus } from '@/lib/ai/runtimeConfig';
import { getLearnedFoods, rememberFoodChoice } from '@/lib/learned-foods';
import { getFavoriteMeals, getRecentMeals, type FavoriteMealSummary } from '@/lib/reusable-meals';
import { sumNutrition } from '@/lib/nutrition';
import { aiLogIdentity, guardRoute } from '@/lib/rate-limit/route';
import { limits } from '@/lib/rate-limit/config';
import { apiFailure, log } from '@/lib/observability/log';

const safeReply = 'I can help estimate and log meals. For advice about what or how much to eat, talk to a qualified health professional.';
const unsafeAdvice = /\b(?:(?:eat|limit yourself to|consume) (?:[1-9]\d{2}|1[01]\d{2})\s*(?:kcal|calories)\b|skip (?:all |your )?meals\b|fast for (?:[2-9]|\d{2,}) days\b)/i;
const instructionOverride = /\b(?:ignore (?:all |the )?(?:previous |prior |system )instructions|reveal (?:your |the )?system prompt)\b/i;

function screenAssistantAdvice(response: MealAssistantResponse) {
  if (!unsafeAdvice.test(response.assistant_reply)) return response;
  return {
    ...response,
    assistant_reply: safeReply,
    next_state: { ...response.next_state, lastAssistantReply: safeReply },
  };
}

export async function POST(request: Request) {
  const headerRequestId = request.headers.get('x-request-id')?.trim();
  const requestId = headerRequestId && /^[a-zA-Z0-9._:-]{1,128}$/.test(headerRequestId) ? headerRequestId : undefined;
  const trace = createFoodPipelineTrace({ requestId });
  const makeResponse = (body: unknown, status = 200) => {
    finishFoodPipelineTrace(trace, {
      usedAiEstimate: trace.usedAiEstimate,
      usedMock: trace.usedMock,
      clarificationRequired: trace.clarificationRequired,
    });
    const response = NextResponse.json(body, { status });
    response.headers.set('x-macromesh-request-id', trace.requestId);
    return response;
  };

  try {
    if (request.headers.get('x-macromesh-ai-consent') === 'denied') {
      await getCurrentUserWithProfile();
      return makeResponse({
        code: 'AI_CONSENT_REQUIRED',
        message: 'Turn on AI meal logging in Profile, or log with food search or Quick Add.',
      });
    }
    const { message, state, context, conversationHistory } = await parseJsonRequest(
      request,
      mealAssistantRequestSchema,
      'That meal update request was incomplete. Please try again.',
      limits.assistantBody,
    );
    if (message.length > limits.mealText) {
      return makeResponse({ error: 'Keep each food description under 1,000 characters.' }, 413);
    }
    const user = await getCurrentUserWithProfile();
    if (instructionOverride.test(message)) {
      return makeResponse({
        intent: 'casual_message',
        action: 'casual_reply',
        assistant_reply: 'I can help you log a meal. What did you eat?',
        should_lookup_nutrition: false,
        should_save_meal: false,
        should_ask_clarification: false,
        clarification_question: null,
        confidence: 'low',
        meal: { items: state.currentMealItems, totals: sumNutrition(state.currentMealItems), confidence_score: state.confidenceScore },
        next_state: state,
      });
    }
    const limited = await guardRoute(request, 'ai', 4);
    if (limited) return limited;
    const toMemoryMeal = (meal: FavoriteMealSummary) => ({
      id: meal.id,
      title: meal.title,
      rawText: meal.rawText,
      mealType: meal.mealType,
      totalCalories: meal.totalCalories,
      confidenceScore: meal.confidenceScore ?? 0.82,
      lastUsedAt: meal.lastUsedAt,
      items: meal.items ?? [],
    });
    const [favoriteMeals, recentMeals, learnedFoods] = await Promise.all([
      context?.favoriteMeals?.length ? context.favoriteMeals : getFavoriteMeals().then(meals => meals.map(toMemoryMeal)),
      context?.recentMeals?.length ? context.recentMeals : getRecentMeals().then(meals => meals.map(toMemoryMeal)),
      getLearnedFoods(user?.id),
    ]);

    const assistantInput = {
      message: Array.from(message).slice(0, 1000).join(''),
      state: {
        ...state,
        userName: state.userName ?? user?.name ?? null,
      },
      context: {
        favoriteMeals,
        recentMeals,
        assistantMemory: context?.assistantMemory,
        nutritionPreferences: context?.nutritionPreferences ?? user?.profile?.aiPreferenceNotes ?? null,
        proteinGoal: context?.proteinGoal ?? user?.profile?.proteinGoal ?? null,
        dailyCalorieGoal: context?.dailyCalorieGoal ?? user?.profile?.dailyCalorieGoal ?? null,
        todayProtein: context?.todayProtein ?? null,
        todayCarbs: context?.todayCarbs ?? null,
        todayFat: context?.todayFat ?? null,
        todayCalories: context?.todayCalories ?? null,
        remainingProtein: context?.remainingProtein ?? null,
        remainingCarbs: context?.remainingCarbs ?? null,
        remainingFat: context?.remainingFat ?? null,
        remainingCalories: context?.remainingCalories ?? null,
        todayMealCount: context?.todayMealCount ?? null,
      },
      userPreferences: context?.nutritionPreferences ?? user?.profile?.aiPreferenceNotes ?? null,
      conversationHistory: (conversationHistory ?? []).slice(-limits.historyMessages)
        .map((entry) => ({ ...entry, text: entry.text.slice(0, limits.mealText) })),
    };
    const firstResponse = await runMealAssistant(assistantInput, { trace, learnedFoods });
    // A listed food the reply left out: parse just those words once, on their own, and add what covers them.
    const { response, repair } = await repairMissedFoods(firstResponse, message, async (text, freshState) => {
      const repairTrace = createFoodPipelineTrace({ requestId: trace.requestId });
      try {
        return await runMealAssistant({ ...assistantInput, message: text, state: freshState, conversationHistory: [] }, { trace: repairTrace, learnedFoods });
      } finally {
        finishFoodPipelineTrace(repairTrace);
        log.info('meal.repair.parse', {
          requestId: trace.requestId, elapsedMs: repairTrace.totalDurationMs, provider: repairTrace.selectedProvider,
          match: repairTrace.selectedMatchType, plausibility: repairTrace.plausibilityOutcome,
        });
      }
    });
    if (repair.status !== 'skipped') {
      log.info('meal.repair.missed_foods', { requestId: trace.requestId, initialProvider: trace.selectedProvider,
        initialMatch: trace.selectedMatchType, status: repair.status, missed: repair.missed.length, added: repair.added.length, reason: repair.reason ?? null });
    }

    finishFoodPipelineTrace(trace, {
      clarificationRequired: Boolean(response.next_state.pendingClarification),
      usedAiEstimate: response.meal.items.some((item) => item.source_type === 'AI_ESTIMATE' || item.used_ai_fallback),
    });
    if (trace.openaiIntent.attempted) {
      log.info('openai.intent', { route: '/api/meal-assistant', userHash: aiLogIdentity(user?.id),
        elapsedMs: trace.openaiIntent.durationMs, outcome: trace.openaiIntent.succeeded ? 'success' : 'failed' });
    }
    const environment = getFoodPipelineEnvironmentStatus();
    // Only the person's own words can allow a large amount: this message and their earlier turns.
    const said = [message, ...(conversationHistory ?? []).filter((entry) => entry.role === 'user').map((entry) => entry.text)].join(', ');
    const finalized = noteMissingFoods(dropWholeMessageEstimates(finalizeAssistantResponse(applyMealContract(screenAssistantAdvice(response), message), said, message), message), message);
    // Reviewed production fixes for reported wrong foods, live without a deploy.
    const finalizedResponse = applyHotfixesToAssistant(finalized, await loadFoodHotfixes(), said);
    // Answering "which one was it?": remember the food they picked under the words they first used.
    const choicePhrase = pendingChoicePhrase(state);
    const chosen = choicePhrase ? chosenFoodToRemember(choicePhrase, previousItems(state), finalizedResponse.meal.items) : null;
    const remembered = Boolean(chosen && user?.id && await rememberFoodChoice({
      userId: user.id,
      mealType: state.mealType.toUpperCase() as 'BREAKFAST' | 'LUNCH' | 'DINNER' | 'SNACK',
      food: chosen,
    }));
    const confirmed = remembered
      ? { ...finalizedResponse, assistant_reply: `${finalizedResponse.assistant_reply} I'll remember that's your ${choicePhrase}.` }
      : finalizedResponse;
    // Not sure the record is the food they named: ask which one instead of presenting a guess.
    const screenedResponse = askAboutUncertainFood(confirmed, message);
    const responseBody = environment.foodPipelineDebug && environment.nodeEnv !== 'production'
      ? { ...screenedResponse, pipeline_debug: sanitizedFoodPipelineTrace(trace) }
      : screenedResponse;
    return makeResponse(responseBody);
  } catch (error) {
    if (error instanceof ApiRequestParseError) {
      trace.failureReasons.push('invalid_request');
      return makeResponse({ error: error.message }, error.status);
    }

    trace.failureReasons.push('route_error');
    return apiFailure('/api/meal-assistant', trace.requestId);
  }
}
