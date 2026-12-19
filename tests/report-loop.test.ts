import { expect, it, vi, afterEach } from 'vitest';
import { POST } from '@/app/api/food-reports/route';
import { mealDecision, decisionSteps } from '@/lib/mealDecision';
import { buildFeedbackDigest, renderFeedbackDigest } from '@/lib/nutrition/trust/feedbackDigest';
import { draftReview, reportFixture } from '../scripts/report-fixture.mjs';
import { createQaItem } from './utils/assistantQaHarness';
import { scaleCatalogFood, findCatalogFoodById } from '@/lib/nutrition/catalog';
import { chosenFoodToRemember } from '@/lib/ai/foodChoice';
import { findLearnedFood } from '@/lib/nutrition/learnedFoods';

const db = vi.hoisted(() => ({ findFirst:vi.fn(), create:vi.fn() }));
vi.mock('@/lib/prisma', () => ({prisma:{meal:db,appEvent:db}}));
vi.mock('@/lib/rate-limit/policy', () => ({limitRequest:async () => null}));
vi.mock('@/lib/current-user', () => ({getCurrentUserId: async () => 'owner'}));
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

const send = () => POST(new Request('http://localhost/api/food-reports', {method:'POST',
  body:JSON.stringify({ platform:'ios', mealId:'m', food:"McDonald's McChicken" , reason:'wrong_food', note:'I meant a McDouble' }) }));

it('keeps the selected decision and voluntary note through storage and the private digest',async () => {
  vi.stubEnv('DATABASE_URL','mock');
  const item = scaleCatalogFood(findCatalogFoodById('mcdonalds_mcchicken')!,1);
  const steps = decisionSteps(item,{provider:'catalog',repaired:[]});
  const record = mealDecision('save',[item],[steps]);
  db.findFirst.mockResolvedValueOnce({items:[{foodName:item.food_name,quantity:item.quantity,unit:item.unit,calories:item.calories,nutritionSourceType:item.source_type}],decisions:[record]});
  expect(await (await send()).json()).toEqual({accepted:true});
  expect(db.findFirst.mock.calls[0][0].where).toEqual({id:'m',userId:'owner'});
  const digest = buildFeedbackDigest([db.create.mock.calls[0][0].data],{from:new Date(0),to:new Date()});
  expect(digest.totals).toMatchObject({reports:1,notes:1});
  expect(digest.details[0]).toMatchObject({note:'I meant a McDouble',decision:{steps,source:item.source_type,label:item.confidence_label,basis:item.nutrition_basis?.type ?? null}});
  expect(renderFeedbackDigest(digest)).not.toContain('I meant a McDouble');
  db.findFirst.mockResolvedValueOnce(null);
  expect((await send()).status).toBe(404);
  expect(db.create).toHaveBeenCalledOnce();
});

it('exports only approved food words and a new identifier', () => {
  const fixture = reportFixture({foodKey:'Alice chicken rice',id:'secret',userId:'abc',installId:'device',note:'Alice@example.org private',decision:{food:'Alice'}});
  expect(fixture).toEqual({id:expect.stringMatching(/^report-[0-9a-f-]+$/),category:'report',turns:[{text:'chicken rice',expect:null}]});
  expect(draftReview(fixture)).toMatchObject({ active: false, action: 'review', recordMatch: 'chicken rice', reportRef: fixture.id });
  expect(() => reportFixture({foodKey:'alice@example.com'})).toThrow();
});

it('learns a reported replacement only after a confirmed choice, never a quantity change', () => {
  const old = {...createQaItem({food_name:'Chicken sandwich', calories:400}), confidence_label:'Needs Review' as const,
    notes:"This record may not be the food you named. Check it's the right item before saving.",is_trusted:false};
  const answer = createQaItem({food_name:'Chick-fil-A Chicken Sandwich',calories:420,protein:29,carbs:41,fat:18,source_type:'OFFICIAL_RESTAURANT'});
  const learned = chosenFoodToRemember('chicken sandwich',[old],[answer]);
  expect(learned).not.toBeNull();
  expect(findLearnedFood({name:'chicken sandwich',brand:null,quantity:1,unit:null},[learned!])?.foodName).toBe(answer.food_name);
  expect(chosenFoodToRemember('chicken sandwich',[old],[{...old,quantity:2}])).toBeNull();
});
