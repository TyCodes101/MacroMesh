import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { countFirst, invalidAmountQuestion } from '@/lib/ai/messageAmounts';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { readSpokenMeal } from '@/lib/nutrition/spokenMeal';
import { readSpokenOrder, sizeNotOnFile } from '@/lib/nutrition/spokenMenu';
import { amountAssumed } from '@/lib/nutrition/trust/amountEvidence';
import { finalizeAssistantResponse } from '@/lib/nutrition/trust/finalize';
import { restaurantItemMiss, sizeMiss, sizeUnproven } from '@/lib/nutrition/trust/restaurantIdentity';
import { splitFoods } from '@/lib/nutrition/trust/foodVocabulary';
import { brandNotSaid, saysAnotherDish, unknownNameIn } from '@/lib/nutrition/unknownFood';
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

describe('a reply that is only an amount', () => {
  it.each(['2 slices of it', '2 thick slices', '100 grams please', 'about 2 slices'])('"%s" is still about the bread', async (reply) => {
    const { meal } = await chat('bread', reply);
    expect(meal.items.map(item => item.food_name)).toEqual([expect.stringMatching(/bread/i)]);
    expect(meal.items[0]!.calories).toBeGreaterThan(0);
  });
});

describe('a dish that shares a word with a plain food', () => {
  // The app looks a guess up a second time, which vitest used to skip, and that hid these.
  it.each(['chicken kabsa', 'a chicken tamal', '2 potato latkes', 'a fish burger'])('%s is asked about', async (message) => {
    const response = await chat(message);
    expect(response.meal.items).toEqual([]);
    expect(response.next_state.pendingClarification).toBeTruthy();
  });
});

describe('thick and thin slices', () => {
  it('counts them, and says the weight is a guess', async () => {
    const message = '2 thick slices of bread';
    const [item] = finalizeAssistantResponse(await chat(message), message, message).meal.items;
    expect(item).toMatchObject({ quantity: 2, unit: 'slice', confidence_label: 'Estimated' });
    expect(item!.notes).toContain('regular slices');
  });
});

describe('raw, dry and cooked', () => {
  it.each([['100 g dry pasta', 371], ['100 g cooked pasta', 157], ['100 g cooked oats', null]])('%s', (text, calories) => {
    const items = readSpokenMeal(text);
    if (calories === null) expect(items).toBeNull();
    else expect(items!.map(item => item.calories)).toEqual([calories]);
  });
});

describe('chain orders', () => {
  it('counts repeated items and single pieces', () => {
    expect(readSpokenOrder('1 big mac and 2 big macs')!.map(item => item.quantity)).toEqual([1, 2]);
    expect(readSpokenOrder('1 mcnugget')![0]!.calories).toBeLessThan(60);
    expect(readSpokenOrder('10 piece mcnuggets')![0]!.calories).toBe(410);
  });

  it('keeps the chain\'s own bowl for a salad order', () => {
    expect(saysAnotherDish({ food_name: 'Chipotle bowl with chicken, lettuce', source_type: 'AI_ESTIMATE' }, 'chipotle salad')).toBe(false);
  });

  it('reads "and" inside a menu name once', () => {
    expect(readSpokenOrder('panera mac and cheese')!.map(item => item.food_name)).toEqual(['Panera Mac and Cheese']);
    expect(splitFoods('mac and cheese and a pear', /\s+and\s+/)).toEqual(['mac and cheese', 'a pear']);
    expect(sizeNotOnFile('a large panera mac and cheese')).toMatchObject({ size: 'large' });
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
    expect(amountAssumed(pear, 'tell me about the pear', '100 g pear\ntell me about the pear')).toBe(false);
    expect(amountAssumed(pear, 'how many calories are in the pear?')).toBe(false);
    // Readers fill original_user_text with the amount they assumed, so it proves nothing.
    expect(amountAssumed({ ...pear, original_user_text: '1 cup pear' }, 'pear')).toBe(true);
    // Each food needs its own amount: one said for the oats says nothing about the pear.
    expect(amountAssumed(pear, '1 cup of oats with pear')).toBe(true);
    expect(amountAssumed(pear, '1 cup of oats with 2 slices of pear')).toBe(false);
    expect(amountAssumed(pear, 'pear, 1 cup')).toBe(false);
  });

  it.each([['bread and jam', ['Jam'], ['bread']], ['3 rolls and butter', ['Butter'], ['3 rolls']], ['bread and butter pickles', ['Bread and butter pickles'], []]])(
    'notices the food left out of "%s"', (message, logged, missing) => expect(findMissingFoods(message, logged)).toEqual(missing));
});
