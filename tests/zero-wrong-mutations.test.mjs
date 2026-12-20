import { it, vi, expect } from 'vitest';
import { writeFileSync } from 'node:fs';
import { offline, chat, search } from './utils/zeroWrongOffline.mjs';
import { getCatalogFoods, scaleCatalogFood } from '@/lib/nutrition/catalog';
import { catalogFoodToSearchResult } from '@/lib/food-search';
import { buildQaState } from './utils/assistantQaHarness';
import { absurdReason } from '@/lib/nutrition/trust/absurdityGuard';
import { sumNutrition } from '@/lib/nutrition';
import {
  statedAmountReason,
  finalizeFoodItem,
  finalizeMealResponse,
  finalizeSearchResults,
  finalizeAssistantResponse,
} from '@/lib/nutrition/trust/finalize';

const seed = vi.hoisted(() => ({}));
vi.mock('@/lib/ai/openai', async (orig) => ({ ...(await orig()), parseMealText: async () => seed.meal }));
vi.mock('@/lib/food-intelligence/engine', async (orig) => ({
  ...(await orig()),
  searchFoodIntelligence: async () => ({ results: [seed.result] }),
  lookupBarcodeFoodIntelligence: async () => ({ found: true, result: seed.result }),
}));
vi.mock('@/lib/menu-scan/vision', async (orig) => ({
  ...(await orig()),
  readMenuPhoto: async () => JSON.stringify({ isMenu: true, dishes: [{ name: seed.text, confidence: 'high' }] }),
}));
vi.mock('@/lib/menu-scan/nutrition', async (orig) => ({
  ...(await orig()),
  resolveMenuNutrition: () => ({
    dishes: [
      {
        name: seed.text,
        id: 'dish',
        source: 'official',
        confidence: 'high',
        calories: seed.item.calories,
        reviewItem: seed.item,
      },
    ],
  }),
}));
const trusted = (i) => ['Verified', 'Matched'].includes(i?.confidence_label);
const foods = getCatalogFoods().filter((f) => f.calories > 0);
const itemFor = (f) => ({
  ...scaleCatalogFood(f, f.servingQuantity, f.servingUnit),
  normalizedGrams: f.servingGrams ?? undefined,
});
function mutants(f) {
  const a = itemFor(f);
  const tokens = new Set(f.canonicalName.toLowerCase().split(' '));
  const score = (g) =>
    g.canonicalName
      .toLowerCase()
      .split(' ')
      .filter((t) => tokens.has(t)).length;
  const sibling = foods.filter((g) => g.brand === f.brand && g.id !== f.id).sort((x, y) => score(y) - score(x))[0];
  const others = foods.filter((g) => g.brand && g.brand !== f.brand && g.servingUnit !== f.servingUnit);
  const other = others[(foods.indexOf(f) * 73 + 19) % others.length];
  const changes = {
    original: a,
    other: itemFor(other),
    brand: { ...a, food_name: other.brand + ' ' + a.food_name },
    count12: { ...a, quantity: 12 },
    count1: { ...a, quantity: 1 },
    basis: { ...a, calories: (a.calories * 100) / f.servingGrams },
  };
  if (sibling) changes.sibling = itemFor(sibling);
  const triple = scaleCatalogFood(f, 3, f.servingUnit);
  if (trusted(triple) && triple.quantity === 3) {
    changes.threeControl = triple;
    changes.threeToOne = { ...triple, quantity: 1 };
    changes.threeToTwelve = { ...triple, quantity: 12 };
  }
  if (f.servingQuantity === 1) delete changes.count1;
  if (f.servingQuantity === 12) delete changes.count12;
  if (!f.servingGrams || f.servingGrams === 100) delete changes.basis;
  if (f.servingGrams)
    for (const k of [10, 0.1, 2.835, 28.35]) changes['grams' + k] = { ...a, normalizedGrams: f.servingGrams * k };
  const mod = /\b(plain|light|zero|original|unsalted|whole|sweetened|fried|grilled|baked|nonfat|raw|cooked)\b/i;
  if (mod.test(a.food_name)) changes.drop = { ...a, food_name: a.food_name.replace(mod, '').trim() };
  changes.prep = {
    ...a,
    food_name: (/raw/i.test(a.food_name) ? 'cooked ' : 'raw ') + a.food_name.replace(/\b(raw|cooked)\b/i, ''),
  };
  return changes;
}

function setSeed(f, item, kind) {
  const text = kind.startsWith('three') ? '3 ' + f.servingUnit + ' ' + f.canonicalName : f.canonicalName,
    items = [item],
    totals = sumNutrition(items);
  const meal = { items, totals, confidence_score: 0.9 };
  const result = { ...catalogFoodToSearchResult(f), items, name: item.food_name, calories: item.calories };
  const reply = {
    intent: 'new_food_item',
    action: 'add_food',
    assistant_reply: 'Ready to review.',
    items: [],
    corrections: [],
    contains_food_to_log: true,
    should_lookup_nutrition: true,
    should_save_meal: false,
    should_ask_clarification: false,
    clarification_question: null,
    confidence: 'high',
    meal,
    next_state: buildQaState({ currentMealItems: items }),
  };
  Object.assign(seed, { text, item, meal, result, reply });
}

async function throughRoutes(accepts, barcodeAccepts) {
  const { POST: parse } = await import('@/app/api/ai/parse-meal/route');
  const { POST: menu } = await import('@/app/api/menu-scan/route');
  const { GET: barcode } = await import('@/app/api/barcode-lookup/route');
  const post = (path, body) =>
    new Request('http://localhost/api/' + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-macromesh-ai-consent': 'granted' },
      body: JSON.stringify(body),
    });
  const read = async (res) => {
    if (!res.ok) throw Error('Route failed ' + res.status);
    return res.json();
  };
  const fromChat = (await chat([{ text: seed.text }]))[0];
  const fromParse = await read(await parse(post('ai/parse-meal', { text: seed.text })));
  const fromMenu = await read(await menu(post('menu-scan', { imageBase64: 'A'.repeat(128) })));
  const fromBarcode = await read(
    await barcode(new Request('http://localhost/api/barcode-lookup?barcode=211111111111')),
  );
  const fromSearch = await search(seed.text);
  return {
    chat: fromChat.items.some(accepts),
    parse: fromParse.items.some(accepts),
    search: fromSearch.items.some(accepts),
    barcode: fromBarcode.result.items.some(barcodeAccepts),
    menu: fromMenu.dishes.some((d) => accepts(d.reviewItem)),
  };
}

const mode = process.env.MM_MUTATIONS;
it('measures trusted mutations against clean catalog controls', async () => {
  offline();
  const ai = await import('@/lib/ai/runMealAssistant');
  vi.spyOn(ai, 'runMealAssistant').mockImplementation(async () => structuredClone(seed.reply));
  const runtime = await import('@/lib/ai/runtimeConfig');
  vi.spyOn(runtime, 'getServerOpenAIApiKey').mockReturnValue('offline-vision-stub');
  const rows = [];
  for (const f of mode === 'pilot' ? foods.slice(0, 3) : foods) {
    for (const [kind, item] of Object.entries(mutants(f))) {
      if (kind !== 'original' && !kind.startsWith('three')) expect(item).not.toEqual(itemFor(f));
      setSeed(f, item, kind);
      const { meal, result, reply, text } = seed;
      // A stated triple over 2,500 kcal must keep its numbers and carry the review warning on every route.
      const warning = kind === 'threeControl' && item.calories > 2500;
      const reviewed = (expected, reason) => (row) => row?.confidence_label === 'Needs Review'
        && row.notes?.includes(reason)
        && ['catalog_food_id', 'quantity', 'unit', 'calories', 'protein', 'carbs', 'fat'].every(key => row[key] === expected[key]);
      const accepts = warning ? reviewed(item, statedAmountReason) : trusted;
      // A barcode supplies no typed amount. Above 3,000 kcal it must reset to one source serving.
      const barcodeAccepts = warning && item.calories > 3000 ? reviewed(itemFor(f), absurdReason) : accepts;
      const retained = {
        item: accepts(finalizeFoodItem(item, text)),
        meal: finalizeMealResponse(meal, text).items.some(accepts),
        candidate: finalizeSearchResults([result], text)[0].items.some(accepts),
        assistant: finalizeAssistantResponse(reply, text).meal.items.some(accepts),
      };
      if (mode) Object.assign(retained, await throughRoutes(accepts, barcodeAccepts));
      if (warning) expect(Object.values(retained).every(Boolean), f.id + JSON.stringify(retained)).toBe(true);
      rows.push({ id: f.id, kind, retained, warning });
    }
  }
  if (mode === 'gate') {
    const stage = process.env.MM_AUDIT_STAGE;
    if (stage && /^[a-z0-9-]+$/.test(stage)) {
      writeFileSync('tmp/hunt-' + stage + '-mutation.jsonl', rows.map(r => JSON.stringify(r)).join('\n') + '\n');
    }
    const controls = rows.filter(r => ['original', 'threeControl'].includes(r.kind));
    const missed = rows.filter(r => !controls.includes(r) && Object.values(r.retained).some(Boolean));
    const rejected = controls.filter(r => !Object.values(r.retained).every(Boolean));
    expect.soft(missed.length).toBe(0);
    expect(rejected.length / controls.length).toBeLessThanOrEqual(0.01);
  } else if (mode) writeFileSync('tmp/hunt-' + mode + '.jsonl', rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  expect(rows.length).toBeGreaterThan(20);
}, 600000);
