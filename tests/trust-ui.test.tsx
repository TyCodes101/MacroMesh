import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { TrustBadge } from '@/components/trust-badge';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { getItemSourceLabel, getItemTrustPresentation, summarizeParsedItems } from '@/lib/trust';

describe('trust ui helpers', () => {
  it('returns human-friendly source labels', () => {
    expect(getItemSourceLabel({
      food_name: 'Chipotle chicken',
      quantity: 1,
      unit: 'serving',
      calories: 180,
      protein: 32,
      carbs: 1,
      fat: 7,
      fiber: 0,
      sugar: 0,
      sodium: 310,
      is_trusted: true,
      source_type: 'OFFICIAL_RESTAURANT',
      source_name: 'Chipotle official nutrition',
      notes: 'Matched to official menu nutrition.',
      catalog_food_id: 'chipotle_chicken',
    } as ParsedFoodItem)).toBe('Official nutrition');

    expect(getItemSourceLabel({
      food_name: 'Hash browns',
      quantity: 1,
      unit: 'serving',
      calories: 180,
      protein: 2,
      carbs: 24,
      fat: 8,
      fiber: 2,
      sugar: 0,
      sodium: 320,
      is_trusted: false,
      source_type: 'AI_ESTIMATE',
      source_name: 'Fallback estimate',
      notes: 'Estimated fallback for unmatched side item',
      catalog_food_id: null,
    } as ParsedFoodItem)).toBe('AI estimate');
  });

  it('returns richer review presentation for branded matches', () => {
    const presentation = getItemTrustPresentation({
      food_name: 'Fairlife Core Power Elite 42g Protein Shake',
      quantity: 1,
      unit: 'bottle',
      calories: 230,
      protein: 42,
      carbs: 8,
      fat: 3.5,
      fiber: 1,
      sugar: 7,
      sodium: 260,
      is_trusted: true,
      source_type: 'GENERIC_REFERENCE',
      source_name: 'Core Power nutrition reference · high-confidence product match',
      notes: 'Estimated as Fairlife Core Power Elite 42g Protein Shake. Adjust if needed.',
      catalog_food_id: 'corepower_elite_42g',
    } as ParsedFoodItem);

    expect(presentation.badgeLabel).toBe('Branded database');
    expect(presentation.confidenceLabel).toBe('Matched');
  });

  it('keeps the saved match label when a draft has no structured confidence label', () => {
    const item = {
      food_name: 'Rice cakes',
      source_type: 'GENERIC_REFERENCE',
      source_name: 'Generic nutrition reference',
      is_trusted: true,
      notes: 'Matched to a generic nutrition reference.\n\nTrace: input=2 rice cakes | confidence=Matched',
    } as const;

    expect(getItemTrustPresentation(item)).toMatchObject({ badgeLabel: 'Matched', confidenceLabel: 'Matched' });
    expect(getItemTrustPresentation({ ...item, confidence_label: 'Needs Review' }).badgeLabel).toBe('Needs Review');
  });

  it('summarizes verified versus estimated coverage in calm language', () => {
    const summary = summarizeParsedItems([
      {
        food_name: 'Large egg',
        quantity: 3,
        unit: 'egg',
        calories: 210,
        protein: 18,
        carbs: 1.8,
        fat: 15,
        fiber: 0,
        sugar: 0.6,
        sodium: 210,
        is_trusted: true,
        source_type: 'GENERIC_REFERENCE',
        source_name: 'Generic nutrition reference',
        catalog_food_id: 'generic_large_egg',
      } as ParsedFoodItem,
      {
        food_name: 'Toast',
        quantity: 2,
        unit: 'slice',
        calories: 180,
        protein: 6,
        carbs: 34,
        fat: 2,
        fiber: 2,
        sugar: 2,
        sodium: 320,
        is_trusted: true,
        source_type: 'GENERIC_REFERENCE',
        source_name: 'Generic nutrition reference',
        catalog_food_id: 'generic_bread',
      } as ParsedFoodItem,
      {
        food_name: 'Hash browns',
        quantity: 1,
        unit: 'serving',
        calories: 180,
        protein: 2,
        carbs: 24,
        fat: 8,
        fiber: 2,
        sugar: 0,
        sodium: 320,
        is_trusted: false,
        source_type: 'AI_ESTIMATE',
        source_name: 'Fallback estimate',
        catalog_food_id: null,
      } as ParsedFoodItem,
    ]);

    expect(summary.trustedCount).toBe(2);
    expect(summary.estimatedCount).toBe(1);
    expect(summary.coverageSummary).toBe('2 of 3 foods matched structured sources');
    expect(summary.estimatedSummary).toBe('1 food estimated');
  });
});

describe('TrustBadge', () => {
  it('renders a verified badge for trusted foods', () => {
    render(<TrustBadge trusted />);
    expect(screen.getByText('Verified')).toBeInTheDocument();
  });

  it('renders an estimated badge for estimated foods', () => {
    render(<TrustBadge trusted={false} />);
    expect(screen.getByText('Estimated')).toBeInTheDocument();
  });

  it('renders custom badge copy when provided', () => {
    render(<TrustBadge trusted compact label="Branded database" tone="branded" />);
    expect(screen.getByText('Branded database')).toBeInTheDocument();
  });
});
