'use client';

import { ChatBubble } from '@/components/meal-logger/chat-bubbles';
import type { NutritionLabelDraft } from '@/components/meal-logger/logger-helpers';

export type LoggerSnapshotItem = {
  label: string;
  value: string;
  detail: string;
};

export function LoggerSessionStrip({ items }: { items: LoggerSnapshotItem[] }) {
  return (
    <div className="logger-session-strip" aria-label="Today snapshot">
      {items.map((item) => (
        <div key={item.label} className="logger-session-pill">
          <p className="logger-session-label">{item.label}</p>
          <p className="logger-session-value">{item.value}</p>
        </div>
      ))}
    </div>
  );
}

export function BarcodeEntryPanel({
  value,
  onChange,
  onLookup,
  onCancel,
  canLookup,
  loading,
}: {
  value: string;
  onChange: (digits: string) => void;
  onLookup: () => void;
  onCancel: () => void;
  canLookup: boolean;
  loading: boolean;
}) {
  return (
    <ChatBubble role="assistant" wide>
      <div className="chat-inline-tool-panel space-y-3">
        <div>
          <p className="text-sm font-semibold text-slate-950">Barcode lookup</p>
          <p className="mt-1 text-sm leading-6 mm-secondary">Type the digits under the barcode and I’ll check the packaged-food match first.</p>
        </div>

        <label className="grid gap-1.5 text-[0.8125rem] mm-secondary">
          <span>Barcode digits</span>
          <input
            aria-label="Barcode digits"
            inputMode="numeric"
            value={value}
            onChange={(event) => onChange(event.target.value.replace(/[^\d]/g, ''))}
            placeholder="012345678905"
            className="app-input px-3"
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                onLookup();
              }
            }}
          />
        </label>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onLookup} disabled={!canLookup} className="app-button-primary inline-flex items-center gap-2 px-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-70">
            {loading ? 'Looking up…' : 'Use barcode'}
          </button>
          <button type="button" onClick={onCancel} className="app-button-secondary inline-flex items-center gap-2 px-4 text-sm font-medium">
            Cancel
          </button>
        </div>
      </div>
    </ChatBubble>
  );
}

export function NutritionLabelPanel({
  draft,
  onFieldChange,
  onUse,
  onCancel,
  loading,
  isOnline,
}: {
  draft: NutritionLabelDraft;
  onFieldChange: (field: keyof NutritionLabelDraft, value: string) => void;
  onUse: () => void;
  onCancel: () => void;
  loading: boolean;
  isOnline: boolean;
}) {
  return (
    <ChatBubble role="assistant" wide>
      <div className="chat-inline-tool-panel space-y-3">
        <div>
          <p className="text-sm font-semibold text-slate-950">Nutrition label</p>
          <p className="mt-1 text-sm leading-6 mm-secondary">Good for shakes, bars, and packaged meals. Calories are required, the rest are optional.</p>
        </div>

        <div className="chat-inline-tool-grid">
          <label className="grid gap-1.5 text-[0.8125rem] mm-secondary md:col-span-2">
            <span>Product name</span>
            <input
              aria-label="Product name"
              value={draft.name}
              onChange={(event) => onFieldChange('name', event.target.value)}
              placeholder="Fairlife Core Power Elite"
              className="app-input px-3"
            />
          </label>
          <label className="grid gap-1.5 text-[0.8125rem] mm-secondary">
            <span>Serving amount</span>
            <input
              aria-label="Serving amount"
              inputMode="decimal"
              value={draft.servingQuantity}
              onChange={(event) => onFieldChange('servingQuantity', event.target.value)}
              className="app-input px-3"
            />
          </label>
          <label className="grid gap-1.5 text-[0.8125rem] mm-secondary">
            <span>Serving unit</span>
            <input
              aria-label="Serving unit"
              value={draft.servingUnit}
              onChange={(event) => onFieldChange('servingUnit', event.target.value)}
              placeholder="bottle"
              className="app-input px-3"
            />
          </label>
          {[
            ['calories', 'Calories'],
            ['protein', 'Protein (g)'],
            ['carbs', 'Carbs (g)'],
            ['fat', 'Fat (g)'],
            ['fiber', 'Fiber (g)'],
            ['sugar', 'Sugar (g)'],
            ['sodium', 'Sodium (mg)'],
          ].map(([field, label]) => (
            <label key={field} className="grid gap-1.5 text-[0.8125rem] mm-secondary">
              <span>{label}</span>
              <input
                aria-label={label}
                inputMode="decimal"
                value={draft[field as keyof NutritionLabelDraft]}
                onChange={(event) => onFieldChange(field as keyof NutritionLabelDraft, event.target.value)}
                className="app-input px-3"
              />
            </label>
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onUse} disabled={loading || !isOnline} className="app-button-primary inline-flex items-center gap-2 px-4 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-70">
            {loading ? 'Building item…' : 'Use label'}
          </button>
          <button type="button" onClick={onCancel} className="app-button-secondary inline-flex items-center gap-2 px-4 text-sm font-medium">
            Cancel
          </button>
        </div>
      </div>
    </ChatBubble>
  );
}
