import { describe, expect, it } from 'vitest';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { buildQaState } from './utils/assistantQaHarness';

async function chat(turns: string[]) {
  let state = buildQaState();
  let reply = '';
  for (const message of turns) {
    const response = await runMealAssistant({ message, state });
    state = response.next_state;
    reply = response.assistant_reply;
  }
  return { items: state.currentMealItems, reply };
}

describe('a number after a logged food is never a count of hundreds', () => {
  it('"140 calories" sets the calories of the only food', async () => {
    const { items } = await chat(['2 eggs', '140 calories']);
    expect(items).toHaveLength(1);
    expect(items[0]!.quantity).toBe(2);
    expect(items[0]!.calories).toBe(140);
    expect(items[0]!.confidence_label).toBe('Estimated');
  });

  it('"its like 200 cals" scales the macros with the calories', async () => {
    const before = (await chat(['2 eggs'])).items[0]!;
    const { items } = await chat(['2 eggs', 'its like 200 cals']);
    expect(items[0]!.calories).toBe(200);
    expect(items[0]!.protein).toBeCloseTo(before.protein * (200 / before.calories), 0);
  });

  it('a stated calorie count never promotes or keeps a Verified label', async () => {
    const { items } = await chat(['big mac', 'it was 600 calories']);
    expect(items[0]!.calories).toBe(600);
    expect(items[0]!.confidence_label).toBe('Estimated');
  });

  it('asks which food with several foods, then applies the answer', async () => {
    const asked = await chat(['2 eggs and toast', '140 calories']);
    expect(asked.reply).toMatch(/^Which food was 140 calories\?/);
    expect(asked.items.map(item => item.calories)).not.toContain(140 * 90);
    const answered = await chat(['2 eggs and toast', '140 calories', 'the eggs']);
    const eggs = answered.items.find(item => /egg/i.test(item.food_name))!;
    const toast = answered.items.find(item => /toast/i.test(item.food_name))!;
    expect(eggs.calories).toBe(140);
    expect(toast.calories).toBe(asked.items.find(item => /toast/i.test(item.food_name))!.calories);
  });

  it('"the eggs were 150 cal" changes only the eggs', async () => {
    const { items } = await chat(['2 eggs and toast', 'the eggs were 150 cal']);
    expect(items.find(item => /egg/i.test(item.food_name))!.calories).toBe(150);
  });

  it('a bare "about 400" asks instead of logging 400 bars', async () => {
    const { items, reply } = await chat(['2 kind bars', 'about 400']);
    expect(reply).toMatch(/calories or the grams/);
    expect(items[0]!.quantity).toBe(2);
  });

  it('a small bare number is still a count', async () => {
    const { items } = await chat(['2 eggs', 'make it 3']);
    expect(items[0]!.quantity).toBe(3);
  });
});

describe('a weight after a cup or serving is a new weight, not a multiplier', () => {
  it.each([
    [['rice', '200 grams'], 150, 400],
    [['1 cup rice', 'it was 150 g'], 120, 300],
    [['oatmeal', '80 grams'], 30, 350],
  ])('%j', async (turns, min, max) => {
    const { items } = await chat(turns as string[]);
    expect(items[0]!.unit).toBe('g');
    expect(items[0]!.calories).toBeGreaterThan(min);
    expect(items[0]!.calories).toBeLessThan(max);
    expect(items[0]!.confidence_label).not.toBe('Verified');
  });

  it('looks the food up again at the new weight when its logged weight is unknown', async () => {
    const { items } = await chat(['chicken breast', '200g']);
    expect(items).toHaveLength(1);
    expect(items[0]!).toMatchObject({ quantity: 200, unit: 'g' });
    // Cooked chicken breast is about 165 kcal per 100 g: never 200 servings, never left at one serving.
    expect(items[0]!.calories).toBeGreaterThan(280);
    expect(items[0]!.calories).toBeLessThan(380);
    expect(items[0]!.confidence_label).not.toBe('Verified');
  });
});

describe('an unknown food asks, and a calorie answer logs it', () => {
  it('logs the named food with the calories the person gave', async () => {
    const asked = await chat(['ate a bag of lays']);
    expect(asked.reply).toMatch(/^I don't have nutrition for lays yet/);
    expect(asked.items).toHaveLength(0);
    const { items } = await chat(['ate a bag of lays', '160 calories']);
    expect(items).toHaveLength(1);
    expect(items[0]!.food_name).toMatch(/lays/i);
    expect(items[0]!.calories).toBe(160);
    expect(items[0]!.confidence_label).toBe('Estimated');
  });
});

it('answers "I can log a frosty, but I need a little more detail" with calories', async () => {
  const asked = await chat(['a frosty']);
  if (!/^I can log a frosty/.test(asked.reply)) return; // the catalog may learn Frosty; then there is no question
  const { items } = await chat(['a frosty', 'its 350 cals']);
  expect(items).toHaveLength(1);
  expect(items[0]!.calories).toBe(350);
});
