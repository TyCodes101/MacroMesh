import { isLearnedFoodItem } from '@/lib/nutrition/learnedFoods';
import { restaurantMissReason, countMissReason } from '@/lib/nutrition/trust/restaurantIdentity';
import { referenceReason } from '@/lib/nutrition/trust/referenceRanges';
import { statedAmountMissReason } from '@/lib/nutrition/trust/statedAmount';
import { isUncertainIdentity } from '@/lib/ai/foodChoice';
import type { ParsedFoodItem } from '@/lib/ai/types';

// The snapshot records what was confirmed, never the transcript or provider payload.
// Treat client-supplied evidence as diagnostic only, never as a source of trust.
const short = (value?: string | null) => value?.replaceAll('\u0000', '').slice(0, 120) || null;

export function mealDecision(action: 'save' | 'edit', items: ParsedFoodItem[], trails?: Step[][]) {
  return {
    action,
    snapshot: {
      version: trails ? 2 : 1,
      items: items.map((item, i) => ({
        ...(trails ? { steps: trails[i] ?? [] } : {}),
        food: short(item.food_name),
        quantity: item.quantity,
        unit: short(item.unit),
        calories: item.calories,
        source: item.source_type ?? null,
        provider: short(item.provider_used),
        record: short(item.catalog_food_id ?? item.providerCandidateId ?? item.sourceId),
        match: item.match_type ?? null,
        basis: item.nutrition_basis?.type ?? null,
        scale: item.nutrition_basis?.scale_factor ?? null,
        grams: item.normalizedGrams ?? null,
        label: item.confidence_label ?? null,
        review: item.review_status ?? null,
        modifier: item.modifier_resolution ?? null,
        fallback: item.used_ai_fallback ?? null,
        trusted: item.is_trusted ?? null,
      })),
    },
  };
}

type Step = { code: string; value: string };
type Evidence = {
  provider: string | null; repaired: string[]; hotfix?: string;
  asked?: boolean; chosen?: boolean; previous?: Step[];
};

export function decisionSteps(food: ParsedFoodItem, evidence: Evidence) {
  const steps = [...(evidence.previous ?? [])];
  function add(code: string, value: string) {
    if (!steps.some(step => step.code === code && step.value === value)) steps.push({ code, value: value.slice(0, 120) });
  }
  const route = food.catalog_food_id || food.provider_used === 'local-verified-catalog' ? 'catalog' : food.used_ai_fallback || food.source_type === 'AI_ESTIMATE'
    ? 'ai_fallback' : /usda/i.test(food.provider_used ?? evidence.provider ?? '') ? 'usda' : 'provider';
  add('route', route);
  if (isLearnedFoodItem(food)) add('learned', 'user_correction');
  if (evidence.repaired.includes(food.food_name)) add('repair', 'added');
  for (const [reason, value] of [[restaurantMissReason, 'chain_item'], [countMissReason, 'count'],
    [referenceReason, 'category_range'], [statedAmountMissReason, 'stated_amount']]) {
    if (food.notes?.includes(reason)) add('rejected', value);
  }
  if (isUncertainIdentity(food)) add('rejected', 'identity');
  if (evidence.hotfix) add('hotfix', evidence.hotfix);
  if (evidence.asked) add('question', 'identity');
  if (evidence.chosen) add('choice', food.food_name);
  return steps.slice(-8);
}
