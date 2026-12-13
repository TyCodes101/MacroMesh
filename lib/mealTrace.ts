import { foodMatchTypes, modifierResolutions, reviewStatuses, type ParsedFoodItem } from '@/lib/ai/types';
import { normalizeNutritionVerificationLabel } from '@/lib/nutrition/verification';

// Older clients returned the entire stored note on edit, stacking multiple snapshots.
// Read one complete snapshot so absent fields cannot leak across revisions.
const traceLine = /^Trace: (?:input|matched|provider|candidate|confidence|modifiers|modifierResolution|reviewStatus|aiFallback|matchType|trusted)=[^\r\n]*/gm;

export function currentTrace(notes?: string | null) {
  return notes?.match(traceLine)?.at(-1)?.slice('Trace: '.length) ?? '';
}

export function withoutTrace(notes?: string | null) {
  return notes?.replace(traceLine, '').trim() || null;
}

export function traceValue(notes: string | null | undefined, key: string) {
  const part = currentTrace(notes).split(' | ').find(field => field.startsWith(key + '='));
  return part?.slice(key.length + 1).trim() || null;
}

export function savedEvidence(notes: string | null | undefined, source: ParsedFoodItem['source_type'], trusted = true) {
  const fields = new Map(currentTrace(notes).split(' | ').map(field => {
    const split = field.indexOf('=');
    return [field.slice(0, split), field.slice(split + 1).trim()];
  }));
  const review = reviewStatuses.find(value => value === fields.get('reviewStatus')) ?? null;
  const modifier = modifierResolutions.find(value => value === fields.get('modifierResolution')) ?? null;
  const fallback = fields.get('aiFallback');
  const allowed = Boolean(trusted && source && source !== 'AI_ESTIMATE' && review !== 'required'
    && modifier !== 'estimated' && modifier !== 'unresolved' && fields.get('trusted') !== 'no' && fallback !== 'yes');
  const label = normalizeNutritionVerificationLabel(fields.get('confidence'), { source_type: source, is_trusted: allowed });
  return {
    is_trusted: allowed && label !== 'Needs Review' && label !== 'Estimated',
    confidence_label: label,
    match_type: foodMatchTypes.find(value => value === fields.get('matchType')) ?? null,
    provider_used: fields.get('provider') ?? null,
    providerCandidateId: fields.get('candidate') ?? null,
    requested_modifiers: fields.get('modifiers')?.split(';').map(value => value.trim()).filter(Boolean) ?? [],
    modifier_resolution: modifier,
    review_status: review,
    used_ai_fallback: fallback ? fallback === 'yes' : null,
    original_user_text: fields.get('input') ?? null,
    matched_query: fields.get('matched') ?? null,
  };
}
