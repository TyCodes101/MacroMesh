import { describe, expect, it } from 'vitest';

import { findMissingFoods, noteMissingFoods, saysNothingEaten } from '@/lib/ai/missingFoods';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';

import { buildQaState } from './utils/assistantQaHarness';

/** No model: what a person gets while the AI service is down. */
async function log(message: string) {
  const response = noteMissingFoods(await runMealAssistant({ message, state: buildQaState() }), message);
  return response.meal.items.map((item) => ({ name: item.food_name, quantity: item.quantity, unit: item.unit, calories: item.calories, label: item.confidence_label }));
}

describe('a food the person named never disappears', () => {
  it.each([
    ['bowl of ramen with a soft boiled egg', ['Boiled eggs'], ['bowl of ramen']],
    ['a quarter cup of hummus with carrots', ['Hummus'], ['carrots']],
    ['large iced latte whole milk', ['Whole milk'], ['iced latte']],
    ['chicken breast 8oz, grilled, w/ 1 tbsp bbq sauce', ['Grilled chicken breast'], ['1 tbsp bbq sauce']],
  ])('%s', (message, logged, missing) => {
    expect(findMissingFoods(message, logged)).toEqual(missing);
  });

  it.each([
    ['iced latte with oat milk', ['Oat milk latte']],
    ['2 cups of whole milk', ['Whole milk']],
    ['a hard boiled egg with toast', ['Boiled egg', 'Toast']],
    ["didn't eat breakfast, just black coffee", ['Coffee']],
  ])('stays quiet when everything is logged: %s', (message, logged) => {
    expect(findMissingFoods(message, logged)).toEqual([]);
  });

  it('tells a skipped meal from a food', () => {
    for (const part of ["didn't eat breakfast", 'I didn’t eat lunch today', 'skipped dinner', 'no lunch today', "haven't eaten anything"]) expect(saysNothingEaten(part), part).toBe(true);
    for (const part of ['breakfast burrito', 'no sugar oatmeal', 'skipped lunch and had a banana', 'dinner roll']) expect(saysNothingEaten(part), part).toBe(false);
  });
});

describe('answers while the AI is down', () => {
  it.each([['1 stick of butter', 8], ['half a stick of butter', 4], ['2 sticks of butter', 16]])('%s is %d tablespoons', async (message, quantity) => {
    expect(await log(message)).toEqual([expect.objectContaining({ name: 'Butter', quantity, unit: 'tbsp', calories: quantity * 100 })]);
  });

  it('asks about jollof rice instead of logging plain rice as a match', async () => {
    expect(await log("my mom's jollof rice, 2 cups")).toEqual([]);
    expect(await log('2 cups of rice')).toEqual([expect.objectContaining({ name: 'Rice', quantity: 2 })]);
  });

  it('logs no row for a skipped meal', async () => {
    expect((await log("didn't eat breakfast, just black coffee")).map((item) => item.name)).toEqual(['Black coffee']);
  });

  it.each([['burger, fries and a coke', /^Coke$/, 140], ['burger, fries and a coke zero', /Coke Zero/, 0]])('%s keeps the soda that was named', async (message, name, calories) => {
    const soda = (await log(message)).filter((item) => /coke/i.test(item.name));
    expect(soda).toEqual([expect.objectContaining({ name: expect.stringMatching(name), calories })]);
  });

  it('never turns a plain Dr Pepper into the zero version', async () => {
    expect((await log('a dr pepper and nachos')).filter((item) => /zero|diet/i.test(item.name))).toEqual([]);
  });

  it.each([['remove the fries and add a coke', 'Coke', 140, 0], ['add a pepsi', 'Pepsi', 140, 0], ['add a sprite', 'Sprite', 140, 0], ['remove the fries and add a dr pepper', 'Dr Pepper', 150, 0], ['remove the fries and add a red bull', 'Red Bull', 0, 0]])('%s never gives a drink a made-up dish', async (message, name, calories, protein) => {
    const first = await runMealAssistant({ message: 'burger and fries', state: buildQaState() });
    const next = await runMealAssistant({ message, state: first.next_state });
    expect(next.meal.items.at(-1)).toMatchObject({ food_name: name, calories, protein });
  });

  it('says so when the food added after a removal has no numbers', async () => {
    const first = await runMealAssistant({ message: 'burger and fries', state: buildQaState() });
    const message = 'remove the fries and add a rum and coke';
    const next = noteMissingFoods(await runMealAssistant({ message, state: first.next_state }), message);
    expect(next.meal.items.map((item) => [item.food_name, item.calories])).toEqual([['Burger', 430], ['Rum and coke', 0]]);
    expect(next.assistant_reply).toContain('not counted yet');
  });
});
