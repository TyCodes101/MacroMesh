import { describe, expect, it, vi } from 'vitest';
import { readableMessage } from '@/lib/ai/foodLines';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { buildQaState } from './utils/assistantQaHarness';

vi.stubEnv('OPENAI_API_KEY', '');
vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));

async function rows(typed: string) {
  const response = await runMealAssistant({ message: readableMessage(typed), state: buildQaState(), context: { favoriteMeals: [], recentMeals: [] }, conversationHistory: [] } as never);
  return response.meal.items.map((item) => ({ name: item.food_name, qty: item.quantity, unit: item.unit, kcal: Math.round(item.calories), protein: Math.round(item.protein) }));
}

describe('one food per line', () => {
  it.each([
    ['2 eggs\ntoast\ncoffee', '2 eggs, toast, coffee'],
    ['- 2 eggs\n- toast', '2 eggs, toast'],
    ['• turkey sandwich\n• bag of chips', 'turkey sandwich, bag of chips'],
    ['1. 2 eggs\n2. toast', '2 eggs, toast'],
    ['Lunch:\n2 eggs\n1 slice toast', 'Lunch: 2 eggs, 1 slice toast'],
    ['breakfast: eggs\nlunch: sandwich', 'breakfast: eggs, lunch: sandwich'],
    ['half an avocado; 2 eggs; a banana', 'half an avocado, 2 eggs, a banana'],
  ])('reads %j as a list', (typed, read) => expect(readableMessage(typed)).toBe(read));

  it.each([
    '-2 eggs', '2 eggs and toast', 'breakfast\neggs\nlunch\nsandwich', 'no rice\nadd beans',
    '2 eggs\nhow much protein is that?', 'Nutrition facts\nserving size 1 bar\nsodium 200mg',
  ])('leaves %j as typed', (typed) => expect(readableMessage(typed)).toBe(typed));
});

describe('a label read out name first', () => {
  it.each([
    ['quest bar, calories 190, protein 21g, carbs 22, fat 8', 'quest bar 190 calories, 21g protein, 22g carbs, 8g fat'],
    ['quest bar\ncalories: 190\nprotein: 21g\ncarbs: 22g\nfat: 8g', 'quest bar 190 calories, 21g protein, 22g carbs, 8g fat'],
    ['quest bar\n190 calories\n21g protein', 'quest bar 190 calories, 21g protein'],
  ])('reads %j', (typed, read) => expect(readableMessage(typed)).toBe(read));

  it.each(['make the bar calories 190', 'protein 21g', 'my goal is calories 2000', '6 oz chicken, protein 40', 'low fat 2 cups milk', 'quest bar calories 190 sodium 200mg'])(
    'leaves %j as typed', (typed) => expect(readableMessage(typed)).toBe(typed));
});

describe('measured lists without the AI', () => {
  it('keeps the ounces of every food', async () => {
    const chicken = (await rows('2 eggs, 4 oz chicken breast, a glass of orange juice')).find((row) => /chicken/i.test(row.name));
    expect(chicken).toMatchObject({ qty: 4, unit: 'oz' });
    expect(chicken!.kcal).toBeGreaterThan(160);
    const salmon = (await rows('2 eggs, 4 oz salmon, a glass of orange juice')).find((row) => /salmon/i.test(row.name));
    expect(salmon).toMatchObject({ qty: 4, unit: 'oz' });
  });

  it('keeps every food joined by "with"', async () => {
    expect((await rows('1 tbsp honey with 3 strips of bacon with 2 tbsp ranch with 1 cup oatmeal')).map((row) => row.name).join()).toMatch(/honey.*bacon.*ranch.*oat/i);
  });

  it('reads "almond" as a word, not "a lmond"', async () => {
    expect(await rows('had 0.3 kg nuts, almond paste')).toHaveLength(1);
  });

  it('does not count a bun twice', async () => {
    expect((await rows('a hot dog with a bun')).length).toBeLessThan(2);
  });
});
