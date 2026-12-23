import { getCatalogFoods, getNutritionSourceById, scaleCatalogFood } from '@/lib/nutrition/catalog';
import { normalizeQuantityNotation, parseCount } from '@/lib/nutrition/quantityText';
import { mealDescription } from '@/lib/nutrition/weighedFood';
import { cleanMealFrame } from './mealFraming';

const key = (name: string) => name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const menu = new Map<string, ReturnType<typeof getCatalogFoods>[number] | null>();
for (const row of getCatalogFoods()) {
  if (row.servingQuantity !== 1 || getNutritionSourceById(row.sourceId)?.sourceType !== 'OFFICIAL_RESTAURANT') continue;
  const canonical = key(row.canonicalName);
  const names = new Set([canonical, canonical + (canonical.endsWith('ch') ? 'es' : 's')]);
  for (const name of names) menu.set(name, menu.has(name) ? null : row);
}

const amountStart = String.raw`(?:\d|[¼½¾⅓⅔]|(?:one|two|three|four|five|six|seven|eight|nine|ten|half|a|an)\b)`;
const separator = new RegExp(String.raw`\s*(?:,\s*(?:plus|and)?|[;+\n]|\b(?:and|plus|with|then|alongside|n(?:\s+also)?)\b|\bw/)\s*(?=${amountStart})`, 'gi');
const countAtStart = /^(\d+(?:\.\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?:(?:standard )?(?:orders?|servings?|sides?)\s+of\s+)?(.+)$/i;

/** Split only before an independently stated portion. Keep the original words for evidence. */
export function splitFoodMentionClauses(message: string) {
  return message.split(separator).map(span => span.trim()).filter(Boolean);
}

/** A bare count, or none for one, binds to the complete, unique menu record in its own clause. */
export function exactCountedMenuMention(message: string) {
  if (/[?;,\n+]/.test(message)) return null;
  const text = normalizeQuantityNotation(mealDescription(cleanMealFrame(message, true)))
    .replace(/\s+(?:earlier|lol)$/, '').trim();
  const match = text.match(countAtStart) ?? [text, '1', text];
  const qty = parseCount(match[1]);
  const row = menu.get(key(match[2]));
  if (!row || !Number.isFinite(qty) || qty <= 0 || qty > 20) return null;
  return { ...scaleCatalogFood(row, qty, row.servingUnit),
    original_user_text: message, userTextSpan: message, matched_query: match[2] };
}
