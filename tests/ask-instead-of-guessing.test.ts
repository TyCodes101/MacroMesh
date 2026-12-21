import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { countFirst, invalidAmountQuestion } from '@/lib/ai/messageAmounts';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { readSpokenOrder, sizeNotOnFile } from '@/lib/nutrition/spokenMenu';
import { amountAssumed } from '@/lib/nutrition/trust/amountEvidence';
import { restaurantItemMiss, sizeMiss, sizeUnproven } from '@/lib/nutrition/trust/restaurantIdentity';
import { splitFoods } from '@/lib/nutrition/trust/foodVocabulary';
import { brandNotSaid, unknownNameIn } from '@/lib/nutrition/unknownFood';
import { findMissingFoods } from '@/lib/ai/missingFoods';
import { buildQaState } from './utils/assistantQaHarness';

vi.mock('@/lib/current-user', () => ({ getCurrentUserWithProfile: vi.fn(async () => null), hasDatabaseConnectionString: () => false }));

beforeAll(() => {
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
});
afterAll(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

async function chat(...messages: string[]) {
  let state = buildQaState();
  let response = await runMealAssistant({ message: messages[0]!, state });
  for (const message of messages.slice(1)) {
    state = response.next_state;
    response = await runMealAssistant({ message, state });
  }
  return response;
}

describe('a name nobody knows', () => {
  it.each([['two flombo wraps', 'flombo'], ['a krevlin protein bar', 'krevlin'], ['two turkey wraps', null], ['a chocolate protein bar', null], ['a tukrey wrap', null]])('%s', (text, name) => {
    expect(unknownNameIn(text)).toBe(name);
  });

  it('asks about it instead of logging an average wrap', async () => {
    const response = await chat('two flombo wraps');
    expect(response.meal.items).toEqual([]);
    expect(response.next_state.pendingClarification).toMatch(/flombo/);
  });
});

describe("a brand the person didn't name", () => {
  it.each([
    ['snack_barebells_caramel_cashew', '15 cashews'],
    ['poptarts_frosted_strawberry', 'a lemon tart'],
    ['dr_pepper_zero', 'onions and peppers'],
  ])('%s is not what "%s" means', (id, message) => {
    expect(brandNotSaid(id, message)).toBe(true);
  });

  it.each([
    ['oreo_cookies', 'four oeos'],
    ['oreo_cookies', '4 oreos'],
    ['snack_uncrustables_grape', 'an uncrustable'],
    ['dr_pepper_zero', 'a dr pepper'],
  ])('%s is what "%s" means', (id, message) => expect(brandNotSaid(id, message)).toBe(false));
});

describe('questions that can be answered', () => {
  it('reads an amount as the amount of the food it asked about', async () => {
    expect((await chat('bread')).next_state.pendingClarification).toBe('How much bread did you have?');
    const { items } = (await chat('bread', '3 slices')).meal;
    expect(items.map(item => [item.food_name, item.quantity, item.unit])).toEqual([[expect.stringMatching(/bread/i), 3, 'slice']]);
  });

  it('takes another food as a new answer', async () => {
    expect((await chat('bread', 'an orange')).meal.items.map(item => item.food_name)).toEqual([expect.stringMatching(/orange/i)]);
  });

  it('takes the calories off the menu for a size it has no record of', async () => {
    const question = (await chat('small panera mac and cheese')).next_state.pendingClarification;
    expect(question).toContain('only the bowl at 980 calories');
    expect((await chat('small panera mac and cheese', '470')).meal.items).toMatchObject([{ calories: 470, confidence_label: 'Estimated' }]);
  });
});

describe('chain orders', () => {
  it('reads "and" inside a menu name once', () => {
    expect(readSpokenOrder('panera mac and cheese')!.map(item => item.food_name)).toEqual(['Panera Mac and Cheese']);
    expect(splitFoods('mac and cheese and a pear', /\s+and\s+/)).toEqual(['mac and cheese', 'a pear']);
    expect(sizeNotOnFile('a cup of panera mac and cheese')).toMatchObject({ size: 'cup' });
    expect(sizeNotOnFile('a cup of panera broccoli cheddar soup')).toBeNull();
  });

  it("asks when the food was only guessed from the chain's name", async () => {
    expect((await chat('taco bell burrito')).meal.items).toEqual([]);
  });

  it('never turns the bread beside a soup into a bread bowl', async () => {
    const { items } = (await chat('panera broccoli cheddar soup and bread')).meal;
    expect(items.map(item => [item.food_name, item.calories > 0])).toEqual([['Panera Broccoli Cheddar Soup, Bowl', true], ['Bread', false]]);
  });

  it('does not vouch for an item when only its kind or container was said', () => {
    expect(restaurantItemMiss('Pizza Hut Pepperoni Pizza Slice', 'pizza hut pizza')).toBe(true);
    expect(restaurantItemMiss('Pizza Hut Pepperoni Pizza Slice', 'slice of pizza hut pepperoni')).toBe(false);
    expect(restaurantItemMiss('Panera Broccoli Cheddar Soup, Cup', 'cup of panera chili')).toBe(true);
  });

  it('does not vouch for the amount when the size said is not on the record', () => {
    expect(sizeMiss('Panera Mac and Cheese', 'bowl', 'cup of panera mac and cheese')).toBe(true);
    expect(sizeUnproven('Panda Express Beijing Beef', 'serving', 'large panda express beijing beef')).toBe(true);
    expect(sizeUnproven('Panda Express Beijing Beef', 'serving', 'panda express beijing beef and a large tea')).toBe(false);
  });
});

describe('amounts', () => {
  it('reads a count after the food, and never logs a negative one', () => {
    expect(countFirst('turkey melt x3')).toBe('3 turkey melt');
    expect(countFirst('make it x3')).toBe('make it x3');
    expect(invalidAmountQuestion('negative three pears')).toBeTruthy();
    expect(invalidAmountQuestion('three pears')).toBeNull();
  });

  it('calls a usual amount an estimate only when no amount was said', () => {
    const pear = { food_name: 'Pear', source_type: 'GENERIC_REFERENCE' as const };
    expect(amountAssumed(pear, 'pear')).toBe(true);
    expect(amountAssumed(pear, 'a pear')).toBe(false);
    expect(amountAssumed(pear, 'vanilla')).toBe(false);
  });

  it.each([['bread and jam', ['Jam'], ['bread']], ['3 rolls and butter', ['Butter'], ['3 rolls']], ['bread and butter pickles', ['Bread and butter pickles'], []]])(
    'notices the food left out of "%s"', (message, logged, missing) => expect(findMissingFoods(message, logged)).toEqual(missing));
});
