// Compose new meals from the reviewed reference servings. No model or provider calls.
export function stressConversations(corpus) {
  const groups = ['restaurant_build', 'restaurant', 'slang', 'brand', 'generic_quantity'];
  const sides = corpus.filter(c => c.category === 'generic_quantity' && c.turns[0].expect.items?.length === 1);
  const key = turns => turns.map(t => t.text.trim().toLowerCase()).join('\n');
  const seen = new Set(corpus.map(c => key(c.turns)));
  const cases = [];
  for (const category of groups) {
    const mains = corpus.filter(c => c.category === category && c.turns.length === 1 && c.turns[0].expect.kind === 'log');
    let count = 0;
    for (let round = 0; round < sides.length && count < 1000; round++) {
      for (const [i, main] of mains.entries()) {
        const first = main.turns[0];
        const side = sides[(i * 17 + round) % sides.length].turns[0];
        const items = [...first.expect.items, ...side.expect.items];
        if (items.some((a, j) => j < items.length - 1 && (new RegExp(a.re, 'i').test(side.text)
          || new RegExp(side.expect.items[0].re, 'i').test(first.text)))) continue;
        const expect = { kind: 'log', items, combinable: first.expect.combinable };
        const turns = (i + round) % 4 === 0
          ? [first, { text: 'also add ' + side.text, expect }]
          : [{ text: first.text + [', plus ', ' and ', ' + '][(i + round) % 3] + side.text, expect }];
        if (seen.has(key(turns))) continue;
        seen.add(key(turns));
        cases.push({ id: 'stress-' + category + '-' + (++count), category, turns });
        if (count === 1000) break;
      }
    }
    if (count !== 1000) throw new Error('Not enough unique cases for ' + category);
  }
  return cases;
}
