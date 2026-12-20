import { readFileSync } from 'node:fs';
import { gradeFirstTry } from './grade-first-try.mjs';

for (const file of process.argv.slice(2)) {
  const panel = JSON.parse(readFileSync(file, 'utf8'));
  const grouped = new Map();
  for (const conversation of panel) {
    for (const [index, turn] of conversation.turns.entries()) {
      const path = turn.decisionPath?.startsWith('shortcut:') ? 'shortcut' : turn.decisionPath ?? 'untracked';
      if (!grouped.has(path)) grouped.set(path, []);
      grouped.get(path).push({ id:`${conversation.id}/${index+1}`, turns:[turn] });
    }
  }
  console.log(file, JSON.stringify({
    conversations:gradeFirstTry(panel).scores,
    byTurnPath:Object.fromEntries([...grouped].map(([path,rows])=>[path,gradeFirstTry(rows).scores])),
  }, null, 2));
}
