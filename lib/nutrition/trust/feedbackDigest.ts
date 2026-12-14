import { foodKey as normalizeFoodKey } from '@/lib/nutrition/trust/feedback';

/**
 * Weekly accuracy digest: groups production food reports and corrections by food and source rung,
 * ranks them by how often and how far off they were, and drafts regression cases for a person or
 * agent to confirm. Pure, so it runs the same from the script, a workflow or a test.
 */

export type FeedbackEvent = {
  name: string;
  props: Record<string, unknown>;
  occurredAt: Date;
};

export type DigestGroup = {
  foodKey: string;
  rung: string;
  label: string;
  reports: number;
  corrections: number;
  reasons: Record<string, number>;
  medianDeltaKcal: number;
  score: number;
  critical: boolean;
  correctedTo: string[];
};

export type Digest = {
  week: string;
  from: string;
  to: string;
  totals: { reports: number; corrections: number; notes: number };
  correctionRateByLabel: Record<string, { corrected: number; saved: number; rate: number | null }>;
  verifiedTooLoose: boolean;
  groups: DigestGroup[];
  // Private operator view. Never render notes or decisions into published digests.
  details: { foodKey:string; reason:string; decision:unknown; note:string }[];
  draftCases: Array<{ id: string; query: string; rung: string; observed: string; correctedTo: string | null; expect: null; source: string }>;
};

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);

export function isoWeek(date: Date) {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const weekday = day.getUTCDay() || 7;
  day.setUTCDate(day.getUTCDate() + 4 - weekday);
  const yearStart = new Date(Date.UTC(day.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((day.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${day.getUTCFullYear()}-${String(week).padStart(2, '0')}`;
}

function median(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2);
}

export function buildFeedbackDigest(events: FeedbackEvent[], options: { from: Date; to: Date; mealsSavedByLabel?: Record<string, number> }): Digest {
  const groups = new Map<string, DigestGroup & { deltas: number[]; targets: Set<string> }>();
  const correctedByLabel: Record<string, number> = {};
  let reports = 0;
  let corrections = 0;
  let notes = 0;

  for (const event of events) {
    if (event.name === 'food_report_note') {
      notes += 1;
      continue;
    }
    if (event.name !== 'food_reported' && event.name !== 'meal_corrected') continue;
    const isReport = event.name === 'food_reported';
    const foodKey = normalizeFoodKey(text(isReport ? event.props.foodKey : event.props.foodKeyBefore));
    if (!foodKey) continue;
    const rung = text(event.props.rung) || 'unknown';
    const label = text(event.props.label) || 'unknown';
    const key = `${foodKey}|${rung}`;
    const group = groups.get(key) ?? {
      foodKey, rung, label, reports: 0, corrections: 0, reasons: {}, medianDeltaKcal: 0, score: 0, critical: false,
      correctedTo: [], deltas: [], targets: new Set<string>(),
    };
    if (isReport) {
      reports += 1;
      if (text(event.props.note)) notes++;
      group.reports += 1;
      const reason = text(event.props.reason) || 'other';
      group.reasons[reason] = (group.reasons[reason] ?? 0) + 1;
    } else {
      corrections += 1;
      group.corrections += 1;
      correctedByLabel[label] = (correctedByLabel[label] ?? 0) + 1;
      const before = num(event.props.kcalBefore);
      const after = num(event.props.kcalAfter);
      if (before !== null && after !== null) {
        group.deltas.push(Math.abs(after - before));
        // A verified number corrected by more than 20% is a lead on a wrong record, not a portion nudge.
        if (label === 'verified' && before > 0 && Math.abs(after - before) / before > 0.2) group.critical = true;
      }
      const target = normalizeFoodKey(text(event.props.foodKeyAfter));
      if (target && target !== foodKey) group.targets.add(target);
      if (label === 'verified' && text(event.props.kind) === 'food') group.critical = true;
    }
    groups.set(key, group);
  }

  const ranked = [...groups.values()].map(({ deltas, targets, ...group }) => {
    const medianDeltaKcal = median(deltas);
    const count = group.reports + group.corrections;
    return { ...group, medianDeltaKcal, correctedTo: [...targets].slice(0, 5), score: count * Math.max(medianDeltaKcal, 50) };
  }).sort((a, b) => Number(b.critical) - Number(a.critical) || b.score - a.score || a.foodKey.localeCompare(b.foodKey));

  const saved = options.mealsSavedByLabel ?? {};
  const correctionRateByLabel = Object.fromEntries(
    [...new Set([...Object.keys(correctedByLabel), ...Object.keys(saved)])].sort().map((label) => {
      const corrected = correctedByLabel[label] ?? 0;
      const savedCount = saved[label] ?? 0;
      return [label, { corrected, saved: savedCount, rate: savedCount ? corrected / savedCount : null }];
    }),
  );
  const verifiedRate = correctionRateByLabel.verified?.rate;
  const week = isoWeek(options.to);

  return {
    week,
    from: options.from.toISOString(),
    to: options.to.toISOString(),
    totals: { reports, corrections, notes },
    correctionRateByLabel,
    verifiedTooLoose: typeof verifiedRate === 'number' && verifiedRate > 0.03,
    groups: ranked,
    details: events.filter(e => e.name === 'food_reported' && e.props.decision).map(({props}) => ({
      foodKey:text(props.foodKey), reason:text(props.reason), decision:props.decision, note:text(props.note),
    })),
    draftCases: ranked.slice(0, 50).map((group, index) => ({
      id: `feedback-${week}-${index + 1}`,
      query: group.foodKey,
      rung: group.rung,
      observed: `${group.reports} reports, ${group.corrections} corrections, median ${group.medianDeltaKcal} kcal off`,
      correctedTo: group.correctedTo[0] ?? null,
      expect: null,
      source: 'production feedback',
    })),
  };
}

export function renderFeedbackDigest(digest: Digest) {
  const lines = [
    `# Food accuracy feedback, week ${digest.week}`,
    '',
    `${digest.from.slice(0, 10)} to ${digest.to.slice(0, 10)}: ${digest.totals.reports} reports, ${digest.totals.corrections} corrections, ${digest.totals.notes} notes.`,
    '',
  ];
  if (digest.verifiedTooLoose) {
    lines.push('**Verified items were corrected more than 3% of the time. The identity gate is too loose.**', '');
  }
  lines.push('## Correction rate by label', '', '| Label | Corrected | Saved | Rate |', '| --- | ---: | ---: | ---: |');
  for (const [label, row] of Object.entries(digest.correctionRateByLabel)) {
    lines.push(`| ${label} | ${row.corrected} | ${row.saved} | ${row.rate === null ? 'n/a' : `${(row.rate * 100).toFixed(1)}%`} |`);
  }
  lines.push('', '## Top foods', '', '| | Food | Rung | Reports | Corrections | Median kcal off | Corrected to |', '| --- | --- | --- | ---: | ---: | ---: | --- |');
  for (const group of digest.groups.slice(0, 40)) {
    lines.push(`| ${group.critical ? 'critical' : ''} | ${group.foodKey} | ${group.rung} | ${group.reports} | ${group.corrections} | ${group.medianDeltaKcal} | ${group.correctedTo.join(', ')} |`);
  }
  if (!digest.groups.length) lines.push('| | No reports or corrections this week | | | | | |');
  const critical = digest.groups.filter((group) => group.critical).slice(0, 20);
  if (critical.length) {
    // A reviewer confirms each one first, then adds it with scripts/food-hotfix.ts (live in about a minute).
    lines.push('', '## Suggested hotfixes', '', 'Confirm the record is wrong, then run one of these against production:', '', '```');
    for (const group of critical) {
      lines.push(`npx tsx scripts/food-hotfix.ts add review "${group.foodKey}" --note "week ${digest.week}: ${group.reports} reports, ${group.corrections} corrections"`);
    }
    lines.push('```');
  }
  lines.push('', `Draft regression cases: tests/fixtures/corpus/feedback/${digest.week}.json (set each expect before adding them to the gate).`, '');
  return lines.join('\n');
}
