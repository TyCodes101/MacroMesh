import { readFileSync, writeFileSync } from 'node:fs';

const stage = process.argv[2] ?? 'before';
const prefix = stage === 'before' ? '' : stage + '-';
const read = (name) =>
  readFileSync('tmp/hunt-' + prefix + name + '.jsonl', 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
const matrix = [...read('matrix-0'), ...read('matrix-1')].sort((a, b) => a.id - b.id);
const mutations = read('mutation'),
  diff = read('differential'),
  storage = [...read('roundtrip'), ...read('revalidate')];
if (matrix.length !== 20000 || matrix.some((r, i) => r.id !== i) || storage.length !== 40000)
  throw Error('Incomplete sweep');
const out = [
  '## ' + stage,
  '',
  '### Input matrix',
  '',
  '20,000 distinct messages and 3,000 follow-ups. Each pass uses synthetic data. The edit is a request to halve the meal. The label, barcode and menu probes cycle through the weighed catalog with the named serving. The menu arm starts after recognition and can return empty when official data is missing. Numeric flags overlap and require triage.',
  '',
];
function table(cols, rows) {
  out.push(
    '| ' + cols.join(' | ') + ' |',
    '|' + cols.map(() => '---').join('|') + '|',
    ...rows.map((row) => '| ' + row.join(' | ') + ' |'),
    '',
  );
}
function count(rows) {
  const stats = {};
  for (const [id, route, n, level] of rows) {
    const key = route + '/' + n;
    const row = (stats[key] ??= { route, n, critical: 0, major: 0, minor: 0, ids: [] });
    row[level]++;
    if (row.ids.length < 3) row.ids.push(id);
  }
  return Object.values(stats)
    .sort((a, b) => b.critical - a.critical || b.major - a.major)
    .map((r) => [r.route, r.n, r.critical, r.major, r.minor, r.ids.join(', ')]);
}
for (const [k, title] of ['Offline', 'AI disabled'].entries()) {
  const asks = matrix.filter((m) => m.results[k][0].asked).length;
  out.push('#### ' + title, '', 'Questions per 100 initial chat requests ' + (asks / 200).toFixed(3), '');
  const flags = matrix.flatMap((r) => r.results[k].flatMap((a) => a.flags.map(([n, l]) => [r.id, a.route, n, l])));
  flags.push(...storage.flatMap((r) => r.results[k].map((v) => [r.id, v.route, v.class, v.severity])));
  table(['Route', 'Class', 'Critical', 'Major', 'Minor', 'Example IDs'], count(flags));
}
out.push(
  '### Mutation retention',
  '',
  'Counts below show demotions / probes. For original and threeControl these are false demotions. For mutants these are catches. An empty result is safe. Each input uses a synthetic catalog record at the route’s resolution boundary.',
  '',
);
const paths = Object.keys(mutations[0].retained);
table(
  ['Mutation', ...paths],
  [...new Set(mutations.map((m) => m.kind))].map((kind) => {
    const rows = mutations.filter((r) => r.kind === kind);
    return [kind, ...paths.map((p) => rows.filter((r) => !r.retained[p]).length + '/' + rows.length)];
  }),
);
out.push(
  '### Source comparison',
  '',
  'Exact normalized names and 100 g only. A spread is a difference greater than 25% relative to the smaller value. Vocabulary and restaurant source lists have no nutrition payload. Audit their choices or receipt links separately.',
  '',
);
table(
  ['Issue', 'Rows', 'Examples'],
  [...new Set(diff.flatMap((r) => r.issues))].map((x) => {
    const rows = diff.filter((r) => r.issues.includes(x));
    return [
      x,
      rows.length,
      rows
        .slice(0, 3)
        .map((r) => r.id)
        .join(', '),
    ];
  }),
);
out.push('All flagged reference rows', '');
for (const x of diff.filter((r) => r.issues.length)) out.push('- ' + x.id + ' — ' + x.issues.join(', '));
writeFileSync('tmp/' + stage + '-hunt.md', out.join('\n') + '\n');
