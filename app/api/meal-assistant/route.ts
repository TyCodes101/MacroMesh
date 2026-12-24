import { NextResponse } from 'next/server';

import { mealAssistantRequestSchema, type MealAssistantResponse, type MealAssistantState } from '@/lib/ai/mealAssistantSchema';
import { createReadyPendingMeal } from '@/lib/ai/mealPendingState';
import { mealAssistantStateSchema } from '@/lib/ai/mealAssistantSchema';
import { isReplayActive } from '@/lib/testing/replay-env';
import { replayUsage } from '@/lib/testing/replay-usage';
import { reconcileDraft, readDraft, restoreDraft, writeDraft } from '@/lib/mealDraft';
import { decisionSteps } from '@/lib/mealDecision';
import { prisma } from '@/lib/prisma';
import { findHotfix } from '@/lib/nutrition/trust/hotfixes';
import { isUncertainIdentity, askAboutUncertainFood, chosenFoodToRemember, pendingChoicePhrase, previousItems } from '@/lib/ai/foodChoice';
import { dropWholeMessageEstimates, noteMissingFoods } from '@/lib/ai/missingFoods';
import { adviceReply, isInstructionOverride, isUnsafeAssistantReply, messageSafetyReply } from '@/lib/ai/messageSafety';
import { readCardEdit } from '@/lib/ai/cardEdits';
import { mouthfulsAreGuesses } from '@/lib/ai/guessedMouthfuls';
import { readableMessage } from '@/lib/ai/foodLines';
import { flagIgnoredCorrection } from '@/lib/ai/ignoredCorrection';
import { repairMissedFoods } from '@/lib/ai/repairMissedFoods';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { warmFoodTables } from '@/lib/ai/warmFoodTables';
import { createHash } from 'node:crypto';
import { applyMealContract, parsePortionCorrection } from '@/lib/ai/mealContract';
import { alignAssistantTrustCopy, finalizeAssistantResponse, settledFoods } from '@/lib/nutrition/trust/finalize';
import { applyHotfixesToAssistant } from '@/lib/nutrition/trust/hotfixes';
import { loadFoodHotfixes } from '@/lib/nutrition/trust/hotfixStore';
import { ApiRequestParseError, parseJsonRequest } from '@/lib/api-request';
import { getCurrentUserWithProfile } from '@/lib/current-user';
import { getRequestTimeZone } from '@/lib/request-day';
import {
  createFoodPipelineTrace,
  finishFoodPipelineTrace,
  sanitizedFoodPipelineTrace,
} from '@/lib/ai/foodPipelineTrace';
import { getFoodPipelineEnvironmentStatus, withAiConsent } from '@/lib/ai/runtimeConfig';
import { getLearnedFoods, rememberFoodChoice } from '@/lib/learned-foods';
import { getFavoriteMeals, getRecentMeals, type FavoriteMealSummary } from '@/lib/reusable-meals';
import { sumNutrition } from '@/lib/nutrition';
import { aiLogIdentity, guardRoute } from '@/lib/rate-limit/route';
import { limits } from '@/lib/rate-limit/config';
import { apiFailure, log } from '@/lib/observability/log';

function screenAssistantAdvice(response: MealAssistantResponse): MealAssistantResponse {
  const next = response.next_state;
  const question = [response.clarification_question, next.pendingClarification, next.lastAssistantQuestion, next.pendingClarificationDetails?.question]
    .some((text) => text && isUnsafeAssistantReply(text));
  if (!question && !isUnsafeAssistantReply(response.assistant_reply)) return response;
  return {
    ...response,
    assistant_reply: adviceReply,
    ...(question ? { should_ask_clarification: false, clarification_question: null } : {}),
    next_state: {
      ...next,
      lastAssistantReply: adviceReply,
      ...(question ? { pendingClarification: null, pendingClarificationDetails: null, lastAssistantQuestion: null } : {}),
    },
  };
}

/** Answers without logging anything. The meal being built stays exactly as it was. */
function plainReply(reply: string, state: MealAssistantState): MealAssistantResponse {
  return {
    intent: 'casual_message',
    action: 'casual_reply',
    assistant_reply: reply,
    items: [],
    corrections: [],
    should_lookup_nutrition: false,
    should_save_meal: false,
    should_ask_clarification: false,
    clarification_question: null,
    confidence: 'low',
    meal: { items: state.currentMealItems, totals: sumNutrition(state.currentMealItems), confidence_score: state.confidenceScore },
    next_state: state,
  };
}

export async function POST(request: Request) {
  const run = () => withAiConsent(request, () => handleTurn(request));
  if (!isReplayActive()) return run();
  const usage = { inputTokens: 0, outputTokens: 0, usd: 0, complete: true };
  const response = await replayUsage.run(usage, run);
  response.headers.set('x-mm-replay-usage', JSON.stringify(usage));
  return response;
}

/** The logger calls this when it opens, so a server that just started is ready before the first message is sent. */
export async function GET(request: Request) {
  const limited = await guardRoute(request, 'lookup');
  if (limited) return limited;
  await warmFoodTables();
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}

async function handleTurn(request: Request) {
  const headerRequestId = request.headers.get('x-request-id')?.trim();
  const requestId = headerRequestId && /^[a-zA-Z0-9._:-]{1,128}$/.test(headerRequestId) ? headerRequestId : undefined;
  const startedAt = Date.now();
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

  const parse = () => parseJsonRequest(
    request,
    mealAssistantRequestSchema,
    'That meal update request was incomplete. Please try again.',
    limits.assistantBody,
  );

  try {
    const denied = request.headers.get('x-macromesh-ai-consent') === 'denied';
    // Someone who said no to AI still gets help. The check runs here, and nothing is sent to OpenAI.
    const body = denied ? await parse().catch(() => null) : await parse();
    const urgent = body && messageSafetyReply(body.message);
    if (urgent) return makeResponse(plainReply(urgent, body.state));
    if (denied || !body) {
      await getCurrentUserWithProfile();
      return makeResponse({
        code: 'AI_CONSENT_REQUIRED',
        message: 'Turn on AI meal logging in Profile, or log with food search or Quick Add.',
      });
    }
    const { message: typed, state: echo, context, conversationHistory } = body;
    let state = echo;
    const message = readableMessage(typed);
    if (typed.length > limits.mealText) {
      return makeResponse({ error: 'Keep each food description under 1,000 characters.' }, 413);
    }
    const user = await getCurrentUserWithProfile();
    if (isInstructionOverride(message)) return makeResponse(plainReply('I can help you log a meal. What did you eat?', state));
    const owner = user?.id && process.env.DATABASE_URL && (echo.supportsDrafts || echo.draftId) ? user.id : null;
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
    // None of these needs another's answer, so the reply waits for the slowest one and not for all in turn.
    const [limited, stored, favoriteMeals, recentMeals, learnedFoods] = await Promise.all([
      guardRoute(request, 'ai', 4, user?.id),
      owner ? readDraft(owner, echo).catch(() => null) : null,
      context?.favoriteMeals?.length ? context.favoriteMeals : getFavoriteMeals(user).then(meals => meals.map(toMemoryMeal)),
      context?.recentMeals?.length ? context.recentMeals : getRecentMeals(user).then(meals => meals.map(toMemoryMeal)),
      getLearnedFoods(user?.id),
    ]);
    if (limited) return limited;
    // Bind relative increments to the owner's original draft revision, including thin retries.
    const cardEdit = readCardEdit(message, echo.currentMealItems);
    const scaled = cardEdit?.kind === 'resize' ? [...cardEdit.changes.values()].find((change) => 'factor' in change) : undefined;
    const countEdit = scaled ?? parsePortionCorrection(message);
    const countRequest = stored && echo.draftVersion && countEdit && ('add' in countEdit || 'factor' in countEdit)
      ? createHash('sha256').update(JSON.stringify([echo.draftVersion, message, echo.currentMealItems])).digest('hex') : undefined;
    if (stored && countRequest && stored.payload.countRequest === countRequest) {
      const restored = restoreDraft(echo, stored);
      return makeResponse({
        intent: 'quantity_change', assistant_reply: 'Already updated. Review the amounts before saving.',
        should_lookup_nutrition: false, should_save_meal: false, should_ask_clarification: false,
        clarification_question: null, confidence: 'low', next_state: restored,
        meal: { items: restored.currentMealItems, totals: sumNutrition(restored.currentMealItems), confidence_score: restored.confidenceScore },
      });
    }
    if (countRequest && stored && stored.version !== echo.draftVersion) {
      return makeResponse({ error: 'The meal changed. Check the latest amounts before adding more.' }, 409);
    }
    const draft = stored ? reconcileDraft(echo, stored) : null;
    if (draft) state = restoreDraft(echo, draft);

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
        timeZone: await getRequestTimeZone(),
      },
      userPreferences: context?.nutritionPreferences ?? user?.profile?.aiPreferenceNotes ?? null,
      conversationHistory: (conversationHistory ?? []).slice(-limits.historyMessages)
        .map((entry) => ({ ...entry, text: entry.text.slice(0, limits.mealText) })),
    };
    const priorQuestion = draft?.payload.question;
    const target = priorQuestion?.kind === 'choice' && priorQuestion.options.includes(message.trim()) ? priorQuestion.index : null;
    const original = target == null ? null : state.currentMealItems[target];
    // Resolve a tapped option alone so it cannot append a duplicate or replace a neighbour.
    const loadedMs = Date.now() - startedAt;
    const firstResponse = await runMealAssistant(original ? {
      ...assistantInput, state: mealAssistantStateSchema.parse({ mealType: state.mealType }),
      message: original.quantity === 1 ? message : original.quantity + ' ' + message, conversationHistory: [],
    } : assistantInput, { trace, learnedFoods });
    if (original) {
      const candidate = firstResponse.meal.items.length === 1 ? firstResponse.meal.items[0] : null;
      const replacement = candidate?.quantity === original.quantity ? candidate : null;
      const items = state.currentMealItems.map((item, i) => i === target && replacement ? replacement : item);
      firstResponse.meal = { ...firstResponse.meal, items, totals: sumNutrition(items) };
      firstResponse.next_state = createReadyPendingMeal({ state, items, rawText: null, replace: false });
      firstResponse.assistant_reply = replacement ? 'Updated ' + replacement.food_name + '.' : 'Check the food and portion before saving.';
      firstResponse.should_save_meal = false;
    }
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
        elapsedMs: trace.openaiIntent.durationMs, loadedMs, totalMs: Date.now() - startedAt, outcome: trace.openaiIntent.succeeded ? 'success' : 'failed' });
    }
    const environment = getFoodPipelineEnvironmentStatus();
    // Only the person's own words can allow a large amount: this message and their earlier turns.
    const said = [message, ...(conversationHistory ?? []).filter((entry) => entry.role === 'user').map((entry) => entry.text)].join(', ');
    const before = state.saved ? [] : previousItems(state);
    const finalized = mouthfulsAreGuesses(flagIgnoredCorrection(noteMissingFoods(dropWholeMessageEstimates(finalizeAssistantResponse(applyMealContract(screenAssistantAdvice(response), message), said, message, before), message), message), message, state), typed);
    // Reviewed production fixes for reported wrong foods, live without a deploy.
    const rules = await loadFoodHotfixes();
    const finalizedResponse = alignAssistantTrustCopy(applyHotfixesToAssistant(finalized, rules, said));
    // Answering "which one was it?": remember the food they picked under the words they first used.
    const choicePhrase = draft ? (priorQuestion?.kind === 'choice' ? priorQuestion.phrase : null) : pendingChoicePhrase(state);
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
    const screenedResponse = askAboutUncertainFood(confirmed, message, settledFoods(before, confirmed.meal.items, message));
    if (owner) {
      const next = screenedResponse.next_state;
      const items = next.currentMealItems.length ? next.currentMealItems : next.pendingMeal?.items ?? [];
      const choice = screenedResponse.food_choice;
      const index = items.findIndex(isUncertainIdentity);
      const amount = next.activeQuestion === 'Which food should I change?'
        ? parsePortionCorrection(next.previousUserMessage ?? message) : null;
      const question = amount ? {
        kind: 'count' as const, options: [], index: null,
        phrase: 'add' in amount ? amount.add + ' more' : 'count' in amount ? 'make that ' + amount.count : amount.factor < 1 ? (next.previousUserMessage ?? message).slice(0, 240) : amount.factor === 2 ? 'double it' : 'triple it',
      } : choice ? {
        kind: 'choice' as const, phrase: choice.askedFor, options: choice.options, index: index < 0 ? null : index,
      } : next.pendingClarification ? {
        kind: 'clarification' as const, phrase: next.pendingClarification.slice(0, 240), options: [], index: null,
      } : null;
      const trails = items.map((food, i) => {
        const picked = Boolean(chosen && priorQuestion?.index === i);
        const prior = draft?.payload;
        const hotfix = findHotfix(rules, { name: food.food_name, ids: [food.sourceId, food.providerCandidateId, food.catalog_food_id] },
          [food.userTextSpan, food.original_user_text, food.matched_query, said]);
        return decisionSteps(food, {
          provider: trace.selectedProvider, repaired: repair.added, hotfix: hotfix?.id,
          asked: Boolean(choice && i === index), chosen: picked,
          previous: picked || prior?.items[i]?.food_name === food.food_name ? prior?.trails[i] : undefined,
        });
      });
      delete next.draftItemsEdited;
      delete next.draftId;
      delete next.draftVersion;
      if (!next.saved && screenedResponse.intent !== 'start_new_meal' && next.pendingMeal?.status !== 'discarded') {
        const saved = await writeDraft(owner, draft, {
          items, mealType: next.mealType, question, trails, countRequest, focus: next.countFocus?.index,
        }).catch(() => null);
        if (!saved && countRequest) return makeResponse({ error: 'Could not update this draft. Check the amounts and retry.' }, 409);
        if (saved) Object.assign(next, { draftId: saved.draftId, draftVersion: saved.version });
      } else if (draft) {
        await prisma.mealDraft.deleteMany({ where: { ownerId: owner, draftId: draft.draftId, version: draft.version } });
      }
    }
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

export async function DELETE(request: Request) {
  const limited = await guardRoute(request, 'write');
  if (limited) return limited;
  const user = await getCurrentUserWithProfile();
  const draftId = new URL(request.url).searchParams.get('draftId');
  if (user && draftId && draftId.length <= 64) {
    await prisma.mealDraft.deleteMany({ where: { ownerId: user.id, draftId } });
  }
  return NextResponse.json({ discarded: true });
}
