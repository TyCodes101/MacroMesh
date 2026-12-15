import { z } from 'zod';
import { savedFoodItemSchema } from '@/lib/ai/foodItemContract';
import { prisma } from '@/lib/prisma';
import { parsedFoodItemSchema } from '@/lib/ai/types';
import { mealAssistantStateSchema, type MealAssistantState } from '@/lib/ai/mealAssistantSchema';
import { sumNutrition } from '@/lib/nutrition';

// Keep review-time alternates as well as everything the save contract accepts.
const item = savedFoodItemSchema.extend({
  alternates: parsedFoodItemSchema.shape.alternates,
}).refine(food => JSON.stringify(food).length <= 16384);
const question = z.object({
  kind: z.enum(['choice', 'clarification', 'count']), phrase: z.string().max(240),
  options: z.array(z.string().max(100)).max(3), index: z.number().int().nonnegative().nullable(),
});
export const draftPayload = z.object({
  items: z.array(item).max(100), mealType: mealAssistantStateSchema.shape.mealType,
  countRequest: z.string().length(64).optional(),
  question: question.nullable(), focus: z.number().int().nonnegative().optional(),
  trails: z.array(z.array(z.object({ code: z.string().max(24), value: z.string().max(120) })).max(8)),
});
type Payload = z.infer<typeof draftPayload>;
type Draft = { draftId: string; version: number; payload: Payload };

export async function readDraft(ownerId: string, state: MealAssistantState): Promise<Draft | null> {
  const now = new Date();
  await prisma.mealDraft.deleteMany({ where: { ownerId, expiresAt: { lte: now } } });
  if (!state.draftId) return null;
  const row = await prisma.mealDraft.findFirst({ where: {
    ownerId, draftId: state.draftId, version: { gte: state.draftVersion ?? 1 }, expiresAt: { gt: now },
  } });
  if (!row) return null;
  const parsed = draftPayload.safeParse(row.payload);
  return parsed.success ? { draftId: row.draftId, version: row.version, payload: parsed.data } : null;
}

// Array equality preserves order and distinguishes an edited serving from a thin echo.
export function reconcileDraft(state: MealAssistantState, draft: Draft): Draft {
  const { items, question, trails } = draft.payload;
  const echoed = state.currentMealItems.length || state.draftItemsEdited ? state.currentMealItems : state.pendingMeal?.items;
  if (!echoed || (!echoed.length && !state.draftItemsEdited)) return draft;
  const same = (i: number) => {
    const a = items[i], b = echoed[i];
    return a && b && a.food_name === b.food_name && a.unit === b.unit && a.calories === b.calories && a.quantity === b.quantity;
  };
  if (echoed.length === items.length && items.every((_, i) => same(i))) return draft;
  return { ...draft, payload: {
    mealType: state.mealType, items: echoed.map((food, i) => same(i) ? items[i] : food),
    question: question?.index != null && same(question.index) ? question : null,
    trails: echoed.map((_, i) => same(i) ? trails[i] ?? [] : []),
  } };
}

export function restoreDraft(state: MealAssistantState, draft: Draft) {
  const { draftId, version, payload: { mealType, items: current, question, focus } } = draft;
  const pendingClarification = question?.kind === 'clarification' ? question.phrase : null;
  return {
    ...state, draftId, draftItemsEdited: false, draftVersion: version, mealType, currentMealItems: current,
    saved: false, pendingClarification, pendingClarificationDetails: null,
    lastAssistantQuestion: pendingClarification,
    activeQuestion: question?.kind === 'count' ? 'Which food should I change?' : pendingClarification,
    previousIntent: question?.kind === 'count' ? 'meal_review' as const : focus != null ? 'quantity_change' as const : state.previousIntent,
    previousUserMessage: question?.kind === 'count' ? question.phrase : state.previousUserMessage,
    countFocus: focus != null && current[focus] ? { mealId: draftId, version, index: focus, name: current[focus].food_name } : undefined,
    pendingMeal: current.length ? {
      id: draftId, version, status: 'readyForReview' as const, mealType, displayTitle: 'Meal',
      items: current, totals: sumNutrition(current), confidenceScore: state.confidenceScore,
      rawText: null, createdAt: null, updatedAt: null, idempotencyKey: draftId + '-' + version,
    } : null,
  };
}

export async function writeDraft(ownerId: string, previous: Draft | null, input: Payload) {
  const payload = draftPayload.parse(input);
  const expiresAt = new Date(Date.now() + 86400000);
  if (!previous) return prisma.mealDraft.create({
    data: { ownerId, payload, expiresAt }, select: { draftId: true, version: true },
  });
  const { draftId, version } = previous;
  const result = await prisma.mealDraft.updateMany({
    where: { ownerId, draftId, version, expiresAt: { gt: new Date() } },
    data: { payload, expiresAt, version: { increment: 1 } },
  });
  return result.count ? { draftId, version: version + 1 } : null;
}
