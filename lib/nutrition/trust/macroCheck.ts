/**
 * Calories must agree with the macros: about 4 kcal per gram of protein and carbs, 9 per gram of fat.
 * One implementation for search, chat, barcode and the sweep graders.
 */
export type MacroRow = { calories: number; protein: number; carbs: number; fat: number; fiber?: number | null };

export function macroKcal(row: Omit<MacroRow, 'calories'>) {
  return 4 * (Number(row.protein) || 0) + 4 * (Number(row.carbs) || 0) + 9 * (Number(row.fat) || 0);
}

/** Total carbohydrate already includes fiber. Use the app's 2 kcal/g estimate for that part. */
export function fiberAdjustedKcal(row: Omit<MacroRow, 'calories'>) {
  return macroKcal(row) - 2 * Math.max(0, Number(row.fiber) || 0);
}

/**
 * Impossible when calories land below 80% of the macros (honest labels with fiber or sugar alcohols
 * sit 15-20% under), or when protein alone exceeds the total. Rows under 40 kcal of macros are skipped.
 * Alcohol adds calories the macros don't show, so only the low side is checked.
 */
export function hasImpossibleMacros(row: MacroRow) {
  const kcal = Number(row.calories) || 0;
  const protein = Number(row.protein) || 0;
  const fromMacros = fiberAdjustedKcal(row);
  if (fromMacros < 40) return false;
  return kcal + 10 < fromMacros * 0.8 || 4 * protein > kcal + 5;
}
