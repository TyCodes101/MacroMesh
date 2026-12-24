'use client';

import { useRef, useState, type CSSProperties, type Ref } from 'react';
import clsx from 'clsx';
import { BookmarkPlus, Check, ChevronDown, Minus, MoreHorizontal, Plus, Star, X } from 'lucide-react';

import { AnimatedNumber } from '@/components/animated-number';
import { FoodIcon } from '@/components/food-icon';
import { NumberInput } from '@/components/number-input';
import { TrustBadge } from '@/components/trust-badge';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { formatShortDay } from '@/lib/calendar-day';
import { creditsFor } from '@/lib/food-data-credits';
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
  /** Set when the meal was entered on an earlier day, which is where it is saved. */
  saveDay?: string | null;
  /** Calories left today before this meal. Null when that number would mislead, such as while editing a saved meal. */
  remainingCalories?: number | null;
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

/** The same steps as the iPhone app. */
function servingStep(quantity: number, unit: string) {
  if (/^(?:g|grams?|ml|milliliters?)$/i.test(unit.trim())) return quantity <= 10 ? 1 : 10;
  return quantity < 1 ? 0.25 : 0.5;
}

/** The amount in the stepper. A new amount slides in from the side it came from. */
function AmountText({ quantity, text }: { quantity: number; text: string }) {
  const [last, setLast] = useState({ quantity, move: '' });
  if (last.quantity !== quantity) {
    setLast({ quantity, move: quantity > last.quantity ? 'amount-more' : 'amount-less' });
  }

  return <span key={quantity} className={clsx('amount-text', last.move)}>{text}</span>;
}

export function MealReviewPanel({
  ref,
  items,
  totals,
  trustSummary,
  estimateMode,
  editing,
  saveDay = null,
  remainingCalories = null,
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
  const [removedFood, setRemovedFood] = useState('');
  const headingRef = useRef<HTMLHeadingElement>(null);
  const favoriteLabel = favoriteSaving
    ? 'Saving…'
    : !sourceReusableMealId
      ? 'Save as favorite'
      : favoriteState === 'dirty'
        ? 'Update favorite'
        : 'Saved as favorite';

  const leftAfter = remainingCalories === null || hasSaved || editing ? null : Math.round(remainingCalories - totals.calories);

  return (
    <section ref={ref} className="review-card" aria-labelledby="review-heading">
      <h2 ref={headingRef} id="review-heading" tabIndex={-1} className="mm-title outline-none">
        {hasSaved ? 'Saved meal' : estimateMode === 'correction' ? 'Updated. Does this look right?' : 'Does this look right?'}
      </h2>
      <p className="mb-4 mt-1 mm-secondary" role="group" aria-label="Review source and verification summary">
        {trustSummary.coverageSummary}
      </p>
      <p role="status" className="sr-only">{removedFood ? `${removedFood} removed` : ''}</p>

      <ul>
        {items.map((item, index) => {
          const expanded = expandedIndex === index;
          const trust = getItemTrustPresentation(item);
          const favorited = isFavorited(item);
          const sourceLine = getItemSourceLine(item);
          const step = servingStep(item.quantity, item.unit);
          const changeQuantity = (change: number) => onUpdateItem(index, 'quantity', Math.round((item.quantity + change) * 100) / 100);

          return (
            <li key={index} className="review-food" style={{ '--i': Math.min(index, 8) } as CSSProperties}>
              <button type="button" onClick={() => onToggleExpanded(index)} aria-expanded={expanded} className="review-food-row">
                <FoodIcon name={item.food_name} size={40} />
                <span className="min-w-0 flex-1">
                  <span className="block text-[1.0625rem] font-medium leading-snug text-slate-950">{item.food_name}</span>
                  <span className="block text-sm mm-secondary">
                    <TrustBadge trusted={trust.trusted} label={trust.confidenceLabel} tone={trust.badgeTone} />{hasSaved ? null : <>{sourceLine.endsWith('.') ? '. ' : ', '}<span>{sourceLine}</span></>}
                  </span>
                </span>
                <span className={clsx('mm-numeric shrink-0 text-[1.0625rem]', trust.trusted ? 'font-medium text-slate-950' : 'mm-secondary')}>
                  {trust.trusted ? '' : <><span className="sr-only">About </span><span aria-hidden="true">~</span></>}{Math.round(item.calories)}
                  <span className="sr-only"> calories</span>
                </span>
                <ChevronDown className={clsx('h-4 w-4 shrink-0 transition-transform mm-tertiary', expanded && 'rotate-180')} aria-hidden="true" />
              </button>
              <div className="review-stepper" role="group" aria-label={`Amount of ${item.food_name}`}>
                <button type="button" aria-label={`Less ${item.food_name}`} disabled={item.quantity <= step} onClick={() => changeQuantity(-step)}>
                  <Minus className="h-5 w-5" aria-hidden="true" />
                </button>
                <span aria-live="polite"><AmountText quantity={item.quantity} text={formatFoodAmount(item.quantity, item.unit)} /></span>
                <button type="button" aria-label={`More ${item.food_name}`} onClick={() => changeQuantity(step)}>
                  <Plus className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>

              {expanded ? (
                <div className="review-food-details grid gap-4 pb-4 pt-3">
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
                        <NumberInput
                          value={item[key]}
                          onChange={(value) => onUpdateItem(index, key, value)}
                          className="app-input px-3"
                        />
                      </label>
                    ))}
                  </div>
                  {/* The row above already names the source, except where it says what to check instead. */}
                  {item.notes || trust.confidenceLabel === 'Needs Review' ? (
                    <div className="text-[0.8125rem] leading-5 mm-secondary">
                      {trust.confidenceLabel === 'Needs Review' ? <p>Source: {getItemSourceLabel(item)}</p> : null}
                      {item.notes ? <p>{item.notes}</p> : null}
                    </div>
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => onToggleFavoriteFood(item)}
                      aria-pressed={favorited}
                      className="app-button-secondary inline-flex items-center gap-2 px-4 text-sm font-medium"
                    >
                      <Star className={clsx('h-4 w-4', favorited && 'fill-current')} aria-hidden="true" />
                      {favorited ? 'Remove from favorites' : 'Add to favorites'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRemovedFood(item.food_name);
                        // The button goes away with its food, so the keyboard continues from the top of the meal.
                        headingRef.current?.focus({ preventScroll: true });
                        onRemoveItem(index);
                      }}
                      className="app-button-secondary inline-flex items-center gap-2 px-4 text-sm font-medium text-rose-700">
                      <X className="h-4 w-4" aria-hidden="true" />
                      Remove food
                    </button>
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {creditsFor(items).map((credit) => (
        <p key={credit.href}><a className="mm-link text-[0.8125rem]" href={credit.href} target="_blank" rel="noreferrer">{credit.text}</a></p>
      ))}

      <div className="flex items-center justify-between border-t py-1" style={{ borderColor: 'var(--separator)' }}>
        <button type="button" onClick={onAddItem} className="mm-link gap-2 text-[0.9375rem]">
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add food
        </button>
        <button
          type="button"
          onClick={() => setMoreOpen((current) => !current)}
          aria-expanded={moreOpen}
          className="inline-flex min-h-11 items-center gap-2 rounded-[10px] text-[0.9375rem] font-medium text-slate-700"
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
          More
        </button>
      </div>
      {moreOpen ? (
        <div className="pb-2">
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

      <div className="review-summary">
        {unsentText && !hasSaved ? (
          <p role="status" className="mb-3 rounded-2xl px-4 py-3 text-sm" style={{ background: 'var(--estimated-surface)' }}>
            Not in this meal yet: “{unsentText}”. Send it first to include it.
          </p>
        ) : null}
        <div className="mm-numeric flex flex-wrap items-baseline justify-between gap-x-4">
          <p className="text-xl font-bold"><AnimatedNumber value={Math.round(totals.calories)} /> calories</p>
          {leftAfter === null ? null : (
            <p className="text-[0.9375rem] mm-secondary">
              {leftAfter < 0 ? `${Math.abs(leftAfter).toLocaleString('en-US')} over after` : `${leftAfter.toLocaleString('en-US')} left after`}
            </p>
          )}
        </div>
        <p className="mm-numeric mt-0.5 text-[0.9375rem] mm-secondary">
          {Math.round(totals.protein)} g protein, {Math.round(totals.carbs)} g carbs, {Math.round(totals.fat)} g fat
        </p>
        <button
          type="button"
          onClick={onSave}
          disabled={!canSave}
          className={clsx(
            'app-button-primary mt-3 flex min-h-[3.25rem] w-full items-center justify-center gap-2 text-[1.0625rem] font-semibold disabled:cursor-not-allowed',
            hasSaved ? 'review-saved' : 'disabled:opacity-60',
          )}
        >
          {hasSaved ? <Check className="h-5 w-5" strokeWidth={3} aria-hidden="true" /> : null}
          {hasSaved ? 'Saved' : saving ? 'Saving…' : editing ? 'Save changes' : saveDay ? `Save to ${formatShortDay(saveDay)}` : 'Save meal'}
        </button>
      </div>
    </section>
  );
}
