import { normalizeParsedMealResponse } from '@/lib/ai/normalize';
import { weighedFood } from '@/lib/nutrition/weighedFood';
import { portionReference } from '@/lib/nutrition/portionReference';
import { normalizeQuantityUnit } from '@/lib/nutrition/quantityText';
import type { NormalizedFoodQuery, NutritionLookupProvider } from '@/lib/nutrition/types';
import { findUsdaRow, matchUsdaTable, readAmount, type UsdaTableMatch } from '@/lib/nutrition/usdaTable';

const round = (value: number, places = 1) => Math.round(value * 10 ** places) / 10 ** places;

// Move a single trailing weight into lookup position only for an exact USDA name.
export function measuredLookupText(text: string) {
  if (!/\d\s*(?:kg|g|grams?|oz|ounces?|lbs?|pounds?)$/i.test(text.trim())) return text;
  const part = weighedFood(text);
  if (!part || !findUsdaRow(part.name)) return text;
  return [part.quantity, part.unit, part.name].join(' ');
}

/** "Cheeseburger, NFS" -> "Cheeseburger"; "Egg, whole, cooked, NS as to cooking method" -> "Egg, whole, cooked". */
export function usdaDisplayName(description: string) {
  return description.replace(/,\s*(?:nfs|ns as to [^,]+)(?=,|$)/gi, '').trim();
}

function stateNote(match: UsdaTableMatch) {
  return match.stateMatters ? ` (${(match.unsaid ?? []).filter(word => word === 'raw' || word === 'cooked').join(', ')})` : '';
}

const MEASURED_UNIT = /^(?:g|grams?|kg|oz|ounces?|lbs?|pounds?|ml|l|liters?|fl oz|cups?|tbsp|tsp)$/i;

// Chat already uses SR Legacy for explicitly prepared foods with a known
// measure. Its cup weights and nutrient panels must travel together.
export function preparedReference(text: string) {
  if (/[?+,;]|\b(?:and|with|plus)\b/i.test(text)
      || !/\b(?:raw|cooked|boiled|steamed|roasted|baked|fried|dried)\b/i.test(text)) return null;
  const weight = weighedFood(text);
  const { name, amount } = readAmount(text);
  const quantity = weight?.quantity ?? amount.quantity;
  const unit = weight?.unit ?? normalizeQuantityUnit(amount.unit);
  if (!unit || !MEASURED_UNIT.test(unit) || !amount.stated || amount.size) return null;
  const reference = portionReference([quantity, unit, name].join(' '));
  if (!reference || reference.food_name.toLowerCase() !== name || reference.quantity !== quantity
      || reference.unit !== unit || !reference.source_name?.startsWith('USDA FoodData Central SR Legacy ')) return null;
  return { ...reference, original_user_text: text, userTextSpan: text };
}

export function usdaTableItem(match: UsdaTableMatch, rawText: string, spokenName: string) {
  const { row, grams } = match;
  const scale = grams / 100;
  const [calories, protein, fat, carbs, fiber, sugar, sodium] = row.p;
  const dataset = row.t === 'F' ? 'FNDDS 2021-2023' : 'SR Legacy';
  // USDA gives the food's nutrients exactly. The amount is exact only when the person measured it
  // (weight or a kitchen measure). A count, a size word or no amount uses USDA's size for an item,
  // and USDA's own datasets disagree on those ("medium" baked potato is 173 g in SR, 285 g in FNDDS).
  const measured = !match.typicalAmount && MEASURED_UNIT.test(match.unit);
  const amountNote = match.typicalAmount
    ? `No amount was given, so this uses USDA's typical amount (${round(grams, 0)} g). Change it if you had more or less.`
    : `USDA portion: ${match.portionText}, ${round(grams, 0)} g total.`;
  return {
    // The person's own words: the table only matched because they name this USDA row exactly.
    // A state USDA assumed ("raw", "cooked") is shown, since it changes the numbers.
    food_name: spokenName
      ? `${spokenName[0]!.toUpperCase()}${spokenName.slice(1)}${stateNote(match)}`
      : usdaDisplayName(row.n),
    quantity: match.quantity,
    unit: match.unit,
    calories: Math.round(calories * scale),
    protein: round(protein * scale),
    carbs: round(carbs * scale),
    fat: round(fat * scale),
    fiber: round(fiber * scale),
    sugar: round(sugar * scale),
    sodium: Math.round(sodium * scale),
    notes: `${measured ? 'Matched using' : 'Food from'} USDA FoodData Central (${dataset}) FDC ${row.f}: ${usdaDisplayName(row.n)}. ${amountNote}`,
    is_trusted: measured,
    source_type: 'GENERIC_REFERENCE' as const,
    source_name: 'USDA FoodData Central',
    confidence_label: measured ? 'Matched' as const : 'Estimated' as const,
    matched_query: usdaDisplayName(row.n),
    original_user_text: rawText,
    provider_used: 'usda-fdc',
    used_ai_fallback: false,
    catalog_food_id: null,
    providerCandidateId: `usda:${row.f}`,
    sourceId: String(row.f),
    normalizedGrams: round(grams),
    review_status: null,
  };
}

/**
 * The bundled USDA table, ahead of the live USDA search. It answers only when a spoken name
 * maps to exactly one USDA row and USDA describes the amount; everything else falls through.
 */
/** A USDA table item for a food the app already named, at the amount it already has. */
export function usdaTableItemFor(name: string, amountText: string, rawText: string) {
  const match = matchUsdaTable(name, amountText);
  return match ? usdaTableItem(match, rawText, findUsdaRow(readAmount(name).name)?.f === match.row.f ? readAmount(name).name : '') : null;
}

/** True when the bundled table answers this lookup, so the live USDA search adds nothing. */
export function usdaTableAnswers(text: string, normalizedQuery: NormalizedFoodQuery) {
  return !normalizedQuery.brandHint && !normalizedQuery.requestedModifiers.length
    && Boolean(matchUsdaTable(text, normalizedQuery.rawText || text));
}

export const usdaTableProvider: NutritionLookupProvider = {
  id: 'usda-table',
  capabilities: { search: true, barcode: false, details: false, suggest: false },
  getStatus: () => ({ configured: true }),
  lookup({ text, mealType, normalizedQuery }) {
    if (normalizedQuery.brandHint || normalizedQuery.requestedModifiers.length) return null;
    const asked = normalizedQuery.rawText || text;
    const match = matchUsdaTable(text, asked);
    if (!match) return null;
    // Show the person's words only when they name this same row; otherwise USDA's name.
    const spoken = readAmount(asked).name;
    const spokenName = findUsdaRow(spoken)?.f === match.row.f ? spoken : '';
    return normalizeParsedMealResponse({
      needs_clarification: false,
      clarifying_question: null,
      meal_type: mealType,
      confidence_score: 0.86,
      items: [preparedReference(asked) ?? usdaTableItem(match, asked, spokenName)],
    });
  },
  searchCandidates(context) {
    const response = this.lookup(context) as ReturnType<typeof normalizeParsedMealResponse> | null;
    return response ? [response] : [];
  },
};
