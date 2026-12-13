import { findMissingFoods, loggedItemText, missedFoodParts } from '@/lib/ai/missingFoods';
import type { MealAssistantResponse, MealAssistantState } from '@/lib/ai/mealAssistantSchema';
import { mealAssistantStateSchema } from '@/lib/ai/mealAssistantSchema';
import { buildPendingReviewReply, getActivePendingMeal, syncPendingMealWithCurrentItems } from '@/lib/ai/mealPendingState';
import { sumNutrition } from '@/lib/nutrition';
import { detectBrands } from '@/lib/nutrition/trust/brandLexicon';

/**
 * One bounded repair for a logging reply that left out a food the person listed
 * ("2 eggs, toast and a banana" logged without the banana).
 *
 * The defect is specific (these words named a food no item covers), so the repair is too: the
 * missed words alone are parsed once, in a fresh conversation, and only items that cover a missed
 * part are added. Foods already in the meal are never changed. It stops in one of these states:
 * - `accepted`: every missed food was added;
 * - `partial`: some were added; the reply still names the rest (noteMissingFoods);
 * - `exhausted`: the one attempt added nothing usable, so the meal is unchanged and the reply names what's missing;
 * - `skipped`: nothing was missed, the turn isn't a plain log with a meal to review, or a brand or
 *   restaurant named elsewhere in the message could apply to the missed words.
 */
export type MissedFoodRepairStatus = 'accepted' | 'partial' | 'exhausted' | 'skipped';

export type MissedFoodRepair = {
  status: MissedFoodRepairStatus;
  missed: string[];
  added: string[];
  reason?: string;
};

/** Parses text on its own, with no earlier meal, so a follow-up can't be read as an edit of it. */
export type ParseAlone = (text: string, state: MealAssistantState) => Promise<MealAssistantResponse>;

/** More missed parts than this means the first parse went badly wrong: say so rather than rebuild the meal. */
const MAX_REPAIR_PARTS = 3;

export function freshRepairState(state: MealAssistantState): MealAssistantState {
  return mealAssistantStateSchema.parse({ mealType: state.mealType, userName: state.userName ?? null });
}

function sameItems(a: { food_name: string; calories: number }[], b: { food_name: string; calories: number }[]) {
  return a.length === b.length && a.every((item, index) => item.food_name === b[index]?.food_name && item.calories === b[index]?.calories);
}

export async function repairMissedFoods(
  response: MealAssistantResponse,
  message: string,
  parseAlone: ParseAlone,
): Promise<{ response: MealAssistantResponse; repair: MissedFoodRepair }> {
  const missed = missedFoodParts(response, message);
  const skip = (reason: string) => ({ response, repair: { status: 'skipped' as const, missed, added: [], reason } });
  if (!missed.length) return skip('nothing_missed');
  if (missed.length > MAX_REPAIR_PARTS) return skip('too_many_missed');
  const state = response.next_state;
  // Only a meal under review can take more items, and only when the reply shows that same meal.
  if (!getActivePendingMeal(state) || state.saved || state.editingMealId) return skip('no_pending_review');
  if (!sameItems(response.meal.items, state.currentMealItems)) return skip('meal_state_mismatch');
  // A brand or restaurant named elsewhere in the message ("McDonald's burger and a large fries") would be
  // lost in an isolated parse of "a large fries", which could then add generic fries as a trusted match.
  // Keep the "I missed" note instead of guessing which foods the brand covers.
  const missedText = missed.join(' ');
  const missedBrands = new Set(detectBrands(missedText).map((brand) => brand.canonical));
  if (detectBrands(message).some((brand) => !missedBrands.has(brand.canonical))) return skip('brand_context');

  const exhausted = (reason: string) => ({ response, repair: { status: 'exhausted' as const, missed, added: [], reason } });
  let repaired: MealAssistantResponse;
  try {
    repaired = await parseAlone(missed.join(', '), freshRepairState(state));
  } catch {
    return exhausted('repair_failed');
  }
  if (!repaired?.meal?.items?.length || repaired.next_state?.pendingClarification) return exhausted('repair_found_nothing');

  // Keep only items that cover a missed part: the repair can't add a food nobody named.
  const coveredTexts = response.meal.items.map((item) => loggedItemText(item, message));
  let remaining = missed;
  const added = repaired.meal.items.filter((item) => {
    if (!Number.isFinite(item.calories) || item.calories < 0) return false;
    const text = loggedItemText(item, message);
    const next = findMissingFoods(message, [...coveredTexts, text]);
    if (next.length >= remaining.length) return false;
    coveredTexts.push(text);
    remaining = next;
    return true;
  });
  if (!added.length) return exhausted('repair_covered_nothing');

  const items = [...response.meal.items, ...added];
  const nextState = syncPendingMealWithCurrentItems({ ...state, currentMealItems: items });
  const reply = buildPendingReviewReply({ ...nextState, lastAssistantReply: null }) ?? response.assistant_reply;
  return {
    response: {
      ...response,
      assistant_reply: reply,
      meal: { ...response.meal, items, totals: sumNutrition(items) },
      next_state: { ...nextState, lastAssistantReply: reply },
    },
    repair: { status: remaining.length ? 'partial' : 'accepted', missed, added: added.map((item) => item.food_name) },
  };
}
