import type { CSSProperties } from 'react';

type MacroProgressProps = {
  label: string;
  current: number;
  goal: number;
  percent: number;
  /** Where the bar starts growing from: its place before the meal just saved. */
  percentBefore?: number;
  /** CSS colour for the bar, for example `var(--mm-protein)`. */
  color: string;
};

export function MacroProgress({ label, current, goal, percent, percentBefore = 0, color }: MacroProgressProps) {
  const clampedPercent = Math.max(0, Math.min(percent, 100));
  // Whole grams, rounded the same way the iOS app shows them.
  const currentValue = Math.round(current);
  const goalValue = Math.round(goal);

  return (
    <div className="macro-row">
      <span>{label}</span>
      <div
        className="mm-track"
        role="progressbar"
        aria-label={`${label} progress`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clampedPercent}
        aria-valuetext={`${currentValue} of ${goalValue} grams`}
      >
        <div className="mm-fill" style={{ width: `${clampedPercent}%`, background: color, '--from': `${percentBefore}%` } as CSSProperties} />
      </div>
      <span className="mm-numeric text-right mm-secondary">
        <span className="font-semibold text-slate-950">{currentValue}</span> / {goalValue} g
      </span>
    </div>
  );
}
