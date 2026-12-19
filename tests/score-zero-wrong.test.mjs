import { it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { chat, lookup, offline } from './utils/zeroWrongOffline.mjs';

const stage = process.env.MM_FROZEN_STAGE;
if (stage) {
  it('records blinded offline observations', async () => {
    offline();
    for (const panel of ['A', 'B', 'C']) {
      const log = 'tmp/' + stage + '-' + panel + '.jsonl';
      const rows = existsSync(log)
        ? readFileSync(log, 'utf8')
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line))
        : [];
      if (existsSync('tmp/' + stage + '-' + panel + '.json')) continue;
      for (const sample of load(panel).slice(rows.length)) {
        const results = sample.route === 'chat' ? await chat(sample.turns) : [await lookup(sample)];
        rows.push({ id: sample.id, results });
        appendFileSync(log, JSON.stringify(rows.at(-1)) + '\n');
      }
      writeFileSync('tmp/' + stage + '-' + panel + '.json', JSON.stringify(rows), { flag: 'wx' });
    }
  }, 600000);
} else {
  it('keeps the three evaluation panels frozen', () => {
    expect(['A', 'B', 'C'].map((p) => load(p).length)).toEqual([250, 120, 80]);
  });
}
function load(panel) {
  const path = 'tests/fixtures/zero-wrong-panel-' + panel + '-2026-12-18.json';
  const data = readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
  expect(readFileSync('docs/benchmarks/zero-wrong-panels.md', 'utf8')).toContain(
    path + ' ' + createHash('sha256').update(data).digest('hex'),
  );
  return JSON.parse(data);
}
