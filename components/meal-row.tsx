import { ChevronDown } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { FoodIcon } from '@/components/food-icon';
import { formatMealTime } from '@/lib/calendar-day';
import { formatSourceCounts } from '@/lib/trust';

type MealRowProps = {
  id: string;
  title: string;
  mealType: string;
  time: string;
  timeZone: string | null;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  trustedCount: number;
  estimatedCount: number;
  /** Just saved, so the row slides in and is tinted for a moment. */
  isNew?: boolean;
  /** Shown under the actions once the row is open. */
  children?: ReactNode;
  /** Sits at the end of the action row. */
  action?: ReactNode;
};

/** Only a meal that needs a second look is marked. One guessed food is enough. Matched meals say so once opened. */
function trustWord(trustedCount: number, estimatedCount: number) {
  if (!trustedCount && !estimatedCount) return 'needs review';
  if (!estimatedCount) return null;
  return trustedCount ? 'partly estimated' : 'estimated';
}

/** A saved meal in Today and History. It opens in place to its macros, sources and actions. */
export function MealRow({ id, title, mealType, time, timeZone, calories, protein, carbs, fat, trustedCount, estimatedCount, isNew = false, children, action }: MealRowProps) {
  const trust = trustWord(trustedCount, estimatedCount);

  return (
    <details className={isNew ? 'meal-row meal-row-new' : 'meal-row'}>
      <summary>
        <FoodIcon name={title} />
        <span className="min-w-0 flex-1">
          <span className="line-clamp-2 font-medium leading-snug text-slate-950">{title}</span>
          <span className="block text-sm mm-secondary">
            <span className="inline-block first-letter:uppercase">{mealType}</span>
            {trust ? <>, <span className="font-medium" style={{ color: 'var(--estimated)' }}>{trust}</span></> : null}
          </span>
        </span>
        <span className={`mm-numeric shrink-0 text-[1.0625rem] ${trust ? 'mm-secondary' : 'font-medium text-slate-950'}`}>
          <span className="sr-only">{trust ? 'About ' : ''}</span>
          <span aria-hidden="true">{trust ? '~' : ''}</span>
          {Math.round(calories).toLocaleString('en-US')}
          <span className="sr-only"> calories</span>
        </span>
        <ChevronDown className="meal-row-cue h-4 w-4 shrink-0 mm-tertiary" aria-hidden="true" />
      </summary>
      <div className="meal-row-details">
        <p className="mm-numeric text-sm text-slate-950">
          {Math.round(protein)} g protein, {Math.round(carbs)} g carbs, {Math.round(fat)} g fat
        </p>
        <p className="mt-0.5 flex flex-wrap gap-x-3 text-sm mm-secondary">
          <span>{formatSourceCounts(trustedCount, estimatedCount)}</span>
          <span>{formatMealTime(time, timeZone)}</span>
        </p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Link href={`/logger?editMealId=${id}`} className="app-button-secondary inline-flex items-center px-4 text-sm font-medium">
            Edit
          </Link>
          <Link href={`/logger?mealId=${id}`} className="app-button-secondary inline-flex items-center px-4 text-sm font-medium">
            Log again
          </Link>
          {action}
        </div>
        {children}
      </div>
    </details>
  );
}
