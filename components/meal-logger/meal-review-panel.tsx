'use client';

import clsx from 'clsx';
import { BookmarkPlus, CheckCircle2, ChevronDown, PencilLine, Plus, Star, X } from 'lucide-react';

import { ChatBubble } from '@/components/meal-logger/chat-bubbles';
import { TrustBadge } from '@/components/trust-badge';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { getConfidenceCopy, getItemSourceLabel, getItemTrustPresentation, summarizeParsedItems } from '@/lib/trust';

type Totals = { calories: number; protein: number; carbs: number; fat: number };

export type MealReviewPanelProps = {
  items: ParsedFoodItem[];
  totals: Totals;
  trustSummary: ReturnType<typeof summarizeParsedItems>;
  confidence: ReturnType<typeof getConfidenceCopy>;
  memoryCue: string | null;
  estimateMode: 'initial' | 'correction';
  expandedIndex: number | null;
  /** Toggles an item open or closed; with `open` it always opens that item. */
  onToggleExpanded: (index: number, open?: boolean) => void;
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

export function MealReviewPanel({
  items,
  totals,
  trustSummary,
  confidence,
  memoryCue,
  estimateMode,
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
  return (
    <ChatBubble role="assistant">
      <div className="space-y-4">
        <div className="space-y-1">
          <p className="text-sm font-semibold text-slate-900">{estimateMode === 'correction' ? 'Updated meal' : 'What I have so far'}</p>
          <p className="text-sm leading-6 text-slate-700">{memoryCue ? `${memoryCue} ` : ''}Review the estimate, sources, and portions before saving.</p>
        </div>

        <div className="logger-review-panel space-y-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="logger-review-stat">
              <p className="logger-review-stat-label">Calories</p>
              <p className="logger-review-stat-value">{Math.round(totals.calories)}</p>
            </div>
            <div className="logger-review-stat">
              <p className="logger-review-stat-label">Protein</p>
              <p className="logger-review-stat-value">{Math.round(totals.protein)}g</p>
            </div>
            <div className="logger-review-stat">
              <p className="logger-review-stat-label">Carbs</p>
              <p className="logger-review-stat-value">{Math.round(totals.carbs)}g</p>
            </div>
            <div className="logger-review-stat">
              <p className="logger-review-stat-label">Fat</p>
              <p className="logger-review-stat-value">{Math.round(totals.fat)}g</p>
            </div>
          </div>

          <div className="logger-review-trust-strip" aria-label="Review source and verification summary">
            <div className="logger-review-trust-primary">
              <span className="logger-review-trust-dot" aria-hidden="true" />
              <span>Review before save</span>
            </div>
            <span>{trustSummary.totalCount
              ? `${trustSummary.trustedCount} matched · ${trustSummary.estimatedCount} estimated`
              : confidence.description}</span>
          </div>

          <div className="space-y-2">
            {items.map((item, index) => {
              const expanded = expandedIndex === index;
              const trustPresentation = getItemTrustPresentation(item);
              const trusted = trustPresentation.trusted;
              const sourceLabel = getItemSourceLabel(item);

              return (
                <article key={`${item.food_name}-${index}`} className="logger-food-item">
                  <div className="flex items-start justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => onToggleExpanded(index)}
                      className="flex flex-1 items-start justify-between gap-3 text-left"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate text-sm font-semibold text-slate-950">{item.food_name}</p>
                          <TrustBadge trusted={trusted} compact label={trustPresentation.badgeLabel} tone={trustPresentation.badgeTone} />
                        </div>
                        <p className="mt-1 text-xs text-slate-500">{sourceLabel} · tap to edit serving, macros, or source notes</p>
                        <div className="mt-2 flex flex-wrap gap-2 text-[11px] text-slate-500">
                          <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1">{Math.round(item.calories)} cal</span>
                          <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1">P {Math.round(item.protein)}g</span>
                          <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1">{item.quantity} {item.unit}</span>
                        </div>
                      </div>
                      <ChevronDown className={`mt-1 h-4 w-4 shrink-0 text-slate-400 transition ${expanded ? 'rotate-180' : ''}`} />
                    </button>

                    <button
                      type="button"
                      onClick={() => onToggleFavoriteFood(item)}
                      className={clsx(
                        'shrink-0 inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold transition',
                        isFavorited(item)
                          ? 'border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-amber-200 hover:text-amber-700',
                      )}
                      aria-label={isFavorited(item) ? 'Unfavorite' : 'Favorite'}
                    >
                      <Star className={clsx('h-3.5 w-3.5', isFavorited(item) ? 'fill-amber-400 text-amber-600' : 'text-slate-400')} />
                      {isFavorited(item) ? 'Favorited' : 'Favorite'}
                    </button>
                  </div>

                  {expanded ? (
                    <div className="mt-3 grid gap-3 border-t border-slate-100 pt-3">
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                        <label className="space-y-2 text-xs text-slate-500 lg:col-span-2">
                          <span>Food</span>
                          <input value={item.food_name} onChange={(event) => onUpdateItem(index, 'food_name', event.target.value)} className="app-input px-3 py-2 text-sm" />
                        </label>
                        <label className="space-y-2 text-xs text-slate-500">
                          <span>Quantity</span>
                          <input
                            key={item.quantity}
                            type="number"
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
                            className="app-input px-3 py-2 text-sm"
                          />
                        </label>
                        <label className="space-y-2 text-xs text-slate-500">
                          <span>Unit</span>
                          <input value={item.unit} onChange={(event) => onUpdateItem(index, 'unit', event.target.value)} className="app-input px-3 py-2 text-sm" />
                        </label>
                        <div className="rounded-[18px] border border-slate-200 bg-slate-50 px-3 py-3 text-xs text-slate-500">
                          <p className="font-medium text-slate-700">Source</p>
                          <p className="mt-1">{sourceLabel}</p>
                        </div>
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        {[
                          ['calories', 'Calories'],
                          ['protein', 'Protein'],
                          ['carbs', 'Carbs'],
                          ['fat', 'Fat'],
                        ].map(([key, label]) => (
                          <label key={key} className="space-y-2 text-xs text-slate-500">
                            <span>{label}</span>
                            <input
                              type="number"
                              step="0.1"
                              value={item[key as keyof ParsedFoodItem] as number}
                              onChange={(event) => onUpdateItem(index, key as keyof ParsedFoodItem, event.target.value)}
                              className="app-input px-3 py-2 text-sm"
                            />
                          </label>
                        ))}
                      </div>

                      <div className="rounded-[18px] border border-slate-200 bg-white/80 p-3 text-xs leading-5 text-slate-500">
                        <p className="font-medium text-slate-700">{trustPresentation.confidenceLabel}</p>
                        <p className="mt-1">{trustPresentation.helperText}</p>
                        {item.notes ? <p className="mt-2">{item.notes}</p> : null}
                      </div>

                      <div className="flex justify-end">
                        <button type="button" onClick={() => onRemoveItem(index)} className="inline-flex items-center gap-2 rounded-full border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-medium text-rose-700 transition hover:bg-rose-100 active:scale-[0.99]">
                          <X className="h-4 w-4" />
                          Remove item
                        </button>
                      </div>
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={onSave}
            disabled={!canSave}
            className="app-button-primary inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-70"
          >
            <CheckCircle2 className="h-4 w-4" />
            {hasSaved ? 'Saved' : saving ? 'Saving…' : 'Save it'}
          </button>
          <button
            type="button"
            onClick={onSaveTemplate}
            disabled={!items.length}
            className="app-button-secondary inline-flex items-center gap-2 px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-70"
          >
            <BookmarkPlus className="h-4 w-4" />
            Save template
          </button>
          <button
            type="button"
            onClick={() => onToggleExpanded(0, true)}
            className="app-button-secondary inline-flex items-center gap-2 px-4 py-2 text-sm font-medium"
          >
            <PencilLine className="h-4 w-4" />
            Adjust items
          </button>
          <button
            type="button"
            onClick={onAddItem}
            className="app-button-secondary inline-flex items-center gap-2 px-4 py-2 text-sm font-medium"
          >
            <Plus className="h-4 w-4" />
            Add item
          </button>
          <button
            type="button"
            onClick={onSaveFavorite}
            disabled={!canSaveFavorite}
            className="app-button-secondary inline-flex items-center gap-2 px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-70"
          >
            <BookmarkPlus className="h-4 w-4" />
            {favoriteSaving
              ? 'Saving…'
              : sourceReusableMealId
                ? favoriteState === 'dirty'
                  ? 'Update favorite'
                  : 'Favorited'
                : 'Save favorite'}
          </button>
          {sourceReusableMealId ? (
            <button
              type="button"
              onClick={onRemoveFavorite}
              disabled={favoriteSaving}
              className="inline-flex items-center gap-2 rounded-full border border-rose-200 bg-rose-50 px-4 py-2 text-sm font-medium text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-70"
            >
              <Star className="h-4 w-4" />
              {favoriteSaving ? 'Removing…' : 'Remove favorite'}
            </button>
          ) : null}
        </div>

      </div>
    </ChatBubble>
  );
}
