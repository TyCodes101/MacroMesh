import { describe, expect, it } from 'vitest';
import { readCardEdit } from '@/lib/ai/cardEdits';
import { createFoodPipelineTrace } from '@/lib/ai/foodPipelineTrace';
import { readableMessage } from '@/lib/ai/foodLines';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { milkInItsDrink, plainNumbers } from '@/lib/ai/spokenAmounts';
import { guardAssistantAmounts } from '@/lib/nutrition/trust/finalize';
import { statedAmountAllows } from '@/lib/nutrition/trust/absurdityGuard';
import { buildQaState } from './utils/assistantQaHarness';

/** The card after each message, through the same rewrite the chat route applies. No AI, no database. */
async function chat(...messages: string[]) {
  let state = buildQaState();
  let reply = '';
  for (const message of messages) {
    const response = await runMealAssistant({
      message: readableMessage(message), state, context: { favoriteMeals: [], recentMeals: [] }, conversationHistory: [],
    } as never, { trace: createFoodPipelineTrace() });
    state = response.next_state as never;
    reply = response.assistant_reply;
  }
  return { rows: state.currentMealItems, reply, card: state.currentMealItems.map((item) => `${item.quantity} ${item.unit} ${item.food_name}`.toLowerCase()) };
}

describe('amounts people write in odd ways', () => {
  it.each([
    ['1,000 g rice', '1000 g rice'],
    ['2 x 100g chicken', '200 g chicken'],
    ['1 lb 4 oz ground beef', '20 oz ground beef'],
    ['2 tbsp + 1 tsp olive oil', '2.33 tbsp olive oil'],
    ['three quarters of a cup of rice', '3/4 cup of rice'],
    ['0.5l coke', '500 ml coke'],
    ['a glass of water', '1 cups of water'],
    ['coffee with 2 sugars', 'coffee with 2 tsp sugar'],
    ['half a pizza', '4 slices of pizza'],
  ])('%s', (typed, read) => expect(plainNumbers(typed)).toBe(read));

  it.each([
    'one 50 gram Milky Way Midnight', 'one wedge of swiss cheese weighing 34 g', 'half a medium pizza', 'half the pizza',
    '2 sugar cookies', '1 liter of coke', 'watermelon', '2 x chicken',
  ])('leaves "%s" as typed', (typed) => expect(plainNumbers(typed)).toBe(typed));

  it('keeps the milk in its drink', () => expect(milkInItsDrink('latte with oat milk')).toBe('oat milk latte'));
});

describe('one message about several foods on the card', () => {
  const rows = [
    { food_name: 'Eggs', quantity: 2, unit: 'egg' }, { food_name: 'Toast', quantity: 1, unit: 'slice' },
  ];
  it.each([
    ['remove both', [0, 1]], ['remove the eggs and toast', [0, 1]], ['only the toast', [0]], ['everything but the toast', [1]],
  ])('%s', (message, indexes) => expect(readCardEdit(message, rows)).toEqual({ kind: 'drop', indexes }));

  it.each([
    ['double everything', [[0, { factor: 2 }], [1, { factor: 2 }]]],
    ['i ate half the meal', [[0, { factor: 0.5 }], [1, { factor: 0.5 }]]],
    ['3 eggs and 2 toast', [[0, { count: 3 }], [1, { count: 2 }]]],
    ['only ate half the eggs', [[0, { factor: 0.5 }]]],
  ])('%s', (message, changes) => {
    const edit = readCardEdit(message, rows);
    expect(edit?.kind === 'resize' && [...edit.changes]).toEqual(changes);
  });

  it.each(['0', 'make it 0', '-1'])('"%s" changes nothing and says so', (message) => expect(readCardEdit(message, rows)?.kind).toBe('say'));
  it('"only the toast" sent twice does not add a second toast', () => expect(readCardEdit('only the toast', rows.slice(1))?.kind).toBe('say'));
  it('leaves a food that is not on the card to the normal path', () => expect(readCardEdit('remove the eggs and bacon', rows)).toBeNull());
});

describe('through the chat', () => {
  it('counts the milk in a bowl of cereal once', async () => {
    const { card } = await chat('bowl of cereal', 'with a cup of 2% milk');
    expect(card).toHaveLength(2);
    expect(card.filter((row) => /milk/.test(row))).toEqual(['1 cup milk']);
  });

  it.each(['add a splash of cream and one sugar', 'cream and sugar', 'add 2 tbsp cream and 1 tsp sugar'])('coffee, then "%s"', async (message) => {
    const { card, rows } = await chat('coffee', message);
    expect(card).toEqual(['1 serving coffee', '2 tbsp cream', '1 tsp sugar']);
    expect(rows[1]!.calories).toBeGreaterThan(40);
  });

  it('half and half is one food', async () => {
    expect((await chat('coffee', 'add 2 tbsp half and half')).card).toEqual(['1 serving coffee', '2 tbsp half and half']);
  });

  it('names an added food it could not read', async () => {
    const { card, reply } = await chat('1 cup oatmeal', 'add 2 tbsp walnuts and 1 cup milk');
    expect(card.some((row) => /walnut/.test(row)) || /walnuts/.test(reply)).toBe(true);
  });

  it('counts up a food on the card while adding another', async () => {
    expect((await chat('2 eggs', 'add 2 more eggs and 1 banana')).card).toEqual(['4 egg eggs', '1 banana banana']);
  });

  it('halves the bacon, not one slice of it', async () => {
    const { rows } = await chat('2 eggs and 3 strips of bacon', 'half the bacon');
    expect(rows.map((row) => row.quantity)).toEqual([2, 1.5]);
  });

  it('water is not oatmeal cooked with water', async () => {
    const { rows } = await chat('2 cups of water');
    expect(rows.every((row) => /water/i.test(row.food_name) && row.calories === 0 && !/oatmeal/i.test(row.food_name))).toBe(true);
  });

  it('egg yolks are their own food', async () => {
    const { rows } = await chat('2 egg yolks');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.calories).toBeCloseTo(110, -1);
  });

  it.each(['0g chicken', 'chicken 0g'])('"%s" asks instead of logging a serving', async (message) => {
    const { card, reply } = await chat(message);
    expect(card).toEqual([]);
    expect(reply).toMatch(/zero/);
  });

  it('says when half of a dish cannot be removed, and does not remove the dish', async () => {
    const { card, reply } = await chat('spaghetti and meatballs', 'no meatballs');
    expect(card).toHaveLength(1);
    expect(reply).toMatch(/one food on the card/);
  });

  it('keeps each amount in a list joined by "with"', async () => {
    const { rows } = await chat('4 oz chicken breast with a glass of orange juice with 1 cup oatmeal');
    expect(rows).toHaveLength(3);
    expect(rows.find((row) => /chicken/i.test(row.food_name))).toMatchObject({ quantity: 4, unit: 'oz' });
  });
});

describe('large amounts the person set', () => {
  const coke = { food_name: 'Coca-Cola', quantity: 20, unit: 'can', calories: 2800, protein: 0, carbs: 780, fat: 0, normalizedGrams: 7400, confidence_label: 'Needs Review', source_type: 'PACKAGED_FOOD', source_name: 'Coca-Cola label' } as never;
  const banana = { food_name: 'Banana', quantity: 1, unit: 'banana', calories: 105, protein: 1, carbs: 27, fat: 0, confidence_label: 'Estimated', source_type: 'USDA', source_name: 'USDA' } as never;

  it('doubling 10 cans may reach 20', () => expect(statedAmountAllows(coke, 'double the coke')).toBe(true));
  it('an amount nobody said is still refused', () => expect(statedAmountAllows(coke, 'a coke')).toBe(false));
  it('a later message about another food leaves the amount alone', () => {
    const items = [coke, banana] as never[];
    const after = guardAssistantAmounts({ meal: { items, totals: {} as never }, next_state: { currentMealItems: items } }, 'add a banana', 'add a banana', [coke]);
    expect((after.meal.items[0] as { quantity: number }).quantity).toBe(20);
  });
});
