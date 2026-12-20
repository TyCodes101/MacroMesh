import { describe, expect, it } from 'vitest';

import { findMissingFoods, noteMissingFoods } from '@/lib/ai/missingFoods';
import { chatConversations } from './fixtures/chat-conversations-1000.mjs';

describe('findMissingFoods', () => {
  it('names listed foods no item covers', () => {
    expect(findMissingFoods('ate 4 oz of lean ground turkey, fairlife core power 26g protein shake, 6 oz cooked shrimp', ['Fairlife Core Power 26g Protein Shake']))
      .toEqual(['4 oz of lean ground turkey', '6 oz cooked shrimp']);
    expect(findMissingFoods('two cups of broccoli, dr. pepper 12oz', ['Broccoli'])).toEqual(['dr. pepper 12oz']);
    expect(findMissingFoods('4 oz lean ground turkey and a banana', ['Banana'])).toEqual(['4 oz lean ground turkey']);
  });

  it.each([
    ['quest cookies and cream bar', ['Quest Cookies & Cream Protein Bar']],
    ['mac and cheese', ['Mac and cheese']],
    ['nutter butters, 2 cookies', ['Nutter Butter Cookies']],
    ['buffalo wings, 6 of them', ['Buffalo Wings']],
    ['sorry, 2 not 1', ['Banana']],
    ['oops, venti not grande', ['Starbucks Caffe Latte']],
    ['two cups of cooked penne and a coke', ['Pasta, cooked', 'Coca-Cola']],
    ['6 piece mcnuggets and a big mac', ["McDonald's Chicken McNuggets 6 Piece", "McDonald's Big Mac"]],
    ['bowl of cap n crunch, 1 cup with no milk', ["Cap'n Crunch Cereal"]],
  ])('does not flag "%s"', (message, items) => {
    expect(findMissingFoods(message, items)).toEqual([]);
  });

  it('no false notes over the 1,000-chat corpus when every expected food is logged', () => {
    const flagged: string[] = [];
    let checked = 0;
    for (const conversation of chatConversations as Array<{ turns: Array<{ text?: string; expect?: { kind: string; items?: Array<{ re: RegExp | string }> } }> }>) {
      for (const turn of conversation.turns) {
        if (!turn.text || turn.expect?.kind !== 'log' || !turn.expect.items?.length) continue;
        checked += 1;
        const words = turn.text.toLowerCase().split(/[^a-z0-9]+/);
        // Stand in for real item names: each expected pattern's words, widened to the message word they start.
        const items = turn.expect.items.map((item) => String(item.re instanceof RegExp ? item.re.source : item.re)
          .replace(/\\b|\\s|[?()|[\]^$*+.\\]/g, ' ').split(/\s+/).filter(Boolean)
          .map((fragment) => words.find((word) => word.startsWith(fragment)) ?? fragment).join(' '));
        if (findMissingFoods(turn.text, items).length) flagged.push(turn.text);
      }
    }
    expect(checked).toBeGreaterThan(1000);
    expect(flagged).toEqual([]);
  });
});

describe('review findings', () => {
  it('treats calorie and macro notes as notes, not foods', () => {
    expect(findMissingFoods('I had a banana, 105 calories', ['Banana'])).toEqual([]);
    expect(findMissingFoods('a protein shake, 30g protein', ['Protein shake'])).toEqual([]);
  });

  it('still notices cookies or a bar listed after a food with its own amount', () => {
    expect(findMissingFoods('a banana and two cookies', ['Banana'])).toEqual(['two cookies']);
    expect(findMissingFoods('nutter butters, 2 cookies', ['Nutter Butter Cookies'])).toEqual([]);
  });

  it('maps plural aliases ("noodles" logged as pasta)', () => {
    expect(findMissingFoods('a cup of noodles and a banana', ['Pasta, cooked', 'Banana'])).toEqual([]);
  });

  it('says nothing on removals, edits or questions', () => {
    const response = {
      intent: 'remove_item', assistant_reply: 'Removed the fries.', meal: { items: [{ food_name: 'Burger' }] },
      next_state: { pendingClarification: null, lastAssistantReply: 'Removed the fries.' },
    } as unknown as Parameters<typeof noteMissingFoods>[0];
    expect(noteMissingFoods(response, 'remove fries and make it two burgers')).toBe(response);
    const logging = { ...response, intent: 'new_food_item' } as typeof response;
    expect(noteMissingFoods(logging, 'how many calories in a burger and a large fries?')).toBe(logging);
  });
});

describe('size words and built dishes are not missed foods', () => {
  it('never puts a size, crust or portion note on the card as a food', () => {
    expect(findMissingFoods('two slices pepperoni pizza from dominos, medium hand tossed', ["Domino's Pepperoni Pizza"])).toEqual([]);
    expect(findMissingFoods('chicken tikka masala with rice, restaurant portion', ['Chicken Tikka Masala', 'Cooked white rice'])).toEqual([]);
    expect(findMissingFoods('pad thai, family size, and a lemonade', ['Pad Thai'])).toEqual(['a lemonade']);
  });

  it('counts the parts listed after "bowl with" as inside the logged bowl', () => {
    expect(findMissingFoods('qdoba bowl with steak, brown rice, pinto beans, corn salsa and sour cream', ['Qdoba Steak Bowl'])).toEqual([]);
    expect(findMissingFoods('poke bowl with salmon, rice, and a can of coke', ['Salmon Poke Bowl'])).toEqual(['a can of coke']);
  });

  it('does not add the dish name as a row when its listed parts were logged', () => {
    expect(findMissingFoods('protein shake with 1 cup milk, 1 scoop whey and 1 tbsp peanut butter', ['Milk', 'Whey protein', 'Peanut butter'])).toEqual([]);
  });

  it('still flags a real food the parser left out', () => {
    expect(findMissingFoods('a turkey sandwich, a bag of chips and an apple', ['Turkey sandwich', 'Potato chips'])).toEqual(['an apple']);
  });
});
