import { describe, expect, it } from 'vitest';
import { parseCountOnlyCorrection } from '@/lib/ai/mealContract';
import { canonicalFollowUp } from '@/lib/ai/followUpPhrasing';
import { uncertaintyQuestion } from '@/lib/ai/uncertainFood';
import { tidyMealChatter } from '@/lib/ai/mealChatter';
import { modifierMiss, restaurantItemMiss } from '@/lib/nutrition/trust/restaurantIdentity';
import { fallbackNamesOtherFood } from '@/lib/nutrition/fallbackIdentity';
import { createQaItem } from './utils/assistantQaHarness';

// Failure classes from the 2026-12-14 unseen panel, written as phrasings rather than dishes.
describe('count-only edits said the way people text', () => {
  it.each([
    ['actually i got ten', { count: 10 }],
    ['just two sorry', { count: 2 }],
    ['one more same thing', { add: 1 }],
    ['same again', { add: 1 }],
    ['second one too lol', { add: 1 }],
    ['plus another serving', { add: 1 }],
    ['i had a second serving same size', { add: 1 }],
    ['ate half only', { factor: 0.5 }],
    ['actually half that many', { factor: 0.5 }],
    ['actually shared equally with my brother', { factor: 0.5 }],
  ])('%s', (message, expected) => {
    expect(parseCountOnlyCorrection(message)).toEqual(expected);
  });

  it.each(['second one', 'split it evenly', 'half a cup of rice', 'same size'])('leaves %s alone', (message) => {
    expect(parseCountOnlyCorrection(message)).toBeNull();
  });
});

describe('follow-ups to a meal under review', () => {
  const live = { currentMealItems: [createQaItem({ food_name: 'Red bell pepper', calories: 23 })], saved: false, pendingClarification: null };
  it('reads a forgotten food as an addition', () => {
    expect(canonicalFollowUp('oh i forgot 93g blueberries', live)).toBe('add 93g blueberries');
    expect(canonicalFollowUp('i also had 52g cucumber', live)).toBe('add 52g cucumber');
  });
  it('reads scratch as a removal and swap that as a swap of the one logged food', () => {
    expect(canonicalFollowUp('scratch the red bell pepper', live)).toBe('remove red bell pepper');
    expect(canonicalFollowUp('actually swap that for 33g dried figs', live)).toBe('swap red bell pepper for 33g dried figs');
  });
  it('changes nothing without a meal under review', () => {
    expect(canonicalFollowUp('oh i forgot 93g blueberries', { ...live, currentMealItems: [] })).toBe('oh i forgot 93g blueberries');
    expect(canonicalFollowUp('i also had another one', live)).toBe('i also had another one');
  });
});

describe('a stated unknown asks instead of guessing', () => {
  it.each([
    'burger king sandwich idk which',
    'wendys frosty cant remember the size',
    'cooked quinoa and cooked chickpeas dont know how much of either',
    'that spicy chicken thing at wendys',
    'twix dont remember mini or full',
  ])('%s', (message) => {
    expect(uncertaintyQuestion(message)).toMatch(/\?/);
  });
  it.each(['2 eggs not sure', 'not sure if this counts but a banana', 'a big mac'])('%s does not ask', (message) => {
    expect(uncertaintyQuestion(message)).toBeNull();
  });
});

describe('context around an amount', () => {
  it.each([
    ['can u log 60 grams carrots', '60 grams carrots'],
    ['from my lunchbox 100g apple', '100g apple'],
    ['64g fresh tomatoes earlier today', '64g fresh tomatoes'],
    ['69g pistachios before work', '69g pistachios'],
    ['a 8 inch flour tortilla', 'a 8 inch flour tortilla'],
    ['made a lil snack', 'made a lil snack'],
  ])('%s', (message, expected) => {
    expect(tidyMealChatter(message)).toBe(expected);
  });
});

describe('a chain record that misses the product the person named', () => {
  it('a flavor word alone does not name the item', () => {
    expect(restaurantItemMiss('Starbucks Caramel Macchiato Grande', 'grande caramel frappuccino starbucks', 'starbucks_caramel_macchiato_grande')).toBe(true);
    expect(restaurantItemMiss('Starbucks Caramel Macchiato Grande', 'grande caramel macchiato', 'starbucks_caramel_macchiato_grande')).toBe(false);
    expect(restaurantItemMiss('Taco Bell Crunchwrap Supreme', 'crunchwrap from taco hell')).toBe(false);
  });
  it('a version word after the item names another item', () => {
    expect(modifierMiss('Burger King Whopper', 'whopper jr from burger king', 'burgerking_whopper')).toBe(true);
    expect(modifierMiss('Burger King Whopper', 'whopper from burger king', 'burgerking_whopper')).toBe(false);
  });
});

it('milk before a cheese or yogurt is its fat level, not a glass of milk', () => {
  expect(fallbackNamesOtherFood({ food_name: 'Whole milk', source_type: 'GENERIC_REFERENCE' }, '166g whole milk ricotta')).toBe(true);
  expect(fallbackNamesOtherFood({ food_name: 'Whole milk', source_type: 'GENERIC_REFERENCE' }, 'a glass of whole milk')).toBe(false);
});
