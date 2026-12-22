type TrustBadgeTone = 'verified' | 'branded' | 'generic' | 'estimated';

/** The trust label as plain words. Estimates carry the only color, because they are the ones to look at. */
export function TrustBadge({ trusted, label, tone }: { trusted: boolean; label?: string; tone?: TrustBadgeTone }) {
  const estimated = (tone ?? (trusted ? 'verified' : 'estimated')) === 'estimated';

  return (
    <span className="font-medium" style={estimated ? { color: 'var(--estimated)' } : undefined}>
      {label ?? (trusted ? 'Verified' : 'Estimated')}
    </span>
  );
}
