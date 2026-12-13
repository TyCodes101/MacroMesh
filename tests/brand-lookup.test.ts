import { expect, it } from 'vitest';
import { detectBrands } from '@/lib/nutrition/trust/brandLexicon';

it('keeps lexicon order and counts each brand once across words and aliases', () => {
  const names = detectBrands('BK, Mickey D’s, burger king and McDonalds').map(entry => entry.canonical);
  expect(names).toEqual(["McDonald's", 'Burger King']);
});

it('requires whole phrases and respects aliases that exclude the bare name', () => {
  expect(detectBrands('chipotle sauce with pepper jack and white bread')).toEqual([]);
  expect(detectBrands('chipotle mexican grill').map(entry => entry.canonical)).toEqual(['Chipotle']);
});
