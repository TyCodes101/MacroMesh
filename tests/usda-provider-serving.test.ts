import { afterEach, describe, expect, it, vi } from 'vitest';

import { usdaProvider } from '@/lib/nutrition/providers/usda';

const brandedFood = {
  fdcId: 123,
  gtinUpc: '012345678905',
  description: 'CREAMY CRISP PROTEIN BAR',
  brandOwner: 'EXAMPLE FOODS',
  dataType: 'Branded',
  servingSize: 55,
  servingSizeUnit: 'g',
  householdServingFullText: '1 bar (55 g)',
  foodNutrients: [
    { nutrientName: 'Energy', nutrientNumber: '1008', unitName: 'KCAL', value: 360 },
    { nutrientName: 'Protein', nutrientNumber: '1003', unitName: 'G', value: 36 },
    { nutrientName: 'Carbohydrate, by difference', nutrientNumber: '1005', unitName: 'G', value: 32 },
    { nutrientName: 'Total lipid (fat)', nutrientNumber: '1004', unitName: 'G', value: 12 },
    { nutrientName: 'Sodium, Na', nutrientNumber: '1093', unitName: 'MG', value: 400 },
  ],
};

const burritoBowlFood = {
  fdcId: 456,
  description: 'Burrito bowl, chicken, with beans and rice',
  dataType: 'Survey (FNDDS)',
  householdServingFullText: '1 cup',
  foodMeasures: [
    { disseminationText: '1 cup', gramWeight: 120 },
  ],
  foodNutrients: [
    { nutrientName: 'Energy', nutrientNumber: '1008', unitName: 'KCAL', value: 145 },
    { nutrientName: 'Protein', nutrientNumber: '1003', unitName: 'G', value: 8 },
    { nutrientName: 'Carbohydrate, by difference', nutrientNumber: '1005', unitName: 'G', value: 18 },
    { nutrientName: 'Total lipid (fat)', nutrientNumber: '1004', unitName: 'G', value: 4 },
  ],
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('USDA serving normalization', () => {
  it('converts branded per-100g nutrients to a natural serving before quantity scaling', async () => {
    vi.stubEnv('USDA_FDC_API_KEY', 'usda-test-key');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ foods: [brandedFood] }), {
      status: 200, headers: { 'content-type': 'application/json' },
    })) as unknown as typeof fetch);

    const result = await usdaProvider.lookup({
      text: '2 Example Foods Creamy Crisp protein bars',
      mealType: 'snack',
      normalizedQuery: {
        rawText: '2 Example Foods Creamy Crisp protein bars',
        normalizedText: '2 Example Foods Creamy Crisp protein bars',
        searchText: 'Example Foods Creamy Crisp protein bar',
        matchedQuery: 'Example Foods Creamy Crisp protein bar',
        quantity: 2,
        quantityUnit: 'bar',
        unitHint: 'bar',
        brandHint: 'Example Foods',
        requestedModifiers: [],
      },
    });

    expect(result?.items[0]).toMatchObject({
      quantity: 2,
      unit: 'bar',
      calories: 396,
      protein: 39.6,
      carbs: 35.2,
      fat: 13.2,
      normalizedGrams: 55,
    });
  });

  it('preserves a leading-zero barcode and returns one natural serving', async () => {
    vi.stubEnv('USDA_FDC_API_KEY', 'usda-test-key');
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ foods: [brandedFood] }), {
      status: 200, headers: { 'content-type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch);

    const result = await usdaProvider.lookupBarcode?.({ barcode: '012345678905', mealType: 'snack' });
    expect(result?.items[0]).toMatchObject({ quantity: 1, unit: 'bar', calories: 198, sourceId: '012345678905' });
    const requestBody = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body));
    expect(requestBody.query).toBe('012345678905');
  });

  it('requires review when a whole-dish query only has a cup measure', async () => {
    vi.stubEnv('USDA_FDC_API_KEY', 'usda-test-key');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ foods: [burritoBowlFood] }), {
      status: 200, headers: { 'content-type': 'application/json' },
    })) as unknown as typeof fetch);

    const result = await usdaProvider.lookup({
      text: 'Chicken burrito bowl with rice and beans',
      mealType: 'dinner',
      normalizedQuery: {
        rawText: 'Chicken burrito bowl with rice and beans',
        normalizedText: 'chicken burrito bowl with rice and beans',
        searchText: 'chicken burrito bowl rice beans',
        matchedQuery: 'Chicken Burrito Bowl Rice Beans',
        quantity: 1,
        quantityUnit: null,
        unitHint: null,
        brandHint: null,
        requestedModifiers: [],
      },
    });

    expect(result?.items[0]).toMatchObject({
      quantity: 1,
      unit: 'cup',
      calories: 174,
      confidence_label: 'Needs Review',
      review_status: 'required',
    });
    expect(result?.items[0]?.notes).toMatch(/whole bowl.*1 cup/i);
  });

  it('keeps the same USDA cup serving matched when the user explicitly requests one cup', async () => {
    vi.stubEnv('USDA_FDC_API_KEY', 'usda-test-key');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ foods: [burritoBowlFood] }), {
      status: 200, headers: { 'content-type': 'application/json' },
    })) as unknown as typeof fetch);

    const result = await usdaProvider.lookup({
      text: '1 cup chicken burrito bowl with rice and beans',
      mealType: 'dinner',
      normalizedQuery: {
        rawText: '1 cup chicken burrito bowl with rice and beans',
        normalizedText: '1 cup chicken burrito bowl with rice and beans',
        searchText: 'chicken burrito bowl rice beans',
        matchedQuery: 'Chicken Burrito Bowl Rice Beans',
        quantity: 1,
        quantityUnit: 'cup',
        unitHint: null,
        brandHint: null,
        requestedModifiers: [],
      },
    });

    expect(result?.items[0]).toMatchObject({
      quantity: 1,
      unit: 'cup',
      calories: 174,
      confidence_label: 'Matched',
    });
    expect(result?.items[0]?.review_status).not.toBe('required');
  });
});

it('uses the same Atwater energy for selection and scaling, ignoring kJ', async () => {
  vi.stubEnv('USDA_FDC_API_KEY', 'usda-test-key');
  const fruit = {
    fdcId: 1234567, description: 'Blueberries, raw', dataType: 'Foundation',
    foodNutrients: [
      { nutrientId:1062, nutrientName:'Energy', unitName:'kJ', value:240 },
      { nutrientId:2047, nutrientName:'Energy (Atwater General Factors)', unitName:'KCAL', value:64 },
      { nutrientId:2048, nutrientName:'Energy (Atwater Specific Factors)', unitName:'KCAL', value:57 },
      { nutrientId:1005, unitName:'G', value:14 },
    ],
  };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ foods:[fruit] })));
  const result = await usdaProvider.lookup({ text:'70g raw blueberries', mealType:'snack',
    normalizedQuery: { rawText:'70g raw blueberries', normalizedText:'70g raw blueberries',
      searchText:'blueberries raw', matchedQuery:'blueberries raw', quantity:70, quantityUnit:'g',
      unitHint:'g', brandHint:null, requestedModifiers:[] },
  });
  expect(result?.items[0]).toMatchObject({ quantity:70, unit:'g', calories:39.9, carbs:9.8 });
});
