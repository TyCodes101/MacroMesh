import clsx from 'clsx';

type TrustBadgeTone = 'verified' | 'branded' | 'generic' | 'estimated';

export function TrustBadge({ trusted, label, tone }: { trusted: boolean; label?: string; tone?: TrustBadgeTone }) {
  const resolvedTone = tone ?? (trusted ? 'verified' : 'estimated');

  return (
    <span
      className={clsx(
        'inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium',
        resolvedTone === 'verified' && 'bg-emerald-50 text-emerald-700',
        resolvedTone === 'branded' && 'bg-sky-50 text-sky-700',
        resolvedTone === 'generic' && 'bg-slate-100 text-slate-700',
        resolvedTone === 'estimated' && 'bg-amber-50 text-amber-800',
      )}
    >
      {label ?? (trusted ? 'Verified' : 'Estimated')}
    </span>
  );
}
