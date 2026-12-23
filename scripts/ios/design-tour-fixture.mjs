const mealsByScenario = new Map();
const failedEdits = new Set();
const profile = {
  name: 'Guest', age: 35, heightCm: 170, weightLbs: 150,
  goal: 'MAINTAIN', activityLevel: 'MODERATE', dailyCalorieGoal: 2200, proteinGoal: 160,
};

const adaptiveTargets = {
  settings: { enabled: false, goal: 'LOSE_WEIGHT', goalWeightLbs: 145, weeklyRateLbs: 0.5, dailyCalorieGoal: 2200, proteinGoal: 160 },
  preview: {
    mode: 'formula', confidence: 'low', trendWeightLbs: 150.4, weeklyTrendChangeLbs: null, estimatedMaintenance: 2450,
    options: {
      maintain: { calories: 2450, ratePerWeekLbs: 0 },
      lose: { calories: 2200, ratePerWeekLbs: 0.5 },
      gain: { calories: 2700, ratePerWeekLbs: 0.5 },
    },
    goalCalories: 2200, recommendedCalories: 2200, change: 0, goalReached: false,
    data: { weighIns: 3, loggedDays: 1, windowDays: 28, spanDays: 2 },
    needs: ['4 more weigh-ins', '9 more fully logged days'], summary: 'Estimated from your profile.',
  },
  lastCheckIn: null, checkInDue: false, nextCheckInDay: '2030-01-07', history: [],
};

function entry(name, calories, protein, carbs, fat, isTrusted = true) {
  return {
    food_name: name, quantity: 1, unit: 'serving', calories, protein, carbs, fat,
    is_trusted: isTrusted, source_type: isTrusted ? 'GENERIC_REFERENCE' : 'AI_FALLBACK',
    source_name: isTrusted ? 'Reference database' : 'Estimated serving',
    confidence_label: isTrusted ? 'Verified' : 'Estimated',
    notes: isTrusted ? undefined : 'Assumes one medium serving.',
  };
}

function meal(id, mealType, items) {
  const totals = Object.fromEntries(['calories', 'protein', 'carbs', 'fat'].map(key =>
    [key, items.reduce((total, item) => total + (item[key] ?? 0), 0)],
  ));
  const trustedCount = items.filter(item => item.is_trusted).length;
  return {
    id, mealType, items, rawText: items.map(item => item.food_name).join(', '),
    createdAt: new Date().toISOString(),
    totalCalories: totals.calories, totalProtein: totals.protein, totalCarbs: totals.carbs, totalFat: totals.fat,
    itemCount: items.length, trustedCount, estimatedCount: items.length - trustedCount,
  };
}

function filledDay() {
  return [
    meal('breakfast', 'BREAKFAST', [entry('Oatmeal with berries', 320, 12, 52, 7)]),
    meal('lunch', 'LUNCH', [entry('Chicken bowl', 440, 35, 44, 14, false)]),
    meal('snack', 'SNACK', [entry('Greek yogurt', 120, 15, 9, 2), entry('Protein shake', 170, 28, 10, 3)]),
    meal('dinner', 'DINNER', [entry('Salmon with rice', 400, 30, 36, 15, false)]),
  ].reverse();
}

async function readJson(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export async function handleDesignTour(request, response, scenario, path, query = '') {
  const send = (status, body, headers = {}) => {
    response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
    response.end(JSON.stringify(body));
  };
  // Each core-flow test gets its own day, so one test's saves never change another's totals.
  const isFlow = scenario.startsWith('flow-');
  const guest = { id: 'design-tour-guest', name: 'Guest', mode: 'guest' };
  const hasBearer = /^Bearer \S+$/i.test(request.headers.authorization ?? '');
  if (!mealsByScenario.has(scenario)) mealsByScenario.set(scenario, scenario === 'filled' || scenario === 'store' || isFlow ? filledDay() : []);
  const meals = mealsByScenario.get(scenario);
  const calories = meals.reduce((total, mealEntry) => total + mealEntry.totalCalories, 0);
  const trend = { latestWeightLbs: 150, changeLbs: -1, direction: 'down' };
  if (isFlow && request.method === 'PATCH' && path.startsWith('/api/meals/')) {
    const index = meals.findIndex(saved => saved.id === path.slice('/api/meals/'.length));
    const edit = await readJson(request);
    if (index < 0) return send(404, { error: 'Meal not found.' });
    if (!failedEdits.has(scenario)) {
      failedEdits.add(scenario);
      return send(503, { error: 'Saving is temporarily unavailable.' });
    }
    meals[index] = meal(meals[index].id, edit.meal_type.toUpperCase(), edit.items);
    return send(200, { meal: meals[index] });
  }
  switch (path) {
    case '/api/dashboard':
      if (scenario === 'error') return send(503, { error: 'Today is temporarily unavailable.' });
      return send(200, {
        calories, goalCalories: 2200, mealCount: meals.length,
        // The real summary lists the newest five meals without their foods.
        recentMeals: meals.slice(0, 5).map(recent => ({ ...recent, items: undefined })),
        protein: meals.reduce((total, value) => total + value.totalProtein, 0),
        carbs: meals.reduce((total, value) => total + value.totalCarbs, 0),
        fat: meals.reduce((total, value) => total + value.totalFat, 0),
        macroGoals: { calories: 2200, protein: 160, carbs: 220, fat: 73 },
        streaks: { currentStreakDays: Number(meals.length > 0), mealsLoggedThisWeek: meals.length, proteinGoalHitDaysThisWeek: 0 },
      });
    case '/api/session':
      return send(200, scenario === 'export' && !hasBearer ? {} : { user: guest });
    case '/api/session/guest':
      if (scenario !== 'export' || request.method !== 'POST') return send(404, { error: 'Not found in design tour.' });
      return send(200, { user: guest, session: { token: 'design-tour-export-guest' } });
    case '/api/account/native/export':
      if (scenario !== 'export' || request.method !== 'GET') return send(404, { error: 'Not found in design tour.' });
      if (!hasBearer) return send(401, { error: 'A native session is required.' });
      return send(200, { formatVersion: 1, account: { userId: guest.id }, meals: [] }, {
        'Cache-Control': 'no-store',
        'Content-Disposition': 'attachment; filename="macromesh-export-2026-01-01.json"',
      });
    case '/api/profile':
      return send(200, { ...profile, hasPersonalTargets: scenario !== 'setup' });
    case '/api/weight-entries':
      return send(200, {
        entries: [151.5, 150.8, 150].map((weightLbs, index) => ({
          id: String(index), weightLbs, date: new Date(Date.now() - (2 - index) * 86_400_000).toISOString(),
        })), trend,
      });
    case '/api/analytics':
      return send(200, {
        analytics: { sevenDayAverageCalories: 1780, sevenDayAverageProtein: 119,
          thirtyDayAverageCalories: 1840, macroConsistencySummary: 'A steady week.' },
        weightTrend: trend,
      });
    case '/api/adaptive-targets':
      return send(200, adaptiveTargets);
    case '/api/reusable-meals':
      return send(200, { favoriteMeals: [], recentMeals: [] });
    case '/api/food-intelligence/revalidate': {
      const { origin, mealType, items } = await readJson(request);
      return send(200, { origin, mealType, items, confidenceScore: 0.9, needsReview: false, unresolvedItems: [] });
    }
    case '/api/food-search':
      if (/latte/i.test(query)) return send(200, { query, normalizedQuery: query, results: [] });
      return send(200, { query: 'chicken', normalizedQuery: 'chicken', results: [{
        id: 'tour-combination', name: 'Chicken bowl and yogurt', mealType: 'lunch',
        sourceLabel: 'Mixed sources', servingQuantity: 1, servingUnit: 'serving',
        calories: 560, protein: 50, carbs: 53, fat: 16, confidenceScore: 0.79, needsReview: true,
        items: [entry('Chicken bowl', 440, 35, 44, 14, false), entry('Greek yogurt', 120, 15, 9, 2)],
      }] });
    case '/api/meals': {
      if (request.method !== 'POST') return send(200, { meals });
      const saved = await readJson(request);
      const savedMeal = meal(`tour-saved-meal-${meals.length}`, saved.meal_type, saved.items);
      meals.unshift(savedMeal);
      return send(200, { meal: savedMeal });
    }
    case '/api/meal-assistant': {
      if (!isFlow || request.method !== 'POST') return send(200, {});
      const { message } = await readJson(request);
      const items = /steak/i.test(message) ? [entry('Grilled steak', 300, 40, 0, 15)] : [];
      return send(200, {
        assistant_reply: items.length ? 'Added grilled steak.' : 'Something with protein would fit.',
        intent: items.length ? 'new_food_item' : 'general_chat',
        meal: { items, totals: { calories: 300, protein: 40, carbs: 0, fat: 15, fiber: 0, sugar: 0, sodium: 0 }, confidence_score: 0.9 },
        next_state: { currentMealItems: items, userCorrections: [], saved: false, mealType: 'dinner', confidenceScore: 0.9 },
      });
    }
    case '/api/events':
      return send(202, { accepted: 0 });
    default:
      return send(404, { error: 'Not found in design tour.' });
  }
}
