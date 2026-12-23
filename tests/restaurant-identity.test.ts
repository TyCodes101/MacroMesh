import { describe, expect, it } from 'vitest';
import catalog from '@/data/nutrition-catalog.json';
import { detectBrands, normalizeBrandText } from '@/lib/nutrition/trust/brandLexicon';
import { countMiss, restaurantItemMiss } from '@/lib/nutrition/trust/restaurantIdentity';
import { finalizeFoodItem } from '@/lib/nutrition/trust/finalize';
import { chatConversations, referenceTables } from './fixtures/chat-conversations-1000.mjs';
const genericAliases = new Set(['chicken sandwich', 'chicken nuggets', 'soft drink', 'cheeseburger']);

it('never flags the right chain item: catalog aliases inside the 1,000-chat corpus and the CHAIN reference names', () => {
  const official = new Set(catalog.sources.filter((s) => s.sourceType === 'OFFICIAL_RESTAURANT').map((s) => s.id));
  // Aliases are normalized once: the official menus carry a few thousand of them.
  const foods = catalog.foods.filter((f) => official.has(f.sourceId))
    .map((f) => ({ ...f, said: f.aliases.map((a: string) => normalizeBrandText(a).trim()).filter((n: string) => n.length > 4 && !genericAliases.has(n)) }));
  const misses = new Set<string>(); let checks = 0;
  for (const convo of chatConversations as Array<{ turns: Array<{ message?: string; text?: string; user?: string }> }>) {
    for (const turn of convo.turns) {
      const msg = String(turn.message ?? turn.text ?? turn.user ?? '');
      const norm = normalizeBrandText(msg);
      for (const food of foods) {
        // Brand-less generic aliases ("a chicken sandwich") are exactly what must not be trusted as one chain's item.
        const hit = food.said.some((n: string) => norm.includes(` ${n} `));
        if (!hit) continue;
        // A generic alias inside another chain's order ("popeyes chicken sandwich") isn't this record.
        const named = detectBrands(msg).filter((brand) => brand.kind === 'restaurant');
        if (named.length && !named.some((brand) => normalizeBrandText(brand.canonical) === normalizeBrandText(food.brand ?? ''))) continue;
        checks++;
        if (restaurantItemMiss(food.canonicalName, msg)) misses.add(`${food.canonicalName} <- "${msg}"`);
      }
    }
  }
  // CHAIN table: says/slang vs a record named like the reference.
  for (const row of (referenceTables as { CHAIN: Array<{ src: string; says: string[]; slang?: string[] }> }).CHAIN) {
    const name = row.src.replace(/^CHAIN\s+/, '').replace(/\s*=.*$/, '');
    for (const s of [...(row.says ?? []), ...(row.slang ?? [])]) { checks++; if (restaurantItemMiss(name, s)) misses.add(`[ref] ${name} <- "${s}"`); }
  }
  expect(checks).toBeGreaterThan(400);
  expect([...misses]).toEqual([]);
});

describe('restaurantItemMiss', () => {
  it.each([
    ["McDonald's Cheeseburger", 'mcdonalds quarter pounder with cheese'],
    ["McDonald's McDouble", '2 mcdonalds hash browns'],
    ["McDonald's Chicken McNuggets 10 Piece", 'mcdonalds chicken sandwich'],
    ["McDonald's McChicken", 'chick fil a chicken sandwich'],
    ["McDonald's McChicken", 'a chicken sandwich'],
  ])('flags %s for "%s"', (record, said) => {
    expect(restaurantItemMiss(record, said)).toBe(true);
  });

  it.each([
    ["McDonald's Quarter Pounder with Cheese", 'qpc from mcdonalds'],
    ["McDonald's Chicken McNuggets 10 Piece", 'mcdonalds nuggets'],
    ['Taco Bell Crunchwrap Supreme', '2 crunchwraps'],
    ["McDonald's Soft Drink", 'a coke from mcdonalds'],
    ["McDonald's McChicken", 'mcdonalds chicken sandwich'],
  ])('accepts %s for "%s"', (record, said) => {
    expect(restaurantItemMiss(record, said)).toBe(false);
  });
});

describe('countMiss', () => {
  it('flags a contradicted piece count, in digits or words', () => {
    expect(countMiss("McDonald's Chicken McNuggets 10 Piece", '6 count mcdonalds nuggets')).toBe(true);
    expect(countMiss("McDonald's Chicken McNuggets 10 Piece", 'six chicken nuggets')).toBe(true);
  });
  it('leaves a matching or unstated count alone', () => {
    expect(countMiss("McDonald's Chicken McNuggets 10 Piece", '10 piece mcnuggets')).toBe(false);
    expect(countMiss("McDonald's Chicken McNuggets 10 Piece", 'mcnuggets')).toBe(false);
    expect(countMiss('Chicken breast', '6 count nuggets')).toBe(false);
  });
});

describe('exit check', () => {
  const item = { food_name: "McDonald's Cheeseburger", calories: 300, protein: 15, carbs: 32, fat: 13, confidence_label: 'Verified' as const,
    source_type: 'OFFICIAL_RESTAURANT' as const, match_type: 'exact_restaurant' as const, review_status: null, notes: null, is_trusted: true };
  it('a chain item the person did not name leaves as Needs Review', () => {
    const out = finalizeFoodItem(item, 'mcdonalds quarter pounder with cheese');
    expect(out.confidence_label).toBe('Needs Review');
    expect(out.is_trusted).toBe(false);
  });
  it('the item they named stays Verified', () => {
    expect(finalizeFoodItem(item, 'mcdonalds cheeseburger')).toBe(item);
  });
});

describe('review findings', () => {
  it('accepts a chain item named in another order or with another spelling of the chain', () => {
    expect(restaurantItemMiss("McDonald's McChicken", 'chicken sandwich from mcdonalds', 'mcdonalds_mcchicken')).toBe(false);
    expect(restaurantItemMiss("McDonald's McChicken", 'mcd chicken sandwich', 'mcdonalds_mcchicken')).toBe(false);
    expect(restaurantItemMiss("McDonald's McChicken", 'chicken sandwich from wendys', 'mcdonalds_mcchicken')).toBe(true);
  });

  it('compares a piece count only with the food it counts', () => {
    expect(countMiss('Chick-fil-A Nuggets 8 Count', 'chick fil a nuggets and six wings')).toBe(false);
    expect(countMiss('Chicken McNuggets 10 Piece', '6 count mcdonalds nuggets and 10 wings')).toBe(true);
    expect(countMiss('Chicken McNuggets 10 Piece', '10 piece mcnuggets')).toBe(false);
    expect(countMiss('Chicken McNuggets 10 Piece', '6 piece nuggets')).toBe(true);
  });
});
