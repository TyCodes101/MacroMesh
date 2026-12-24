import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readableMessage } from '@/lib/ai/foodLines';
import { mouthfulsAreGuesses } from '@/lib/ai/guessedMouthfuls';
import { noteMissingFoods } from '@/lib/ai/missingFoods';
import { plainNumbers } from '@/lib/ai/spokenAmounts';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { spokenServing } from '@/lib/nutrition/spokenServing';

import { buildQaContext, buildQaState } from './utils/assistantQaHarness';

vi.mock('@/lib/nutrition/trust/hotfixStore', () => ({ loadFoodHotfixes: vi.fn(async () => []) }));

/** Each message in turn, with no AI: what is on the card at the end. */
async function card(...messages: string[]) {
  let state = buildQaState();
  for (const typed of messages) {
    const message = readableMessage(typed);
    const response = await runMealAssistant({ message, state, context: buildQaContext(), conversationHistory: [] });
    state = mouthfulsAreGuesses(noteMissingFoods(response, message), typed).next_state;
  }
  return state.currentMealItems.map((item) => ({ name: item.food_name.toLowerCase(), calories: Math.round(item.calories), quantity: item.quantity, unit: item.unit, label: item.confidence_label }));
}

describe('amounts nobody measures', () => {
  it.each([
    ["a sip of my friend's milkshake", '1 fl oz milkshake'],
    ['two sips of beer', '2 fl oz beer'],
    ['had 3 bites of cheesecake', 'had 45 g cheesecake'],
    ['a few bites of my sons mac and cheese', '45 g mac and cheese'],
    ['oatmeal half cup dry', 'half cup dry oats'],
    ['starbucks egg bites', 'starbucks egg bites'],
    ['2 egg bites', '2 egg bites'],
    ['cheerios, 1 and a half cups', 'cheerios, 1 and a half cups'],
  ])('%s', (typed, read) => expect(plainNumbers(typed)).toBe(read));
});

describe('without the AI', () => {
  beforeEach(() => vi.stubEnv('OPENAI_API_KEY', ''));
  afterEach(() => vi.unstubAllEnvs());

  it.each<[string[], [string, number, number][]]>([
    [['a sip of milkshake'], [['milkshake', 35, 50]]],
    [["a bite of my wife's burger"], [['burger', 30, 60]]],
    [['shared a pizza with 3 friends'], [['pizza', 450, 700]]],
    [['split nachos 3 ways'], [['nachos', 80, 250]]],
    [['i ate a third of a burrito'], [['burrito', 120, 220]]],
    [['half a can of black beans'], [['black beans', 150, 190]]],
    [['half a can of coke'], [['coke', 65, 75]]],
    [['bowl of pho'], [['pho', 300, 500]]],
    [['1 naan'], [['naan', 240, 300]]],
    [['2 egg omelet'], [['omelet', 180, 230]]],
    [['3 egg omelet with ham and cheese'], [['omelet', 420, 600]]],
    [['1 cup 2% greek yogurt'], [['greek yogurt', 150, 200]]],
    [['two bites of steak and a spoon of mash'], [['steak', 50, 100], ['mashed potato', 10, 30]]],
    [['2 salmon rolls'], [['salmon roll', 400, 600]]],
    [['45 g cake'], [['cake', 140, 180]]],
    [['cheerios, 1 and a half cups'], [['cheerios', 120, 170]]],
    [['spaghetti with meat sauce', '2 cups'], [['meat sauce', 600, 650]]],
    [['eggs and bacon', '3 eggs 4 strips'], [['egg', 200, 280], ['bacon', 140, 320]]],
    [['oatmeal', '1 tbsp honey in it'], [['oatmeal', 140, 180], ['honey', 60, 66]]],
    [['lasagna, salad and garlic bread'], [['lasagna', 300, 500], ['garlic bread', 150, 300], ['salad', 0, 100]]],
    [['orange chicken with white rice'], [['orange chicken', 400, 600], ['rice', 150, 250]]],
    [['ramen bowl, 2 egg rolls and a beer'], [['ramen', 500, 700], ['egg roll', 300, 460], ['beer', 140, 160]]],
    [['bbq ribs, corn bread and mac and cheese'], [['rib', 200, 400], ['corn bread', 150, 250], ['mac and cheese', 300, 550]]],
  ])('%j', async (messages, foods) => {
    const rows = await card(...messages);
    expect(rows).toHaveLength(foods.length);
    for (const [name, low, high] of foods) {
      const row = rows.find((item) => item.name.includes(name));
      expect(row, name).toBeDefined();
      expect(row!.calories, name).toBeGreaterThanOrEqual(low);
      expect(row!.calories, name).toBeLessThanOrEqual(high);
    }
  });

  it.each(['had 3 bites of cheesecake', 'two bites of steak', 'two sips of whole milk'])('never says %s was matched, since nobody weighs a bite', async (message) => {
    const rows = await card(message);
    expect(rows).toHaveLength(1);
    expect(['Estimated', 'Needs Review']).toContain(rows[0]!.label);
  });

  it('keeps Matched on a food that was weighed next to one that was only tasted', async () => {
    const rows = await card('200 g steak and a bite of cheesecake');
    expect(rows.find((row) => row.name.includes('steak'))?.label).toBe('Matched');
    expect(rows.find((row) => row.name.includes('cheesecake'))?.label).toBe('Estimated');
  });

  it.each(['a quarter of a watermelon'])('does not price %s as part of one serving', async (message) => {
    const total = (await card(message)).reduce((sum, row) => sum + row.calories, 0);
    expect(total === 0 || total > 150).toBe(true);
  });

  it('never calls a dish portion a match', async () => {
    for (const message of ['bowl of pho', 'beef empanada', '2 bbq ribs', 'lentil soup and naan']) {
      for (const row of await card(message)) expect(['Estimated', 'Needs Review'], `${message}: ${row.name}`).toContain(row.label);
    }
  });
});

describe('real numbers before the AI guess', () => {
  it.each<[string, number, string | null, number]>([
    ['perfect bar peanut butter', 1, 'bar', 340],
    ["reese's peanut butter cups", 2, 'cup', 210],
    ['halo top vanilla bean', 1, 'pint', 270],
    ['naked green machine', 1, 'bottle', 270],
    ['beef empanada', 1, 'piece', 350],
    ['bbq ribs', 4, 'rib', 356],
    ['clam chowder', 2, 'cup', 474],
    ['deviled eggs', 4, 'half', 238],
    ['whole milk', 10, 'oz', 186],
  ])('%s', (name, quantity, unit, calories) => expect(spokenServing({ name, quantity, unit })?.calories).toBe(calories));
});
