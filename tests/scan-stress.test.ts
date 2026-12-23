import { afterEach, describe, expect, it, vi } from 'vitest';

import { parseNonNegativeNumber } from '@/components/meal-logger/logger-helpers';
import { buildBarcodeMissResponse } from '@/lib/ai/openai';
import { buildBarcodeLookupResult } from '@/lib/barcode-lookup';
import { buildCustomFoodSummaryFromReusableMealRecord } from '@/lib/custom-foods';
import { formatMealTitleForDisplay } from '@/lib/meal-display';
import { parseMenuModelOutput } from '@/lib/menu-scan/parse';
import { barcodeSpellings, canonicalBarcode, hasValidCheckDigit, sameBarcode } from '@/lib/nutrition/barcode';
import { openFoodFactsProvider } from '@/lib/nutrition/providers/openFoodFacts';
import { resetProviderCaches } from '@/lib/nutrition/providers/providerCache';
import { usdaProvider } from '@/lib/nutrition/providers/usda';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  resetProviderCaches();
});

const reply = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

async function scanProduct(product: Record<string, unknown>, barcode = '3017620422003') {
  vi.stubEnv('OPEN_FOOD_FACTS_ENABLED', 'true');
  vi.stubGlobal('fetch', vi.fn(async () => reply({
    status: 'success', product: { code: barcode, product_name: 'Thing', brands: 'Brand', completeness: 0.8, ...product },
  })));
  return (await openFoodFactsProvider.lookupBarcode!({ barcode, mealType: 'snack' }))?.items[0];
}

const chips = { 'energy-kcal_100g': 520, proteins_100g: 6, carbohydrates_100g: 53, fat_100g: 31 };
const cola = { 'energy-kcal_100g': 42, proteins_100g: 0, carbohydrates_100g: 10.6, fat_100g: 0 };

describe('one product, however its barcode is written', () => {
  it('treats the phone, the package and the database spellings as the same number', () => {
    expect(sameBarcode('0012345678905', '012345678905')).toBe(true);
    expect(sameBarcode('00012345678905', '12345678905')).toBe(true);
    expect(sameBarcode('012345678905', '012345678912')).toBe(false);
    expect(sameBarcode(null, null)).toBe(false);
    expect(barcodeSpellings('0012345678905')).toEqual(expect.arrayContaining(['012345678905', '12345678905', '00012345678905']));
  });

  it('expands the short code on a small can and leaves an EAN-8 alone', () => {
    expect(canonicalBarcode('04252614')).toBe('042100005264');
    expect(canonicalBarcode('96385074')).toBe('96385074');
  });

  it('notices a mistyped digit and says so', () => {
    expect(hasValidCheckDigit('012345678905')).toBe(true);
    expect(hasValidCheckDigit('012345678906')).toBe(false);
    expect(buildBarcodeMissResponse('012345678906', 'snack').clarifying_question).toMatch(/typo/);
    expect(buildBarcodeMissResponse('0012345678905', 'snack').clarifying_question).toMatch(/couldn't find/);
  });

  it('finds a food the person saved from the phone when they type the number from the package', () => {
    const saved = buildCustomFoodSummaryFromReusableMealRecord({
      id: 'custom-1',
      title: 'My Granola',
      rawText: 'Custom food: My Granola',
      items: [{
        foodName: 'My Granola', quantity: 40, unit: 'g', calories: 180, protein: 5, carbs: 20, fat: 9, fiber: 0, sugar: 0, sodium: 0,
        notes: 'Custom food barcode: 0012345678905', sourceName: 'Custom food: Home',
      }],
    });
    expect(buildBarcodeLookupResult({ barcode: '012345678905', customFoods: [saved], catalogFoods: [] }).result?.name).toBe('My Granola');
  });
});

describe('package serving sizes', () => {
  it.each([
    ['30,5 g', chips, 158.6],
    ['33 cl', cola, 138.6],
    ['330ml', cola, 138.6],
    ['12 fl oz', cola, 149],
    ['1 bag (28 g)', chips, 145.6],
  ])('reads "%s"', async (serving_size, nutriments, calories) => {
    const item = await scanProduct({ serving_size, nutriments });
    expect(item?.calories).toBeCloseTo(calories, 0);
    expect(item?.confidence_label).toBe('Matched');
  });

  it('never counts a whole box of packs as one serving', async () => {
    const item = await scanProduct({ quantity: '6 x 30 g', serving_size: '180 g', serving_quantity: 180, nutriments: chips });
    expect(item).toMatchObject({ calories: 156, confidence_label: 'Needs Review' });
  });

  it('asks for a look when the package gives no serving size', async () => {
    expect(await scanProduct({ nutriments: chips })).toMatchObject({ calories: 520, confidence_label: 'Needs Review' });
  });

  it('finds beer, where alcohol explains the calories, and still refuses a food that does not add up', async () => {
    const nutriments = { 'energy-kcal_100g': 43, proteins_100g: 0.5, carbohydrates_100g: 3.6, fat_100g: 0 };
    const serving = { serving_size: '330 ml', serving_quantity: 330 };
    expect((await scanProduct({ ...serving, categories_tags: ['en:beers'], nutriments }))?.calories).toBeCloseTo(141.9, 0);
    resetProviderCaches();
    expect(await scanProduct({ nutriments: { ...chips, 'energy-kcal_100g': 2000 } })).toBeUndefined();
  });

  async function scanUsda(food: Record<string, unknown>) {
    vi.stubEnv('USDA_FDC_API_KEY', 'test-key');
    vi.stubGlobal('fetch', vi.fn(async () => reply({ foods: [{
      fdcId: 1, description: 'COTTAGE CHEESE', brandOwner: 'Dairy Co', dataType: 'Branded', gtinUpc: '00012345678905',
      foodNutrients: [[1008, 97, 'KCAL'], [1003, 11.5, 'G'], [1005, 4.4, 'G'], [1004, 3.5, 'G']]
        .map(([nutrientId, value, unitName]) => ({ nutrientId, value, unitName })), ...food,
    }] })));
    return (await usdaProvider.lookupBarcode!({ barcode: '0012345678905', mealType: 'snack' }))?.items[0];
  }

  it.each([['1/2 cup', 0.5], ['1 1/2 cup', 1.5]])('keeps "%s" from USDA as that amount', async (householdServingFullText, quantity) => {
    const item = await scanUsda({ servingSize: 113, servingSizeUnit: 'g', householdServingFullText });
    expect(item?.quantity).toBe(quantity);
    expect(item?.calories).toBeCloseTo(109.6, 0);
  });

  it('shows a USDA row with no serving size as 100 g to check', async () => {
    expect(await scanUsda({})).toMatchObject({ quantity: 100, unit: 'g', confidence_label: 'Needs Review' });
  });
});

it('names a scanned meal after its food, not its barcode', () => {
  const foods = [{ food_name: 'Small Can Cola', quantity: 1, unit: 'can' }];
  expect(formatMealTitleForDisplay('Packaged food barcode 042100005264', foods)).toBe('Small Can Cola');
  expect(formatMealTitleForDisplay('Cola nutrition label, 93 calories, 0g protein', foods)).toBe('Small Can Cola');
  expect(formatMealTitleForDisplay('two sodas', foods)).toBe('Two Sodas');
});

describe('numbers typed from a label', () => {
  it.each([['3,5 g', 3.5], ['1/2', 0.5], ['1 1/2', 1.5], ['1,240 mg', 1240], ['0', 0]])('reads %s', (typed, value) => {
    expect(parseNonNegativeNumber(typed)).toBe(value);
  });
});

describe('menu replies that are not perfect', () => {
  const dish = (name: string, kcal: unknown, proteinG: unknown, carbsG: unknown, fatG: unknown) => ({
    name, description: null, section: 'Mains', estimate: { kcal, proteinG, carbsG, fatG, portion: null }, confidence: 'medium',
  });
  const menu = (...dishes: unknown[]) => JSON.stringify({ isMenu: true, restaurant: null, dishes });

  it('keeps the dishes it read when a long menu is cut off', () => {
    const full = menu(...Array.from({ length: 12 }, (_, index) => dish(`Dish number ${index}`, 600, 30, 60, 26)));
    const names = parseMenuModelOutput(full.slice(0, full.indexOf('Dish number 9') + 5)).dishes.map((item) => item.name);
    expect(names).toHaveLength(9);
  });

  it('keeps dishes written in other alphabets, wine, and numbers sent as text', () => {
    const parsed = parseMenuModelOutput(menu(
      dish('ラーメン', 600, 30, 60, 26), dish('カツ丼', 700, 30, 80, 28), dish('Glass of Merlot', 125, 0, 4, 0), dish('Pho', '450', '30', '55', '12'),
    ));
    expect(parsed.dishes.map((item) => item.name)).toEqual(['ラーメン', 'カツ丼', 'Glass of Merlot', 'Pho']);
  });

  it('reads a reply wrapped in a code block', () => {
    expect(parseMenuModelOutput('```json\n' + menu(dish('Fish Tacos', 600, 30, 60, 26)) + '\n```').dishes).toHaveLength(1);
  });
});
