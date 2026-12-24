import { plainAmounts } from '@/lib/ai/messageAmounts';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { spokenServing } from '@/lib/nutrition/spokenServing';
import { readAmount } from '@/lib/nutrition/usdaTable';

export const singularUnit = (unit: string) => unit.replace(/(?<=[^s])s$/, '');

const titled = (name: string) => name.replace(/(^|\s)[a-z]/g, (letter) => letter.toUpperCase());

/** A dish USDA or a label has under everyday words ("beef empanada", "bowl of pho"), at the amount said. Always Estimated. */
export function sourcedDishRow(part: string, message: string): ParsedFoodItem | null {
  const { amount, name } = readAmount(plainAmounts(part.toLowerCase()));
  const bowl = name.match(/^(bowl|plate|order|tub|pack|container|pint)s? of (.+)$/);
  const food = bowl?.[2] ?? name;
  // "Fries" with no number is a serving of them, not one fry.
  const units = bowl ? [bowl[1]!] : amount.unit ? [singularUnit(amount.unit)] : amount.stated ? [''] : /[a-z]{3,}[^s]s$/.test(name) ? ['serving'] : ['serving', ''];
  for (const unit of units) {
    const serving = spokenServing({ name: food, quantity: amount.quantity, unit, modifiers: amount.size ? [`size: ${amount.size}`] : [] });
    if (!serving || !(serving.calories > 0)) continue;
    const { grams, sourceName, sourceId, note, ...nutrition } = serving;
    const usda = sourceName === 'USDA FoodData Central';
    const omelet = !unit && /^eggs? omelet/i.test(name);
    return {
      food_name: omelet ? `${amount.quantity} ${titled(food)}` : titled(food),
      quantity: omelet ? 1 : amount.quantity,
      unit: unit || 'piece',
      ...nutrition,
      notes: note,
      is_trusted: false,
      source_type: 'GENERIC_REFERENCE',
      source_name: sourceName,
      confidence_label: 'Estimated',
      match_type: 'ai_estimate',
      matched_query: food,
      original_user_text: message,
      userTextSpan: part,
      provider_used: usda ? 'usda-fdc' : null,
      used_ai_fallback: false,
      catalog_food_id: null,
      providerCandidateId: usda ? `usda:${sourceId}` : null,
      sourceId,
      normalizedGrams: grams,
      confidence: 0.6,
    };
  }
  return null;
}
