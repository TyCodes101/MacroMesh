import { pieceLimit, piecesPerServing } from '../countSanity';
import type { MealIrItem } from '@/lib/nutrition/ir/mealIr';

/**
 * The one place a logged amount is computed for a matched record: record × amount, with the size,
 * count, unit, fraction and whole-item fields the person stated. Nothing here guesses a number; a
 * missing size row or unit portion falls back to the AI's grams and says so (Estimated).
 */
export type Nutrition = { kcal: number; proteinG: number; carbsG: number; fatG: number; fiberG?: number; sugarG?: number; sodiumMg?: number };

export type AmountRecord = {
  kind: 'restaurant' | 'package' | 'generic';
  /** Nutrition for one serving as the record defines it (`servingGrams` / `servingVolumeMl` / per-unit). */
  perServing?: Nutrition & { servingGrams?: number | null; servingVolumeMl?: number | null; servingUnit?: string | null; servingQty?: number | null };
  /** Nutrition per 100 g, when the record has it (USDA generic rows). */
  per100g?: Nutrition;
  /** Household portions the record itself publishes ("1 cup" = 158 g, "1 slice" = 107 g). */
  portions?: Array<{ unit: string; grams: number }>;
  /** Restaurant rows by size word, each with its own published numbers. */
  sizeRows?: Partial<Record<string, Nutrition & { grams?: number | null }>>;
  /** The chain's documented default size, when the person didn't state one. */
  defaultSize?: string | null;
  /** Grams of the whole item the person can name ("a large pizza", "a watermelon"). */
  wholeItemGrams?: number | null;
  /** Units per whole item ("8 slices" in a large pizza) when the record is per unit. */
  unitsPerWhole?: number | null;
  servingsPerContainer?: number | null;
};

export type AmountResult = {
  nutrition: Nutrition;
  grams: number | null;
  /** Record servings eaten (1.67 for 20 fl oz of a 12 fl oz label). */
  servings: number | null;
  method: 'size_row' | 'label_count' | 'label_ratio' | 'portion' | 'weight' | 'whole_item' | 'default_serving' | 'llm_grams';
  estimated: boolean;
  reason: string | null;
};

const gramsPerUnit: Record<string, number> = { g: 1, kg: 1000, oz: 28.3495, lb: 453.592 };
const mlPerUnit: Record<string, number> = { ml: 1, l: 1000, 'fl oz': 29.5735, cup: 236.588, tbsp: 14.787, tsp: 4.929 };

function scaleNutrition(base: Nutrition, factor: number): Nutrition {
  const r1 = (value: number) => Math.round(value * factor * 10) / 10;
  return {
    kcal: Math.round(base.kcal * factor),
    proteinG: r1(base.proteinG),
    carbsG: r1(base.carbsG),
    fatG: r1(base.fatG),
    ...(base.fiberG !== undefined ? { fiberG: r1(base.fiberG) } : {}),
    ...(base.sugarG !== undefined ? { sugarG: r1(base.sugarG) } : {}),
    ...(base.sodiumMg !== undefined ? { sodiumMg: Math.round(base.sodiumMg * factor) } : {}),
  };
}

function unitMatches(portionUnit: string, unit: string) {
  const a = portionUnit.toLowerCase().replace(/s$/, '');
  const b = unit.toLowerCase().replace(/s$/, '');
  return a === b || a.startsWith(`${b} `) || a.endsWith(` ${b}`);
}

/** The fraction and count of the whole item the person named. */
function multiplier(ir: MealIrItem) {
  const fraction = ir.fraction?.value ?? 1;
  return fraction > 0 && fraction <= 1 ? fraction : 1;
}

function fromGrams(record: AmountRecord, grams: number): Nutrition | null {
  if (record.per100g) return scaleNutrition(record.per100g, grams / 100);
  const serving = record.perServing;
  if (serving?.servingGrams) return scaleNutrition(serving, grams / serving.servingGrams);
  return null;
}

export function computeAmount(ir: MealIrItem, record: AmountRecord): AmountResult {
  const fraction = multiplier(ir);
  const count = ir.count?.value ?? null;
  const amount = ir.amount?.value ?? null;
  const size = ir.size?.value ?? null;

  // 1. Restaurant item with a size row.
  if (record.kind === 'restaurant' && record.sizeRows && Object.keys(record.sizeRows).length) {
    const wanted = size ?? record.defaultSize ?? null;
    const row = wanted ? record.sizeRows[wanted] : undefined;
    if (row) {
      const factor = (count && count > 0 && count <= 24 ? count : 1) * fraction;
      return {
        nutrition: scaleNutrition(row, factor),
        grams: row.grams ? Math.round(row.grams * factor) : null,
        servings: factor,
        method: 'size_row',
        estimated: false,
        reason: size ? null : `Logged as a ${wanted}, the usual size. Say the size if it was different.`,
      };
    }
    if (size) {
      return llmFallback(ir, record, `No published ${size} size for this item, so the amount is estimated.`);
    }
  }

  // Whole item named with a fraction or "by myself" / "the whole": scale the whole item.
  if ((ir.wholeItem?.value || ir.fraction) && record.wholeItemGrams && !amount) {
    const grams = record.wholeItemGrams * fraction * (count && count > 1 ? count : 1);
    const nutrition = fromGrams(record, grams);
    if (nutrition) return { nutrition, grams: Math.round(grams), servings: null, method: 'whole_item', estimated: false, reason: null };
  }
  if ((ir.wholeItem?.value || ir.fraction) && record.unitsPerWhole && record.perServing && !amount) {
    const factor = record.unitsPerWhole * fraction * (count && count > 1 ? count : 1);
    return {
      nutrition: scaleNutrition(record.perServing, factor),
      grams: record.perServing.servingGrams ? Math.round(record.perServing.servingGrams * factor) : null,
      servings: factor,
      method: 'whole_item',
      estimated: false,
      reason: null,
    };
  }

  if (amount) {
    // 4. Weight units: grams straight onto the record.
    if (gramsPerUnit[amount.unit]) {
      const grams = amount.qty * gramsPerUnit[amount.unit]! * fraction;
      const nutrition = fromGrams(record, grams);
      if (nutrition) {
        return { nutrition, grams: Math.round(grams), servings: record.perServing?.servingGrams ? grams / record.perServing.servingGrams : null, method: 'weight', estimated: false, reason: null };
      }
    }
    // 2. Package with a label volume: stated volume ÷ label volume.
    if (mlPerUnit[amount.unit] && record.perServing?.servingVolumeMl) {
      const servings = (amount.qty * mlPerUnit[amount.unit]! * fraction) / record.perServing.servingVolumeMl;
      return {
        nutrition: scaleNutrition(record.perServing, servings),
        grams: record.perServing.servingGrams ? Math.round(record.perServing.servingGrams * servings) : null,
        servings: Math.round(servings * 100) / 100,
        method: 'label_ratio',
        estimated: false,
        reason: null,
      };
    }
    // 3. Household unit: the record's own portion for that unit.
    const portion = record.portions?.find((entry) => unitMatches(entry.unit, amount.unit));
    if (portion) {
      const grams = portion.grams * amount.qty * fraction;
      const nutrition = fromGrams(record, grams);
      if (nutrition) return { nutrition, grams: Math.round(grams), servings: null, method: 'portion', estimated: false, reason: null };
    }
    // Count units that match the label's own unit ("2 slices" of a per-slice label).
    if (record.perServing && record.perServing.servingUnit && unitMatches(record.perServing.servingUnit, amount.unit)) {
      const factor = (amount.qty / (record.perServing.servingQty || 1)) * fraction;
      return labelCount(record, factor);
    }
    if (gramsPerUnit[amount.unit] || mlPerUnit[amount.unit] || record.portions?.length) {
      return llmFallback(ir, record, `This record has no ${amount.unit} measure, so the amount is estimated.`);
    }
  }

  // 2. Package / per-unit label: count × serving.
  if (record.perServing) {
    const label = record.perServing;
    const each = piecesPerServing(label.servingQty, label.servingUnit);
    const counted = count ?? (amount && piecesPerServing(1, amount.unit) ? amount.qty : null);
    const explicitPack = /\b(?:packs?|servings?|orders?|bags?|boxes?)\b/i.test(ir.text);
    if (counted && !explicitPack && pieceLimit(ir.food?.value ?? ir.text)) {
      if (each) return labelCount(record, counted * fraction / each);
      if (label.servingUnit && /\b(?:serving|order|bag|pack)s?\b/i.test(label.servingUnit)) {
        return { ...labelCount(record, 1), estimated: true, reason: 'Assumed one serving. Check how many pieces it contains.' };
      }
    }
    const factor = (count && count > 0 ? count : 1) * fraction;
    return { ...labelCount(record, factor), method: count ? 'label_count' : 'default_serving' };
  }
  if (record.per100g && record.portions?.length) {
    const grams = record.portions[0]!.grams * (count && count > 0 ? count : 1) * fraction;
    return { nutrition: scaleNutrition(record.per100g, grams / 100), grams: Math.round(grams), servings: null, method: 'portion', estimated: false, reason: null };
  }
  return llmFallback(ir, record, 'No serving size on this record, so the amount is estimated.');
}

function labelCount(record: AmountRecord, factor: number): AmountResult {
  const serving = record.perServing!;
  return {
    nutrition: scaleNutrition(serving, factor),
    grams: serving.servingGrams ? Math.round(serving.servingGrams * factor) : null,
    servings: Math.round(factor * 100) / 100,
    method: 'label_count',
    estimated: false,
    reason: null,
  };
}

function llmFallback(ir: MealIrItem, record: AmountRecord, reason: string): AmountResult {
  const grams = ir.llmPortion?.grams ?? null;
  const nutrition = grams ? fromGrams(record, grams * multiplier(ir)) : null;
  if (nutrition && grams) {
    return { nutrition, grams: Math.round(grams * multiplier(ir)), servings: null, method: 'llm_grams', estimated: true, reason };
  }
  const base = record.perServing ?? (record.per100g ? record.per100g : null);
  return {
    nutrition: base ? scaleNutrition(base, multiplier(ir)) : { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 },
    grams: record.perServing?.servingGrams ?? (record.per100g ? 100 : null),
    servings: record.perServing ? multiplier(ir) : null,
    method: 'default_serving',
    estimated: true,
    reason,
  };
}
