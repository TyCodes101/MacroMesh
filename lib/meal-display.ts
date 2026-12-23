import type { ParsedFoodItem } from '@/lib/ai/types';

// Only our own smoke-test labels. A person who types "test meal" or "seed data bar" must still see what they saved.
const fixturePatterns = [
  /\bprod[\s_-]+live[\s_-]+smoke\b/i,
  /^qa[\s_-].*\b(?:regression|fixture|smoke)\b/i,
  /\b(?:test|seed(?:ed)?)[\s_-]*fixture\b/i,
];

const sentenceStarters = new Set(['a', 'an', 'the']);
const lowerCaseWords = new Set(['and', 'or', 'with', 'from', 'of', 'in']);
const brandOverrides: Array<[RegExp, string]> = [
  [/\bmcdonalds\b/gi, "McDonald's"],
  [/\bmcdouble\b/gi, 'McDouble'],
  [/\bwendys\b/gi, "Wendy's"],
  [/\bchipotle\b/gi, 'Chipotle'],
  [/\bfairlife\b/gi, 'Fairlife'],
  [/\busda\b/gi, 'USDA'],
  [/\bnfs\b/g, 'NFS'],
];

function normalizeWhitespace(value: string) {
  return value.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function titleCaseWord(word: string, index: number) {
  const lower = word.toLowerCase();
  if (index > 0 && lowerCaseWords.has(lower)) return lower;
  if (sentenceStarters.has(lower)) return index === 0 ? lower[0]?.toUpperCase() + lower.slice(1) : lower;
  // USDA and McDonald's already carry their own capitals.
  if (/^[A-Z]{2,}$/.test(word) || /^[A-Z][a-z]+[A-Z][a-z]/.test(word)) return word;
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export function polishMealText(value: string | null | undefined) {
  const normalized = normalizeWhitespace(value ?? '');
  if (!normalized) return '';

  let polished = normalized
    .split(' ')
    .map(titleCaseWord)
    .join(' ')
    .replace(/\b(\d+(?:\.\d+)?)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)\b/g, (_match, amount: string, name: string) => `${amount} ${name.toLowerCase()}`);

  for (const [pattern, replacement] of brandOverrides) {
    polished = polished.replace(pattern, replacement);
  }

  polished = polished
    .replace(/\b1\s+burger\s+(McDouble)\b/g, '$1')
    .replace(/\b(\d+(?:\.\d+)?)\s+large\s+egg\b/gi, (_match, amount: string) => `${amount} large ${amount === '1' ? 'egg' : 'eggs'}`);

  return polished.replace(/\s+,/g, ',').trim();
}

export function formatFoodItemForDisplay(item: Pick<ParsedFoodItem, 'food_name' | 'quantity' | 'unit'>) {
  const name = polishMealText(item.food_name);
  const quantity = Number.isFinite(item.quantity) ? item.quantity : null;
  const unit = item.unit?.trim().toLowerCase() ?? '';

  if (!quantity || quantity === 1) {
    return unit && !name.toLowerCase().includes(unit) ? `${polishMealText(unit)} ${name}` : name;
  }

  const formattedQuantity = Number.isInteger(quantity) ? `${quantity}` : `${Number(quantity.toFixed(1))}`;
  const pluralUnit = unit && quantity !== 1 && !unit.endsWith('s') && !/^(?:ml|l|fl oz|tbsp|tsp|kg|lb|mg)$/.test(unit) ? `${unit}s` : unit;

  const lowerName = name.toLowerCase();
  const compactMetric = unit && /^(g|mg|oz|ml)$/.test(unit) ? `${formattedQuantity}${unit}` : null;

  if (pluralUnit && lowerName.includes(unit)) {
    const pluralizedName = name.replace(new RegExp(`\\b${unit}\\b`, 'i'), pluralUnit).toLowerCase();
    return compactMetric ? `${compactMetric} ${name}` : `${formattedQuantity} ${pluralizedName}`;
  }

  if (pluralUnit) {
    return compactMetric ? `${compactMetric} ${name}` : `${formattedQuantity} ${pluralUnit} ${name}`;
  }

  return `${formattedQuantity} ${name}`;
}

/** What the barcode and label forms send. Nobody typed it, so the meal is named after its foods. */
const packageEntryText = /^(?:packaged food barcode \d+|.* nutrition label(?:, \d+ calories)?(?:, [\d.]+g protein)?$)/i;

export function formatMealTitleForDisplay(rawText: string | null | undefined, items?: Array<Pick<ParsedFoodItem, 'food_name' | 'quantity' | 'unit'>>) {
  const raw = normalizeWhitespace(rawText ?? '');
  if (raw && !isFixtureMealText(raw) && !(items?.length && packageEntryText.test(raw))) {
    return polishMealText(raw);
  }

  const itemSummary = items?.map(formatFoodItemForDisplay).filter(Boolean).join(', ');
  return itemSummary || 'Saved meal';
}

export function isFixtureMealText(value: string | null | undefined) {
  const normalized = normalizeWhitespace(value ?? '');
  return normalized ? fixturePatterns.some((pattern) => pattern.test(normalized)) : false;
}

export function isFixtureMealRecord(record: { rawText?: string | null; items?: Array<{ foodName?: string | null; food_name?: string | null }> }) {
  if (isFixtureMealText(record.rawText)) return true;
  return Boolean(record.items?.some((item) => isFixtureMealText(item.foodName ?? item.food_name ?? '')));
}
