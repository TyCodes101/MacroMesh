// Preserve the grader outcome. A needless question is a separate diagnostic.
export function conversationMetrics(turns) {
  const needless_ask = turns.filter((turn, index) => turn.asked && (
    turn.kind === 'log' || (index > 0 && turns[index - 1].asked && turn.question &&
      turn.question === turns[index - 1].question && turn.answered !== false)
  )).length;
  const saved = turns.at(-1)?.saved === true;
  const cost = saved && turns.every(t => t.usage?.complete) ? {
    inputTokens: turns.reduce((n, t) => n + t.usage.inputTokens, 0),
    outputTokens: turns.reduce((n, t) => n + t.usage.outputTokens, 0),
    usd: turns.reduce((n, t) => n + t.usage.usd, 0),
  } : null;
  return { needless_ask, saved, cost };
}

function totals(rows) {
  const metrics = rows.map(row => conversationMetrics(row.turns));
  const saved = metrics.filter(m => m.saved);
  const priced = saved.length && saved.every(m => m.cost);
  return {
    confidently_wrong: rows.filter(r => r.outcome === 'confidently_wrong').length,
    needless_ask: metrics.reduce((sum, row) => sum + row.needless_ask, 0),
    saved: saved.length,
    cost_per_saved_meal: priced ? Object.fromEntries(['inputTokens', 'outputTokens', 'usd'].map(key =>
      [key, saved.reduce((n, row) => n + row.cost[key], 0) / saved.length])) : null,
  };
}

export function chatMetrics(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.category)) groups.set(row.category, []);
    groups.get(row.category).push(row);
  }
  return { ...totals(rows), categories: Object.fromEntries(Array.from(groups, ([k, group]) => [k, totals(group)])) };
}
