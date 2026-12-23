import { afterEach, expect, it, vi } from 'vitest';
import { POST, DELETE } from '@/app/api/meal-assistant/route';
import { decisionSteps, mealDecision } from '@/lib/mealDecision';
import { draftPayload, restoreDraft, reconcileDraft } from '@/lib/mealDraft';
import { savedFoodItemSchema } from '@/lib/ai/foodItemContract';
import { sumNutrition } from '@/lib/nutrition';
import { buildQaState, createQaItem, resolveQaNutrition } from './utils/assistantQaHarness';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';

const db = vi.hoisted(() => ({
  create: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn(), remember: vi.fn(),
}));
vi.mock('@/lib/prisma', () => ({ prisma: { mealDraft: db } }));
vi.mock('@/lib/current-user', () => ({ getCurrentUserWithProfile: async () => ({ id: 'guest' }), hasDatabaseConnectionString: () => true }));
vi.mock('@/lib/reusable-meals', () => ({ getFavoriteMeals: async () => [], getRecentMeals: async () => [] }));
vi.mock('@/lib/learned-foods', () => ({ getLearnedFoods: async () => [], rememberFoodChoice: db.remember }));
vi.mock('@/lib/nutrition/trust/hotfixStore', () => ({ loadFoodHotfixes: async () => [] }));
vi.mock('@/lib/rate-limit/route', () => ({ guardRoute: async () => null, aiLogIdentity: () => 'anon' }));
vi.mock('@/lib/ai/runMealAssistant', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/ai/runMealAssistant')>();
  return { runMealAssistant: vi.fn((arg, deps) => real.runMealAssistant(arg, {
    ...deps, resolveItemNutrition: resolveQaNutrition, generateAssistantReply: async () => null,
  })) };
});

afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function send(message: string, state: object) {
  vi.stubEnv('DATABASE_URL', 'mock');
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  const res = await POST(new Request('http://localhost/api/meal-assistant', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message, state }),
  }));
  expect(res.status).toBe(200);
  return res.json();
}
const thin = { draftId: 'opaque', draftVersion: 1 };
it('restores eggs and toast from owner-scoped storage for a thin correction', async () => {
  db.create.mockResolvedValue({ draftId: 'opaque', version: 1 });
  const start = await send('2 eggs and toast', { supportsDrafts: true });
  expect(start.next_state).toMatchObject(thin);
  const { payload } = db.create.mock.calls[0][0].data;
  expect(JSON.stringify(payload)).not.toMatch(/transcript|conversationHistory|providerPayload/);
  db.findFirst.mockResolvedValueOnce({ ...thin, version: 1, payload });
  db.updateMany.mockResolvedValue({ count: 1 });
  const result = await send('make that 3 eggs', thin);
  expect(result.next_state.draftVersion).toBe(2);
  expect(result.meal.items).toHaveLength(2);
  expect(result.meal.items).toContainEqual(expect.objectContaining({ food_name: expect.stringMatching(/egg/i), quantity: 3 }));
  expect(result.meal.items).toContainEqual(expect.objectContaining({ food_name: expect.stringMatching(/toast/i) }));
});

it('filters foreign, stale and expired rows and uses the echo on a miss', async () => {
  db.findFirst.mockResolvedValueOnce(null);
  const food = createQaItem({ food_name: 'Toast', calories: 90 });
  await send('make that 2', { ...thin, currentMealItems: [food] });
  expect(db.findFirst).toHaveBeenCalledWith({ where: {
    ownerId: 'guest', draftId: 'opaque', version: { gte: 1 }, expiresAt: { gt: expect.any(Date) },
  } });
  expect(vi.mocked(runMealAssistant).mock.calls[0][0].state.currentMealItems[0].food_name).toBe('Toast');
  await DELETE(new Request('http://localhost/api/meal-assistant?draftId=opaque'));
  expect(db.deleteMany).toHaveBeenLastCalledWith({ where: { ownerId: 'guest', draftId: 'opaque' } });
});

it('saves bounded question, repair and identity evidence', () => {
  const food = createQaItem({ food_name: 'Toast', calories: 90 });
  const old = { ...food, confidence_label: 'Needs Review' as const, notes: 'This may not be the food you named.' };
  const prior = decisionSteps(old, { provider: null, repaired: [], asked: true });
  const decision = mealDecision('save', [food, food, old], [
    decisionSteps(food, { provider: null, repaired: [], previous: prior, chosen: true }),
    decisionSteps(food, { provider: null, repaired: [food.food_name] }), decisionSteps(old, { provider: null, repaired: [] }),
  ]);
  expect(decision.snapshot.version).toBe(2);
  const codes = decision.snapshot.items.map(item => item.steps?.map(step => step.code));
  expect(codes[0]).toEqual(expect.arrayContaining(['question', 'choice']));
  expect(codes[1]).toContain('repair');
  expect(codes[2]).toContain('rejected');
});

it('uses the stored question when a chip arrives without the previous reply', async () => {
  const phrase = 'mcdonalds quarter pounder with cheese';
  const option = "McDonald's Quarter Pounder with Cheese";
  const base = createQaItem({ food_name: "McDonald's Cheeseburger", calories: 300, protein: 15, carbs: 32, fat: 13, unit: 'burger', quantity: 1 });
  const old = { ...base, source_type: 'OFFICIAL_RESTAURANT' as const, confidence_label: 'Needs Review' as const,
    notes: 'This may not be the food you named.', alternates: [option] };
  const picked = { ...old, food_name: option, confidence_label: 'Verified' as const, notes: null,
    used_ai_fallback: false, calories: 520, protein: 30, carbs: 42, fat: 26 };
  const reply = (food: typeof base) => ({
    intent: 'new_food_item', assistant_reply: 'Ready', next_state: buildQaState({ currentMealItems: [food] }),
    meal: { items: [food], totals: sumNutrition([food]), confidence_score: 0.8 },
  }) as Awaited<ReturnType<typeof runMealAssistant>>;
  db.create.mockResolvedValue({ draftId: 'opaque', version: 1 });
  db.remember.mockResolvedValue(true);
  db.updateMany.mockResolvedValue({ count: 1 });
  vi.mocked(runMealAssistant).mockResolvedValueOnce(reply(old)).mockResolvedValueOnce(reply(picked));
  const first = await send(phrase, { supportsDrafts: true });
  expect(first.food_choice.options).toContain(option);
  db.findFirst.mockResolvedValueOnce({ ...thin, version: 1, payload: db.create.mock.calls[0][0].data.payload });
  const second = await send(option, thin);
  expect(second.meal.items).toHaveLength(1);
  expect(db.remember).toHaveBeenCalledOnce();
  expect(db.updateMany.mock.calls[0][0].data.payload.trails[0]).toContainEqual({ code: 'choice', value: option });
});

it('retains the intended count through a thin clarification answer', async () => {
  const items = [createQaItem({ food_name: 'Eggs', calories: 72, unit: 'egg' }),
    createQaItem({ food_name: 'Toast', calories: 90, unit: 'slice' })];
  db.findFirst.mockResolvedValueOnce({ ...thin, version: 1, payload: { items, mealType: 'lunch', question: null, trails: [] } });
  db.updateMany.mockResolvedValue({ count: 1 });
  const question = await send('make that 3', thin);
  expect(question.assistant_reply).toMatch(/Eggs.*Toast/i);
  const payload = db.updateMany.mock.calls[0][0].data.payload;
  expect(payload.question.kind).toBe('count');
  db.findFirst.mockResolvedValueOnce({ ...thin, version: 2, payload });
  const answer = await send('the second one', { ...thin, draftVersion: 2 });
  expect(answer.meal.items[1].quantity).toBe(3);
  expect(answer.meal.items[0].quantity).toBe(1);
});

it('resizes the second food without changing the last one', async () => {
  const items = ['Eggs', 'Small fries', 'Toast'].map(food_name => createQaItem({ food_name, calories: 220 }));
  db.findFirst.mockResolvedValueOnce({ ...thin, version: 1, payload: { items, mealType: 'lunch', question: null, trails: [] } });
  db.updateMany.mockResolvedValue({ count: 1 });
  const result = await send('the second one was large', thin);
  expect(result.meal.items).toHaveLength(3);
  expect(result.meal.items[1].food_name).toMatch(/large/i);
  expect(result.meal.items[2].food_name).toBe('Toast');
});

it('removes the standalone cheese without replacing the eggs', async () => {
  const items = ['Eggs', 'Cheese'].map(food_name => createQaItem({ food_name, calories: 90 }));
  db.findFirst.mockResolvedValueOnce({ ...thin, version: 1, payload: { items, mealType: 'lunch', question: null, trails: [] } });
  db.updateMany.mockResolvedValue({ count: 1 });
  const result = await send('actually no cheese', thin);
  expect(result.meal.items).toHaveLength(1);
  expect(result.meal.items[0].food_name).toBe('Eggs');
});

it('keeps reviewed edits when adding toast and scopes cleanup to the owner', async () => {
  const eggs = createQaItem({ food_name: 'Eggs', quantity: 2, unit: 'egg', calories: 144 });
  const payload = { items: [eggs], mealType: 'lunch', question: null, trails: [[]] };
  db.findFirst.mockResolvedValueOnce({ ...thin, version: 1, payload });
  db.updateMany.mockResolvedValue({ count: 1 });
  const result = await send('and toast', { ...thin, currentMealItems: [{ ...eggs, quantity: 3, calories: 216 }] });
  expect(result.meal.items).toHaveLength(2);
  expect(result.meal.items[0].quantity).toBe(3);
  expect(result.meal.items[1].food_name).toMatch(/toast/i);
  expect(db.deleteMany).toHaveBeenCalledWith({ where: { ownerId: 'guest', expiresAt: { lte: expect.any(Date) } } });
  expect(db.updateMany.mock.calls[0][0].data.payload.items[0].quantity).toBe(3);
});

it('round trips source, portion, preparation and review metadata and invalidates an edited target', () => {
  const food = { ...createQaItem({ food_name: 'Eggs', calories: 72 }), brand: 'Farm', modifiers: ['fried'],
    requested_modifiers: ['fried'], notes: 'One large egg', sourceId: 'source', providerCandidateId: 'record',
    userTextSpan: 'one egg', original_user_text: 'one fried egg', matched_query: 'egg', alternates: ['Poached egg'] };
  const payload = draftPayload.parse({ items: [food], mealType: 'lunch', trails: [[]],
    question: { kind: 'choice', phrase: 'egg', options: ['Poached egg'], index: 0 } });
  const draft = { draftId: 'opaque', version: 1, payload: draftPayload.parse(JSON.parse(JSON.stringify(payload))) };
  const restored = restoreDraft(buildQaState(), draft).currentMealItems[0];
  expect(restored).toEqual(food);
  expect(savedFoodItemSchema.parse(restored)).toEqual(savedFoodItemSchema.parse(food));
  expect(reconcileDraft(buildQaState({ currentMealItems: [{ ...food, quantity: 3 }] }), draft).payload.question).toBeNull();
  expect(reconcileDraft(buildQaState({ draftItemsEdited: true }), draft).payload.items).toEqual([]);
});
it.each([
  ['I had a second one too', 3],
  ['I had a second serving same size', 4],
  ['split that evenly so half', 1],
  ['halve it', 1],
  ['i only ate half', 1],
])('applies a relative count once across a stale draft retry for %s', async (message, expected) => {
  db.create.mockResolvedValue({ draftId: 'opaque', version: 1 });
  await send('2 eggs', { supportsDrafts: true });
  const { payload } = db.create.mock.calls[0][0].data;
  db.findFirst.mockResolvedValueOnce({ ...thin, version: 1, payload });
  db.updateMany.mockResolvedValue({ count: 1 });
  const result = await send(message, thin);
  expect(result.next_state.draftVersion).toBe(2);
  expect(result.meal.items[0].quantity).toBe(expected);
  db.findFirst.mockResolvedValueOnce({ ...thin, version: 2, payload: db.updateMany.mock.calls[0][0].data.payload });
  const retry = await send(message, thin);
  expect(retry.meal.items[0].quantity).toBe(expected);
  expect(retry.next_state.draftVersion).toBe(2);
  expect(db.updateMany).toHaveBeenCalledTimes(1);
});

it.each([
  ['another one','coffee',3],['one more','fries',3],['two more of those','Oreo cookies',4],
  ['make it three','homemade pancakes',3],['actually 3 total','eggs',3],['I had another taco','taco',3],
  ['a second one','tea',3],['add one more','bagel',3],['I drank another one','soda',3],
  ['3 more','dumpling',5],['another one please','pizza',3],['I ate two more','wings',4],
])('handles %s in a saved edit', async (message, name, expected) => {
  const result = await send(message, { editingMealId:'saved', currentMealItems:[createQaItem({ food_name:name, quantity:2, unit:'piece', calories:200 })] });
  expect(result.meal.items.map((x: {quantity:number}) => x.quantity)).toEqual([expected]);
  expect(result.next_state.editingMealId).toBe('saved');
});

it('asks before changing an ambiguous meal', async () => {
  const currentMealItems = ['burger','fries'].map(food_name => createQaItem({ food_name, quantity:1, calories:300 }));
  const result = await send('another one', { currentMealItems });
  expect(result.assistant_reply).toMatch(/burger.*fries/i);
  expect(result.next_state.currentMealItems).toHaveLength(2);
});

it.each([['a quarter', 1], ['three quarters', 3], ['half', 2]])(
  'preserves %s while asking which draft item to change', async (fraction, expected) => {
    db.create.mockResolvedValue({ draftId: 'opaque', version: 1 });
    await send('4 eggs and toast', { supportsDrafts: true });
    const { payload } = db.create.mock.calls[0][0].data;
    db.findFirst.mockResolvedValueOnce({ ...thin, version: 1, payload });
    db.updateMany.mockResolvedValue({ count: 1 });
    const ask = await send('I only ate ' + fraction, thin);
    expect(ask.next_state.activeQuestion).toBe('Which food should I change?');
    db.findFirst.mockResolvedValueOnce({ ...thin, version: 2, payload: db.updateMany.mock.calls[0][0].data.payload });
    const answer = await send('eggs', { ...thin, draftVersion: 2 });
    expect(answer.meal.items.map((item: { quantity: number }) => item.quantity)).toEqual([expected, 1]);
  },
);

it.each([
  ["can you log one mcdonald's big breakfast", /big breakfast/i, 1060],
  ['my snack was 60 g of Quest cookies and cream protein bar', /cookies and cream/i, 180],
  ['add 30g of Quest cookies and cream protein bar', /cookies and cream/i, 90],
  ['lunch was 14 grams of Lay\'s sour cream and onion', /sour cream and onion/i, 80],
] as const)('retains the complete product name for %s', async (text, flavor, calories) => {
  const response = await send(text, {});
  expect(response.meal.items).toHaveLength(1);
  expect(response.meal.items[0].food_name).toMatch(flavor);
  expect(response.meal.items[0].calories).toBe(calories);
});

it('keeps the scale reading with the product through review and consecutive corrections', async () => {
  const start = await send('I had Nature Valley Protein Peanut Butter Dark Chocolate, 47g after work', {});
  expect(start.meal.items).toHaveLength(1);
  expect(start.meal.items[0]).toMatchObject({ quantity:47, unit:'g', calories:223.25 });
  const edit = await send('I checked the scale, 42g', start.next_state);
  const result = await send('actually 80 grams total', edit.next_state);
  for (const [turn, quantity] of [[edit,42],[result,80]] as const) {
    expect(turn.meal.items).toHaveLength(1);
    expect(turn.meal.items[0]).toMatchObject({ quantity, sourceId:start.meal.items[0].sourceId });
    expect(Math.abs(turn.meal.items[0].calories - 190 * quantity / 40)).toBeLessThanOrEqual(0.5);
    expect(turn.next_state.currentMealItems).toEqual(turn.meal.items);
    expect(turn.should_save_meal).toBeFalsy();
  }
});

it.each(["i picked up 2 mcdonald's cheeseburger this afternoon", "I ordered two McDonald's cheeseburgers"])(
  'preserves the count on %s', async message => {
    const result = await send(message, {});
    expect(result.meal.items).toHaveLength(1);
    expect(result.meal.items[0]).toMatchObject({ quantity:2, calories:600, catalog_food_id:'mcdonalds_cheeseburger' });
  },
);

it.each([
  'At brunch I finished 85 grams of plain nonfat Greek yogurt plus 70 grams of fresh blueberries.',
  '85g plain nonfat Greek yogurt plus 70g fresh blueberries',
])('binds the complete weighed meal before model parsing and edits only the berry portion: %s', async text => {
  const first = await send(text, {});
  expect(first.meal.items).toMatchObject([
    { sourceId:'170894', quantity:85, calories:50, confidence_label:'Estimated' },
    { sourceId:'171711', quantity:70, calories:40, confidence_label:'Estimated' },
  ]);
  const edit = await send('change the blueberries to 100g', first.next_state);
  expect(edit.meal.items[0]).toEqual(first.meal.items[0]);
  expect(edit.meal.items[1]).toMatchObject({ sourceId:'171711', quantity:100, calories:57 });
  for (const turn of [first, edit]) {
    expect(turn.food_choice).toBeUndefined();
    expect(turn.should_save_meal).toBeFalsy();
    expect(turn.next_state.currentMealItems).toEqual(turn.meal.items);
  }
});
