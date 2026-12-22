import { savedEvidence, traceValue, withoutTrace } from '@/lib/mealTrace';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { nutritionVerificationLabels } from '@/lib/nutrition/verification';

type TrustItemLike = Pick<
  ParsedFoodItem,
  'is_trusted' | 'source_type' | 'source_name' | 'food_name' | 'notes' | 'confidence_label' | 'matched_query' | 'review_status' | 'modifier_resolution' | 'used_ai_fallback'
>;

export type ItemTrustPresentation = {
  badgeLabel: string;
  badgeTone: 'verified' | 'branded' | 'generic' | 'estimated';
  sourceLabel: string;
  confidenceLabel: string;
  helperText: string;
  trusted: boolean;
};

function textIncludes(value: string | null | undefined, fragments: string[]) {
  const normalized = value?.toLowerCase() ?? '';
  return fragments.some((fragment) => normalized.includes(fragment));
}

export function isTrustedItem(item: TrustItemLike) {
  const label = item.confidence_label ?? traceValue(item.notes, 'confidence');
  return Boolean(item.is_trusted) && item.source_type !== 'AI_ESTIMATE' && !item.used_ai_fallback
    && label !== 'Needs Review' && label !== 'Estimated' && !requiresReview(item);
}

function requiresReview(item: TrustItemLike) {
  const modifier = item.modifier_resolution ?? traceValue(item.notes, 'modifierResolution');
  return (item.review_status ?? traceValue(item.notes, 'reviewStatus')) === 'required'
    || modifier === 'estimated' || modifier === 'unresolved';
}

export function getItemSourceLabel(item: TrustItemLike) {
  const cleanedSourceName = item.source_name?.replace(/\s*·\s*high-confidence product match/i, '').trim() ?? null;

  if (textIncludes(item.source_name, ['user-provided nutrition label'])) {
    return 'User-provided nutrition label';
  }

  if (textIncludes(item.source_name, ['open food facts'])) {
    return 'Open Food Facts package match';
  }

  if (textIncludes(item.source_name, ['nutritionix'])) {
    return 'Nutritionix';
  }

  if (textIncludes(item.source_name, ['usda'])) {
    return 'USDA FoodData Central';
  }

  if (item.source_type === 'OFFICIAL_RESTAURANT') {
    return 'Official nutrition';
  }

  if (item.source_type === 'GENERIC_REFERENCE') {
    return cleanedSourceName === 'Generic nutrition reference' ? 'Generic reference' : cleanedSourceName || 'Generic reference';
  }

  // These numbers came from built-in typical values or the person, not from an AI model.
  if (textIncludes(item.source_name, ['your calories', 'manual adjustment'])) return 'Entered by you';
  if (textIncludes(item.source_name, ['not looked up'])) return 'Not looked up';
  if (!item.used_ai_fallback && textIncludes(item.source_name, ['fallback', 'household portion', 'macromesh generic', 'adjusted burger'])) {
    return 'Typical values';
  }

  return 'AI estimate';
}

/** The part of an estimate that was guessed, in the words the exit check leaves in the notes. */
function guessedPart(notes: string | null | undefined) {
  if (textIncludes(notes, ['homemade, so the recipe'])) return 'recipe guessed';
  if (textIncludes(notes, ['counted as regular slices'])) return 'regular slices';
  if (textIncludes(notes, ["doesn't say which size"])) return 'size not listed';
  if (textIncludes(notes, ["didn't say how much", 'usda portion:', 'at usda\'s size', 'for the usual size'])) return 'usual size';
  return null;
}

/** One short line for a food row: where the numbers came from, and what was guessed or needs a look. */
export function getItemSourceLine(item: TrustItemLike) {
  const source = getItemSourceLabel(item).replace('USDA FoodData Central', 'USDA');
  if (isTrustedItem(item)) return source;
  if (getItemTrustPresentation(item).confidenceLabel === 'Needs Review') {
    const sentences = withoutTrace(item.notes)?.match(/[^.!?]+[.!?]+/g)?.map((sentence) => sentence.trim()) ?? [];
    return sentences.filter((sentence) => /^(?:check|confirm|pick|change|set)\b/i.test(sentence)).at(-1) ?? 'Check the food and amount before saving.';
  }
  const guess = guessedPart(item.notes);
  return guess ? `${source}, ${guess}` : source;
}

export function getItemTrustPresentation(item: TrustItemLike): ItemTrustPresentation {
  const sourceLabel = getItemSourceLabel(item);

  const storedConfidence = traceValue(item.notes, 'confidence');
  const explicitConfidence = item.confidence_label ?? nutritionVerificationLabels.find((label) => label === storedConfidence);

  if (requiresReview(item) || explicitConfidence === 'Needs Review') {
    return {
      badgeLabel: 'Needs Review', badgeTone: 'estimated', sourceLabel, confidenceLabel: 'Needs Review',
      helperText: 'Check the food, serving and any changes before saving.', trusted: false,
    };
  }

  if (!isTrustedItem(item)) {
    return {
      badgeLabel: explicitConfidence ?? 'Estimated',
      badgeTone: 'estimated',
      sourceLabel,
      confidenceLabel: explicitConfidence ?? 'Estimated',
      helperText: 'Estimated from the best available details. Review only if the portion or product was different.',
      trusted: false,
    };
  }

  if (
    item.source_type === 'OFFICIAL_RESTAURANT' ||
    textIncludes(item.source_name, ['user-provided nutrition label', 'open food facts']) ||
    textIncludes(item.notes, ['barcode match'])
  ) {
    return {
      badgeLabel: 'Verified',
      badgeTone: 'verified',
      sourceLabel,
      confidenceLabel: explicitConfidence ?? 'Verified',
      helperText: 'Matched to structured nutrition data. Adjust only if your serving or product version differed.',
      trusted: true,
    };
  }

  if (textIncludes(item.source_name, ['usda'])) {
    return {
      badgeLabel: 'USDA',
      badgeTone: 'generic',
      sourceLabel,
      confidenceLabel: explicitConfidence ?? 'Matched',
      helperText: 'This came from USDA FoodData Central. Adjust if your portion differed.',
      trusted: true,
    };
  }

  if (textIncludes(item.source_name, ['nutritionix'])) {
    return {
      badgeLabel: 'Branded database',
      badgeTone: 'branded',
      sourceLabel,
      confidenceLabel: explicitConfidence ?? 'Matched',
      helperText: 'This came from a branded food database match. Adjust if your product version differs.',
      trusted: true,
    };
  }

  if (
    item.source_type === 'GENERIC_REFERENCE' &&
    !textIncludes(item.source_name, ['generic nutrition reference'])
  ) {
    return {
      badgeLabel: 'Branded database',
      badgeTone: 'branded',
      sourceLabel,
      confidenceLabel: explicitConfidence ?? 'Matched',
      helperText: 'Closest structured product match. You can adjust it if your exact version differs.',
      trusted: true,
    };
  }

  return {
    badgeLabel: explicitConfidence ?? 'Verified',
    badgeTone: 'generic',
    sourceLabel,
    confidenceLabel: explicitConfidence ?? 'Matched',
    helperText: 'Structured reference match. Portion and recipe differences can still change totals.',
    trusted: true,
  };
}

export function summarizeParsedItems(items: TrustItemLike[]) {
  const trustedCount = items.filter(isTrustedItem).length;
  const estimatedCount = items.length - trustedCount;
  return summarizeTrustCounts(trustedCount, estimatedCount);
}

/** The one way source counts are worded, before and after a meal is saved. */
export function formatSourceCounts(trustedCount: number, estimatedCount: number) {
  if (!estimatedCount) return trustedCount === 1 ? '1 food matched' : `All ${trustedCount} foods matched`;
  if (!trustedCount) return estimatedCount === 1 ? '1 food estimated' : `All ${estimatedCount} foods estimated`;
  return `${trustedCount} matched, ${estimatedCount} estimated`;
}

export function summarizeTrustCounts(trustedCount: number, estimatedCount: number) {
  const totalCount = trustedCount + estimatedCount;
  const coveragePercent = totalCount ? Math.round((trustedCount / totalCount) * 100) : 0;

  return {
    trustedCount,
    estimatedCount,
    totalCount,
    coveragePercent,
    coverageSummary:
      totalCount > 0
        ? formatSourceCounts(trustedCount, estimatedCount)
        : 'No foods logged yet',
    estimatedSummary:
      estimatedCount === 0
        ? 'No estimated items'
        : `${estimatedCount} ${estimatedCount === 1 ? 'food' : 'foods'} estimated`,
  };
}

export function summarizeStoredItems(
  items: Array<{ nutritionSourceType?: 'OFFICIAL_RESTAURANT' | 'GENERIC_REFERENCE' | 'AI_ESTIMATE' | null; notes?: string | null }>
) {
  // The label saved with each food decides, so a food reviewed as Estimated is still counted as estimated later.
  const trustedCount = items.filter((item) => savedEvidence(item.notes, item.nutritionSourceType).is_trusted).length;
  const estimatedCount = items.length - trustedCount;

  return summarizeTrustCounts(trustedCount, estimatedCount);
}

export function getConfidenceCopy(score: number) {
  if (score >= 0.85) {
    return {
      title: 'Verified meal review',
      description: 'Specific details and trusted matches made this meal easier to verify quickly.',
    };
  }

  if (score >= 0.65) {
    return {
      title: 'Solid meal analysis',
      description: 'Most of this meal looks trustworthy, with a little estimation still mixed in.',
    };
  }

  return {
    title: 'More detail would help',
    description: 'A few ingredients or portions are still estimated, so a quick edit may improve accuracy.',
  };
}
