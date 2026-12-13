import type { ParsedFoodItem } from '@/lib/ai/types';

// The snapshot records what was confirmed, never the transcript or provider payload.
// Treat client-supplied evidence as diagnostic only, never as a source of trust.
const short = (value?: string | null) => value?.replaceAll('\u0000', '').slice(0, 120) || null;

export function mealDecision(action: 'save' | 'edit', items: ParsedFoodItem[]) {
  return {
    action,
    snapshot: {
      version: 1,
      items: items.map(item => ({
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
