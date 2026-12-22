'use client';

import { useState, type Ref } from 'react';
import clsx from 'clsx';
import { BookmarkPlus, ChevronDown, MoreHorizontal, Plus, Star, X } from 'lucide-react';

import { TrustBadge } from '@/components/trust-badge';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { formatFoodAmount } from '@/lib/food-amount';
import { getItemSourceLabel, getItemSourceLine, getItemTrustPresentation, summarizeParsedItems } from '@/lib/trust';

type Totals = { calories: number; protein: number; carbs: number; fat: number };

export type MealReviewPanelProps = {
  ref?: Ref<HTMLElement>;
  items: ParsedFoodItem[];
  totals: Totals;
  trustSummary: ReturnType<typeof summarizeParsedItems>;
  estimateMode: 'initial' | 'correction';
  editing: boolean;
  /** Text still in the box, so the person knows it is not part of what they are about to save. */
  unsentText: string;
  expandedIndex: number | null;
  onToggleExpanded: (index: number) => void;
  isFavorited: (item: ParsedFoodItem) => boolean;
  onToggleFavoriteFood: (item: ParsedFoodItem) => void;
  onUpdateItem: (index: number, key: keyof ParsedFoodItem, value: string | number | null) => void;
  onRemoveItem: (index: number) => void;
  onSave: () => void;
  canSave: boolean;
  saving: boolean;
  hasSaved: boolean;
  onSaveTemplate: () => void;
  onAddItem: () => void;
  onSaveFavorite: () => void;
  canSaveFavorite: boolean;
  favoriteSaving: boolean;
  favoriteState: 'idle' | 'saved' | 'dirty';
  sourceReusableMealId: string | null;
  onRemoveFavorite: () => void;
};

const macroFields = [
  ['calories', 'Calories'],
  ['protein', 'Protein (g)'],
  ['carbs', 'Carbs (g)'],
  ['fat', 'Fat (g)'],
] as const;

export function MealReviewPanel({
  ref,
  items,
  totals,
  trustSummary,
  estimateMode,
  editing,
  unsentText,
  expandedIndex,
  onToggleExpanded,
  isFavorited,
  onToggleFavoriteFood,
  onUpdateItem,
  onRemoveItem,
  onSave,
  canSave,
  saving,
  hasSaved,
  onSaveTemplate,
  onAddItem,
  onSaveFavorite,
  canSaveFavorite,
  favoriteSaving,
  favoriteState,
  sourceReusableMealId,
  onRemoveFavorite,
}: MealReviewPanelProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const favoriteLabel = favoriteSaving
    ? 'Saving…'
    : !sourceReusableMealId
      ? 'Save as favorite'
      : favoriteState === 'dirty'
        ? 'Update favorite'
        : 'Saved as favorite';

  return (
    <section ref={ref} className="review-card" aria-labelledby="review-heading">
      <div className="review-summary">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 id="review-heading" className="text-[0.8125rem] font-medium mm-secondary">
              {hasSaved ? 'Saved meal' : estimateMode === 'correction' ? 'Updated meal' : 'Check your meal'}
            </h2>
            <p className="mm-numeric text-[1.75rem] font-bold leading-tight text-slate-950">
              {Math.round(totals.calories)} <span className="text-base font-semibold">cal</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onSave}
            disabled={!canSave}
            className="app-button-primary shrink-0 px-5 text-[0.9375rem] font-semibold disabled:cursor-not-allowed disabled:opacity-70"
          >
            {hasSaved ? 'Saved' : saving ? 'Saving…' : editing ? 'Save changes' : 'Save meal'}
          </button>
        </div>
        <p className="mm-numeric mt-1 flex flex-wrap gap-x-4 text-sm font-medium text-slate-700">
          <span>Protein {Math.round(totals.protein)}g</span>
          <span>Carbs {Math.round(totals.carbs)}g</span>
          <span>Fat {Math.round(totals.fat)}g</span>
        </p>
        <p className="mt-1 text-[0.8125rem] mm-secondary" role="group" aria-label="Review source and verification summary">
          {trustSummary.coverageSummary}
        </p>
        {unsentText && !hasSaved ? (
          <p role="status" className="mt-3 rounded-[10px] px-3 py-2 text-sm text-slate-900" style={{ background: 'var(--estimated-surface)' }}>
            Not in this meal yet: “{unsentText}”. Send it first to include it.
          </p>
        ) : null}
      </div>

      <ul>
        {items.map((item, index) => {
          const expanded = expandedIndex === index;
          const trust = getItemTrustPresentation(item);
          const favorited = isFavorited(item);

          return (
            <li key={index} className="review-food">
              <button type="button" onClick={() => onToggleExpanded(index)} aria-expanded={expanded} className="review-food-row">
                <span className="min-w-0 flex-1">
                  <span className="block text-[0.9375rem] font-semibold leading-5 text-slate-950">{item.food_name}</span>
                  <span className="mm-numeric mt-0.5 block text-sm mm-secondary">{formatFoodAmount(item.quantity, item.unit)}</span>
                  <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem] mm-secondary">
                    <TrustBadge trusted={trust.trusted} label={trust.confidenceLabel} tone={trust.badgeTone} />
                    <span>{getItemSourceLine(item)}</span>
                  </span>
                </span>
                <span className="mm-numeric shrink-0 text-[0.9375rem] font-semibold text-slate-950">{Math.round(item.calories)} cal</span>
                <ChevronDown className={clsx('mt-0.5 h-4 w-4 shrink-0 transition-transform mm-tertiary', expanded && 'rotate-180')} aria-hidden="true" />
              </button>

              {expanded ? (
                <div className="grid gap-4 px-4 pb-4 pt-1">
                  <label className="grid gap-1.5 text-[0.8125rem] mm-secondary">
                    <span>Food</span>
                    <input value={item.food_name} onChange={(event) => onUpdateItem(index, 'food_name', event.target.value)} className="app-input px-3" />
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="grid gap-1.5 text-[0.8125rem] mm-secondary">
                      <span>Quantity</span>
                      <input
                        key={item.quantity}
                        type="number"
                        inputMode="decimal"
                        step="0.1"
                        defaultValue={item.quantity}
                        onBlur={({ currentTarget }) => {
                          const quantity = currentTarget.valueAsNumber;
                          if (!Number.isFinite(quantity) || quantity <= 0) {
                            currentTarget.value = String(item.quantity);
                            return;
                          }
                          onUpdateItem(index, 'quantity', quantity);
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') event.currentTarget.blur();
                        }}
                        className="app-input px-3"
                      />
                    </label>
                    <label className="grid gap-1.5 text-[0.8125rem] mm-secondary">
                      <span>Unit</span>
                      <input value={item.unit} onChange={(event) => onUpdateItem(index, 'unit', event.target.value)} className="app-input px-3" />
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {macroFields.map(([key, label]) => (
                      <label key={key} className="grid gap-1.5 text-[0.8125rem] mm-secondary">
                        <span>{label}</span>
                        <input
                          type="number"
                          inputMode="decimal"
                          step="0.1"
                          value={item[key]}
                          onChange={(event) => onUpdateItem(index, key, event.target.value)}
                          className="app-input px-3"
                        />
                      </label>
                    ))}
                  </div>
                  <div className="text-[0.8125rem] leading-5 mm-secondary">
                    <p>
                      <span className="font-medium text-slate-700">Source: {getItemSourceLabel(item)}.</span> {trust.helperText}
                    </p>
                    {item.notes ? <p className="mt-1.5">{item.notes}</p> : null}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => onToggleFavoriteFood(item)}
                      aria-label={favorited ? 'Unfavorite' : 'Favorite'}
                      className="app-button-secondary inline-flex items-center gap-2 px-4 text-sm font-medium"
                    >
                      <Star className={clsx('h-4 w-4', favorited && 'fill-current')} style={{ color: 'var(--estimated)' }} aria-hidden="true" />
                      {favorited ? 'Favorite food' : 'Add to favorite foods'}
                    </button>
                    <button type="button" onClick={() => onRemoveItem(index)} className="app-button-secondary inline-flex items-center gap-2 px-4 text-sm font-medium text-rose-700">
                      <X className="h-4 w-4" aria-hidden="true" />
                      Remove item
                    </button>
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      <div className="flex items-center justify-between p-2">
        <button type="button" onClick={onAddItem} className="mm-link gap-2 px-3 text-sm">
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add item
        </button>
        <button
          type="button"
          onClick={() => setMoreOpen((current) => !current)}
          aria-expanded={moreOpen}
          className="inline-flex min-h-11 items-center gap-2 rounded-[10px] px-3 text-sm font-medium text-slate-700"
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          More
        </button>
      </div>
      {moreOpen ? (
        <div className="border-t p-2" style={{ borderColor: 'var(--separator)' }}>
          <button type="button" onClick={onSaveFavorite} disabled={!canSaveFavorite} className="review-more-item">
            <Star className="h-4 w-4" aria-hidden="true" />
            {favoriteLabel}
          </button>
          <button type="button" onClick={onSaveTemplate} className="review-more-item">
            <BookmarkPlus className="h-4 w-4" aria-hidden="true" />
            Save as template
          </button>
          {sourceReusableMealId ? (
            <button type="button" onClick={onRemoveFavorite} disabled={favoriteSaving} className="review-more-item">
              <X className="h-4 w-4" aria-hidden="true" />
              {favoriteSaving ? 'Removing…' : 'Remove favorite'}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
