import { brandLexicon, detectBrands } from '../lib/nutrition/trust/brandLexicon.ts';

const meals = ['two eggs with sourdough toast', 'rice and beans', 'a cup of blueberries', 'chicken salad'];
const queries = brandLexicon.flatMap((brand, index) => [
  meals[index % meals.length],
  `one ${brand.canonical} with a drink`,
  `${brand.aliases[0] ?? brand.canonical} and ${brandLexicon[(index + 1) % brandLexicon.length].canonical}`,
]);

function batch() {
  let matches = 0;
  const start = performance.now();
  for (let repeat = 0; repeat < 20; repeat++) {
    for (const query of queries) matches += detectBrands(query).length;
  }
  return { ms: performance.now() - start, matches };
}

batch();
const samples = Array.from({ length: 9 }, batch).sort((a, b) => a.ms - b.ms);
console.log({ queries: queries.length * 20, median: samples[4], times: samples.map(x => x.ms.toFixed(1)) });
