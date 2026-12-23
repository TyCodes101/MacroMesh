import http from 'node:http';
import { handleDesignTour } from './ios/design-tour-fixture.mjs';

const port = Number(process.env.MACROMESH_UI_TEST_PORT || 8765);
let savedItems = [];
let savedAt = null;
let saveKey = null;

function food(name, calories, unit = 'bar') {
  const item = {
    food_name: name,
    quantity: 1,
    unit,
    calories,
    protein: 3,
    carbs: 27,
    fat: 11,
    fiber: 1,
    sugar: 21,
    sodium: 30,
    notes: 'Deterministic UI test database match.',
    is_trusted: true,
    source_type: 'GENERIC_REFERENCE',
    source_name: 'UI test nutrition database',
    confidence_label: 'Matched',
    match_type: 'exact_branded',
    provider_used: 'ui-test-provider',
    used_ai_fallback: false,
  };
  return {
    id: `ui:${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    name,
    brand: 'KitKat',
    restaurant: null,
    sourceLabel: 'Database match',
    sourceType: 'GENERIC_REFERENCE',
    sourceName: 'UI test nutrition database',
    providerId: 'ui-test-provider',
    servingQuantity: 1,
    servingUnit: unit,
    calories,
    protein: 3,
    carbs: 27,
    fat: 11,
    barcode: null,
    mealType: 'snack',
    confidenceScore: 0.9,
    estimated: false,
    needsReview: false,
    reason: null,
    sourceReusableMealId: null,
    items: [item],
  };
}

const variants = [
  food('KitKat Milk Chocolate', 210),
  food('KitKat King Size', 420, 'package'),
  food('KitKat Mini', 90),
  food('KitKat White Creme', 220),
];

function send(request, response, status, payload) {
  const path = new URL(request.url ?? '/', `http://127.0.0.1:${port}`).pathname;
  process.stdout.write(`${request.method ?? 'UNKNOWN'} ${path} -> ${status}\n`);
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(payload));
}

const server = http.createServer((request, response) => {
  const url = new URL(request.url ?? '/', `http://127.0.0.1:${port}`);
  const tour = /^\/tour\/(filled|store|empty|error|setup|export|flow-[a-z]+)(\/api\/.*)$/.exec(url.pathname);
  if (tour) {
    void handleDesignTour(request, response, tour[1], tour[2], url.searchParams.get('q') ?? '').catch(() => {
      response.writeHead(500, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: 'Design tour fixture failed.' }));
    });
    return;
  }
  if (request.method === 'GET' && url.pathname === '/api/reusable-meals') {
    return send(request, response, 200, { favoriteMeals: [], recentMeals: [] });
  }
  if (request.method === 'GET' && url.pathname === '/api/food-search') {
    return send(request, response, 200, {
      query: url.searchParams.get('q') ?? '',
      normalizedQuery: 'KitKat',
      results: variants,
      clarificationQuestion: null,
      usedResolver: true,
      usedRanking: true,
      cache: { resolverHit: false, rankingHit: false, selectedResultHit: false },
    });
  }
  if (request.method === 'POST' && url.pathname === '/api/meals') {
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      let parsed;
      try {
        parsed = JSON.parse(body || '{}');
      } catch {
        send(request, response, 400, { error: 'Invalid JSON in deterministic UI test request.' });
        return;
      }
      const key = parsed.idempotency_key;
      if (typeof key !== 'string' || !key.trim()) {
        return send(request, response, 400, { error: 'Expected a save idempotency key.' });
      }
      if (saveKey !== null) {
        if (saveKey !== key) {
          return send(request, response, 400, { error: 'The retry changed the original save key.' });
        }
        return send(request, response, 409, {
          error: 'That meal was already saved.',
          duplicate: true,
          mealId: 'ui-saved-meal',
        });
      }
      saveKey = key;
      savedItems = parsed.items ?? [];
      savedAt = new Date().toISOString();
      // Commit the meal, then let the client's request time out before responding.
      const cleanup = setTimeout(() => response.destroy(), 30_000);
      response.once('close', () => clearTimeout(cleanup));
    });
    return;
  }
  if (request.method === 'GET' && url.pathname === '/api/meals') {
    return send(request, response, 200, {
      meals: savedItems.length ? [{
        id: 'ui-saved-meal',
        mealType: 'SNACK',
        rawText: 'KitKat Milk Chocolate',
        date: savedAt,
        createdAt: savedAt,
        totalCalories: 210,
        totalProtein: 3,
        totalCarbs: 27,
        totalFat: 11,
        itemCount: 1,
        trustedCount: 1,
        estimatedCount: 0,
        items: savedItems,
      }] : [],
    });
  }
  return send(request, response, 404, { error: 'Not found in UI test server.' });
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`MacroMesh UI test server ready on ${port}\n`);
});
