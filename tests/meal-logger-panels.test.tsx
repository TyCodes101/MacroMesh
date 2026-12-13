import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { BarcodeEntryPanel, LoggerSessionStrip, NutritionLabelPanel } from '@/components/meal-logger/entry-panels';
import { defaultNutritionLabelDraft } from '@/components/meal-logger/logger-helpers';
import { MealReviewPanel, type MealReviewPanelProps } from '@/components/meal-logger/meal-review-panel';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { getConfidenceCopy, summarizeParsedItems } from '@/lib/trust';

function buildItem(overrides?: Partial<ParsedFoodItem>): ParsedFoodItem {
  return {
    food_name: 'Chipotle chicken bowl',
    quantity: 1,
    unit: 'bowl',
    calories: 980,
    protein: 68,
    carbs: 74,
    fat: 34,
    fiber: 10,
    sugar: 4,
    sodium: 1760,
    notes: 'Matched to a trusted Chipotle-style bowl estimate.',
    is_trusted: true,
    source_type: 'OFFICIAL_RESTAURANT',
    source_name: 'Chipotle official nutrition',
    confidence_label: 'Verified',
    matched_query: null,
    original_user_text: null,
    provider_used: null,
    used_ai_fallback: false,
    catalog_food_id: 'chipotle_bowl_double_chicken',
    ...overrides,
  };
}

function renderReview(overrides?: Partial<MealReviewPanelProps>) {
  const items = overrides?.items ?? [buildItem(), buildItem({ food_name: 'Fairlife shake', calories: 150, protein: 30, carbs: 4, fat: 2.5 })];
  const props: MealReviewPanelProps = {
    items,
    totals: { calories: 1130, protein: 98, carbs: 78, fat: 36.5 },
    trustSummary: summarizeParsedItems(items),
    confidence: getConfidenceCopy(0.9),
    memoryCue: null,
    estimateMode: 'initial',
    expandedIndex: null,
    onToggleExpanded: vi.fn(),
    isFavorited: () => false,
    onToggleFavoriteFood: vi.fn(),
    onUpdateItem: vi.fn(),
    onRemoveItem: vi.fn(),
    onSave: vi.fn(),
    canSave: true,
    saving: false,
    hasSaved: false,
    onSaveTemplate: vi.fn(),
    onAddItem: vi.fn(),
    onSaveFavorite: vi.fn(),
    canSaveFavorite: true,
    favoriteSaving: false,
    favoriteState: 'idle',
    sourceReusableMealId: null,
    onRemoveFavorite: vi.fn(),
    ...overrides,
  };
  render(<MealReviewPanel {...props} />);
  return props;
}

describe('logger session strip', () => {
  it('shows each snapshot label, value and detail', () => {
    render(
      <LoggerSessionStrip
        items={[
          { label: 'Calories left', value: '1200', detail: 'of 2200' },
          { label: 'Meals today', value: '2', detail: 'logged' },
        ]}
      />,
    );

    expect(screen.getByLabelText('Today snapshot')).toBeInTheDocument();
    expect(screen.getByText('Calories left')).toBeInTheDocument();
    expect(screen.getByText('1200')).toBeInTheDocument();
    expect(screen.getByText('Meals today')).toBeInTheDocument();
  });
});

describe('barcode entry panel', () => {
  it('keeps only digits and looks up on Enter or the button', () => {
    const onChange = vi.fn();
    const onLookup = vi.fn();
    const onCancel = vi.fn();
    render(<BarcodeEntryPanel value="0123" onChange={onChange} onLookup={onLookup} onCancel={onCancel} canLookup loading={false} />);

    fireEvent.change(screen.getByLabelText('Barcode digits'), { target: { value: '01-23 a45' } });
    expect(onChange).toHaveBeenCalledWith('012345');

    fireEvent.keyDown(screen.getByLabelText('Barcode digits'), { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Use barcode' }));
    expect(onLookup).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('disables lookup until the barcode can be used', () => {
    render(<BarcodeEntryPanel value="01" onChange={vi.fn()} onLookup={vi.fn()} onCancel={vi.fn()} canLookup={false} loading={false} />);

    expect(screen.getByRole('button', { name: 'Use barcode' })).toBeDisabled();
  });
});

describe('nutrition label panel', () => {
  it('passes each field change through with its key', () => {
    const onFieldChange = vi.fn();
    render(
      <NutritionLabelPanel
        draft={defaultNutritionLabelDraft()}
        onFieldChange={onFieldChange}
        onUse={vi.fn()}
        onCancel={vi.fn()}
        loading={false}
        isOnline
      />,
    );

    fireEvent.change(screen.getByLabelText('Product name'), { target: { value: 'Core Power' } });
    fireEvent.change(screen.getByLabelText('Calories'), { target: { value: '170' } });
    fireEvent.change(screen.getByLabelText('Sodium (mg)'), { target: { value: '230' } });

    expect(onFieldChange).toHaveBeenCalledWith('name', 'Core Power');
    expect(onFieldChange).toHaveBeenCalledWith('calories', '170');
    expect(onFieldChange).toHaveBeenCalledWith('sodium', '230');
  });

  it('blocks Use label while offline', () => {
    render(
      <NutritionLabelPanel draft={defaultNutritionLabelDraft()} onFieldChange={vi.fn()} onUse={vi.fn()} onCancel={vi.fn()} loading={false} isOnline={false} />,
    );

    expect(screen.getByRole('button', { name: 'Use label' })).toBeDisabled();
  });
});

describe('meal review panel', () => {
  it('shows rounded totals, every item and the review headline', () => {
    renderReview();

    expect(screen.getByText('What I have so far')).toBeInTheDocument();
    expect(screen.getByText('1130')).toBeInTheDocument();
    expect(screen.getByText('98g')).toBeInTheDocument();
    expect(screen.getByText('37g')).toBeInTheDocument();
    expect(screen.getByText('Chipotle chicken bowl')).toBeInTheDocument();
    expect(screen.getByText('Fairlife shake')).toBeInTheDocument();
    expect(screen.getByLabelText('Review source and verification summary')).toBeInTheDocument();
  });

  it('labels a correction as an updated meal and keeps the memory cue', () => {
    renderReview({ estimateMode: 'correction', memoryCue: 'Using your usual oat milk.' });

    expect(screen.getByText('Updated meal')).toBeInTheDocument();
    expect(screen.getByText(/Using your usual oat milk\. Review the estimate/)).toBeInTheDocument();
  });

  it('shows source counts when most foods are estimated, regardless of the confidence score', () => {
    const items = [
      buildItem(),
      buildItem({ food_name: 'Peanut butter', is_trusted: false, source_type: 'AI_ESTIMATE' }),
      buildItem({ food_name: 'Blueberries', is_trusted: false, source_type: 'AI_ESTIMATE' }),
    ];
    renderReview({ items });

    expect(screen.getByText('1 matched · 2 estimated')).toBeInTheDocument();
    expect(screen.queryByText(/Most of this meal looks trustworthy/)).not.toBeInTheDocument();
  });

  it('toggles an item open, and Adjust items always opens the first one', () => {
    const props = renderReview();

    fireEvent.click(screen.getByText('Fairlife shake'));
    expect(props.onToggleExpanded).toHaveBeenCalledWith(1);

    fireEvent.click(screen.getByRole('button', { name: /adjust items/i }));
    expect(props.onToggleExpanded).toHaveBeenCalledWith(0, true);
  });

  it('edits and removes the expanded item', () => {
    const props = renderReview({ expandedIndex: 0 });

    fireEvent.change(screen.getByDisplayValue('Chipotle chicken bowl'), { target: { value: 'Half bowl' } });
    expect(props.onUpdateItem).toHaveBeenCalledWith(0, 'food_name', 'Half bowl');

    fireEvent.change(screen.getByDisplayValue('980'), { target: { value: '490' } });
    expect(props.onUpdateItem).toHaveBeenCalledWith(0, 'calories', '490');

    fireEvent.click(screen.getByRole('button', { name: /remove item/i }));
    expect(props.onRemoveItem).toHaveBeenCalledWith(0);
  });

  it('wires save, template, add item and favorite actions', () => {
    const props = renderReview();

    fireEvent.click(screen.getByRole('button', { name: /save it/i }));
    fireEvent.click(screen.getByRole('button', { name: /save template/i }));
    fireEvent.click(screen.getByRole('button', { name: /add item/i }));
    fireEvent.click(screen.getByRole('button', { name: /save favorite/i }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Favorite' })[0]);

    expect(props.onSave).toHaveBeenCalledTimes(1);
    expect(props.onSaveTemplate).toHaveBeenCalledTimes(1);
    expect(props.onAddItem).toHaveBeenCalledTimes(1);
    expect(props.onSaveFavorite).toHaveBeenCalledTimes(1);
    expect(props.onToggleFavoriteFood).toHaveBeenCalledWith(props.items[0]);
  });

  it('shows Saved and blocks saving again once the draft is saved', () => {
    renderReview({ hasSaved: true, canSave: false });

    expect(screen.getByRole('button', { name: /saved/i })).toBeDisabled();
  });

  it('offers Update favorite and Remove favorite for an edited favorite', () => {
    const props = renderReview({ sourceReusableMealId: 'fav_1', favoriteState: 'dirty' });

    expect(screen.getByRole('button', { name: /update favorite/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /remove favorite/i }));
    expect(props.onRemoveFavorite).toHaveBeenCalledTimes(1);
  });
});
