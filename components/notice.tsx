import type { ReactNode } from 'react';

const tones = {
  info: { background: 'var(--surface-muted)' },
  warning: { background: 'var(--estimated-surface)' },
  error: { background: 'var(--color-rose-50)', color: 'var(--color-rose-800)' },
};

/** One short message about what just happened or what is in the way. */
export function Notice({ tone = 'info', children }: { tone?: keyof typeof tones; children: ReactNode }) {
  return (
    <div role="status" className="rounded-2xl px-4 py-3 text-[0.9375rem] leading-6" style={tones[tone]}>
      {children}
    </div>
  );
}
