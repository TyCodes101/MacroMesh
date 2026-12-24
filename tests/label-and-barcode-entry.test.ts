import { expect, it, vi } from 'vitest';

vi.mock('@/lib/current-user', () => ({ getCurrentUserWithProfile: async () => null, hasDatabaseConnectionString: () => false }));
vi.mock('@/lib/rate-limit/route', () => ({ guardRoute: async () => null, aiLogIdentity: () => 'anon' }));
vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));

import { POST } from '@/app/api/ai/parse-meal/route';

const parse = async (body: object) => (await POST(new Request('http://localhost/api/ai/parse-meal', {
  method: 'POST', headers: { 'x-macromesh-ai-consent': 'granted' }, body: JSON.stringify({ mealType: 'lunch', ...body }),
}))).json();
const label = (numbers: object) => parse({ text: 'Protein bar label', nutritionLabel: { name: 'Protein bar', ...numbers } });

it('says the barcode was not found', async () => {
  const reply = await parse({ text: 'Barcode 012345678905', barcode: '012345678905' });
  expect(reply.items).toEqual([]);
  expect(reply.clarifying_question).toBe("I couldn't find that barcode. What is the food, and how much did you have?");
});

it('trusts a complete label the person typed', async () => {
  const { items } = await label({ calories: 210, protein: 20, carbs: 22, fat: 5 });
  expect(items[0]).toMatchObject({ calories: 210, confidence_label: 'Verified' });
});

it('trusts a high-fiber label, where fiber counts for fewer calories', async () => {
  const { items } = await label({ calories: 190, protein: 21, carbs: 24, fat: 8, fiber: 14 });
  expect(items[0].confidence_label).toBe('Verified');
});

it('asks for a look when carbs and fat were left blank', async () => {
  const { items } = await label({ calories: 210, protein: 20 });
  expect(items[0].confidence_label).toBe('Needs Review');
  expect(items[0].notes).toContain('left out');
});

it('asks about the meal when the AI is down instead of failing', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'test-key');
  const response = await POST(new Request('http://localhost/api/ai/parse-meal', {
    method: 'POST', headers: { 'x-macromesh-ai-consent': 'granted' }, body: JSON.stringify({ mealType: 'lunch', text: 'grandma casserole surprise' }),
  }));
  vi.unstubAllEnvs();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ items: [] });
});
