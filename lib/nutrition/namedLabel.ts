import type { ParsedFoodItem } from '@/lib/ai/types';
import { getCatalogFoods, scaleCatalogFood } from '@/lib/nutrition/catalog';
import { readAmount } from '@/lib/nutrition/usdaTable';

const spelled = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const cans = new Map(getCatalogFoods().filter(food => food.servingUnit === 'can').flatMap(food => food.aliases.map(alias => [spelled(alias), food] as const)));

/** The label of a canned drink called by its exact name. */
export function drinkLabel(name: string) {
  return cans.get(spelled(name)) ?? null;
}

/** The package label for a product named with a plain count ("a sprite", "2 cans of coke"). Other sizes aren't on the label. */
export function namedLabelRow(said: string): ParsedFoodItem | null {
  const { amount, name } = readAmount(said.toLowerCase().replace(/^an? (?=\d)/, ''));
  const label = drinkLabel(name);
  if (!label || (amount.size && amount.size !== 'regular') || (amount.unit && !/^(?:cans?|(?:fl )?oz)$/.test(amount.unit)) || !(amount.quantity > 0 && amount.quantity <= 100)) return null;
  // Every canned drink on file is a 12 fl oz can.
  const ounces = amount.unit?.endsWith('oz') ? amount.quantity : null;
  const item = scaleCatalogFood(label, ounces ? ounces / 12 : amount.quantity, label.servingUnit);
  if (ounces) return { ...item, quantity: ounces, unit: 'fl oz', userQuantity: ounces, userUnit: 'fl oz', original_user_text: said, confidence_label: 'Estimated', is_trusted: false,
    notes: `Scaled from the label's 12 fl oz can of ${label.canonicalName}.` };
  // Zero calories stay zero in a can or a cup, so only a sugared drink is an assumption.
  if (amount.unit || !label.calories) return { ...item, original_user_text: said };
  return { ...item, original_user_text: said, confidence_label: 'Estimated', is_trusted: false,
    notes: `Assumed ${item.quantity} ${item.unit}${item.quantity === 1 ? '' : 's'} of ${label.canonicalName}.` };
}

/** "2 cokes" on its own: a stated number of a canned drink. */
export function countedDrinks(text: string) {
  const row = namedLabelRow(text.replace(/[.!]$/, ''));
  return row && (row.quantity > 1 || row.unit !== 'can') ? row : null;
}
