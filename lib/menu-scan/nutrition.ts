import catalogData from '@/data/nutrition-catalog.json';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { findCatalogFoodMatch, getCatalogFoods, scaleCatalogFood } from '@/lib/nutrition/catalog';

import type { ParsedMenu } from './parse';
import type { DishConfidence, MenuDish } from './types';

const officialSourceIds = new Set(
  catalogData.sources.filter((source) => source.sourceType === 'OFFICIAL_RESTAURANT').map((source) => source.id),
);

function normalize(text: string) {
  return text.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Chains we hold official nutrition for, keyed by a normalized name. */
function officialChains() {
  const chains = new Map<string, string>();
  for (const food of getCatalogFoods()) {
    if (food.brand && officialSourceIds.has(food.sourceId)) chains.set(normalize(food.brand), food.brand);
  }
  return chains;
}

/** Maps what the photo (or the user) says the restaurant is onto a chain we have official data for. */
export function matchOfficialChain(restaurant: string | null | undefined): string | null {
  if (!restaurant) return null;
  const name = normalize(restaurant);
  if (!name) return null;
  for (const [key, brand] of officialChains()) {
    const compactKey = key.replace(/ /g, '');
    const compactName = name.replace(/ /g, '');
    if (name === key || compactName === compactKey || new RegExp(`\\b${key}\\b`).test(name)) return brand;
  }
  return null;
}

function tokens(text: string) {
  return new Set(normalize(text).split(' ').filter((token) => token.length > 1));
}

/**
 * Only accept a catalog record when it is clearly the same dish. A loose match ("white rice" for
 * "Burrito Bowl with white rice") would show official-looking numbers for the wrong food.
 */
export function findOfficialDish(dishName: string, chain: string) {
  const chainTokens = tokens(chain);
  const cleanedName = [...tokens(dishName)].filter((token) => !chainTokens.has(token)).join(' ');
  if (!cleanedName) return null;
  const match = findCatalogFoodMatch(cleanedName, chain);
  if (!match || !match.food.brand || normalize(match.food.brand) !== normalize(chain) || !officialSourceIds.has(match.food.sourceId)) {
    return null;
  }
  if (match.exactAlias) return match.food;
  const dishTokens = tokens(cleanedName);
  const best = Math.max(...[match.food.canonicalName, ...match.food.aliases].map((alias) => {
    const aliasTokens = [...tokens(alias)].filter((token) => !chainTokens.has(token));
    if (!aliasTokens.length) return 0;
    const shared = aliasTokens.filter((token) => dishTokens.has(token)).length;
    return shared / new Set([...aliasTokens, ...dishTokens]).size;
  }));
  return best >= 0.75 ? match.food : null;
}

/**
 * Photo and menu estimates run about a third low, mostly hidden fat (an NIH-run test of photo loggers,
 * 2026). A dish cooked in fat gets a tablespoon of oil unless the estimate already says it has oil or
 * butter, or the menu printed its calories.
 */
const cookedInFat = /\b(?:saut[eé]e?d?|pan[- ]?(?:fried|seared)|stir[- ]?fr(?:y|ied)|seared|grilled|roasted|griddled|blackened|scampi|fajitas?|hibachi|teppanyaki)\b/i;
const namesFat = /\b(?:oil|butter|ghee|lard|fat)\b/i;
export const COOKING_OIL = { kcal: 120, fatG: 14 };
export const cookingOilNote = 'Includes about 1 tbsp of cooking oil, which restaurants usually add.';

export function needsCookingOil(dish: { name: string; description: string | null; confidence: DishConfidence; estimate?: { portion?: string | null } | null }) {
  if (dish.confidence === 'high') return false;
  const menuText = `${dish.name} ${dish.description ?? ''}`;
  if (!cookedInFat.test(menuText)) return false;
  // "sautéed in garlic butter" on the menu: the estimate was asked to include listed sauces and fats.
  return !namesFat.test(`${menuText} ${dish.estimate?.portion ?? ''}`);
}

/** "Filet-O-Fish" under Meal Combos comes with fries and a drink, which the sandwich's own number leaves out. */
function soldAsMeal(dish: { description: string | null; section: string | null }) {
  const text = dish.description ?? '';
  return /\b(?:combos?|meals?|bundles?|box(?:es)?)\b/i.test(dish.section ?? '')
    || (/\bfries\b/i.test(text) && /\b(?:coke|coca[- ]cola|soda|soft drink|drink|beverage)\b/i.test(text));
}

const spread: Record<DishConfidence, number> = { high: 0.12, medium: 0.2, low: 0.3 };

function roundTo(value: number, step: number) {
  return Math.max(0, Math.round(value / step) * step);
}

function dishId(name: string, index: number) {
  return `${index}-${normalize(name).replace(/ /g, '-').slice(0, 40)}`;
}

function estimatedItem(name: string, kcal: number, protein: number, carbs: number, fat: number, confidence: DishConfidence, portion: string | null, restaurant: string | null): ParsedFoodItem {
  const where = restaurant ? ` at ${restaurant}` : '';
  return {
    food_name: name,
    quantity: 1,
    unit: 'serving',
    calories: kcal,
    protein,
    carbs,
    fat,
    fiber: 0,
    sugar: 0,
    sodium: 0,
    notes: `Estimated from a menu photo${where}${portion ? ` (${portion})` : ''}. Restaurant portions vary, so adjust if yours looked different.`,
    is_trusted: false,
    source_type: 'AI_ESTIMATE',
    source_name: 'AI menu estimate',
    confidence_label: 'Estimated',
    match_type: 'ai_estimate',
    original_user_text: name,
    provider_used: 'menu_scan',
    used_ai_fallback: true,
    confidence: confidence === 'high' ? 0.65 : confidence === 'medium' ? 0.5 : 0.35,
    review_status: confidence === 'low' ? 'required' : 'recommended',
  };
}

/**
 * Attaches nutrition to each dish: official chain data when the restaurant and dish both match,
 * otherwise the model's estimate, rounded and given a range so it never reads as exact.
 * Dishes with neither are dropped instead of being shown with made-up numbers.
 */
export function resolveMenuNutrition(menu: ParsedMenu, restaurantHint?: string | null) {
  const restaurant = menu.restaurant ?? restaurantHint ?? null;
  const chain = matchOfficialChain(restaurant) ?? matchOfficialChain(restaurantHint);
  const dishes: MenuDish[] = [];
  const underOtherHeading = (dish: ParsedMenu['dishes'][number]) =>
    menu.dishes.some((other) => other.name.toLowerCase() === dish.name.toLowerCase() && other.section !== dish.section);

  menu.dishes.forEach((read, index) => {
    let dish = read;
    const official = chain && !soldAsMeal(dish) ? findOfficialDish(dish.name, chain) : null;
    if (official) {
      if (dishes.some((shown) => shown.source === 'official' && shown.name.toLowerCase() === dish.name.toLowerCase())) return;
      const item = scaleCatalogFood(official, official.servingQuantity, official.servingUnit);
      const calories = Math.round(item.calories);
      dishes.push({
        id: dishId(dish.name, index),
        name: dish.name,
        description: dish.description,
        section: dish.section,
        calories,
        protein: Math.round(item.protein),
        carbs: Math.round(item.carbs),
        fat: Math.round(item.fat),
        caloriesLow: calories,
        caloriesHigh: calories,
        source: 'official',
        sourceLabel: `${chain} nutrition`,
        confidence: 'high',
        confidenceLabel: 'Verified',
        portion: `${official.servingQuantity} ${official.servingUnit}`,
        reviewItem: { ...item, original_user_text: dish.name, provider_used: 'menu_scan', used_ai_fallback: false },
      });
      return;
    }

    const { estimate } = dish;
    if (!estimate) return;
    // Two dishes both called "Fried" can't be told apart in the list or in the diary without their heading.
    if (dish.section && underOtherHeading(dish)) dish = { ...dish, name: `${dish.name} (${dish.section})` };
    const confidence = dish.confidence;
    const oil = needsCookingOil(dish);
    const calories = roundTo(estimate.kcal + (oil ? COOKING_OIL.kcal : 0), 10);
    const protein = roundTo(estimate.proteinG, 1);
    const carbs = roundTo(estimate.carbsG, 1);
    const fat = roundTo(estimate.fatG + (oil ? COOKING_OIL.fatG : 0), 1);
    const statedPortion = estimate.portion?.trim().slice(0, 60) || null;
    const portion = oil ? [statedPortion, 'about 1 tbsp cooking oil'].filter(Boolean).join(', ') : statedPortion;
    dishes.push({
      id: dishId(dish.name, index),
      name: dish.name,
      description: dish.description,
      section: dish.section,
      calories,
      protein,
      carbs,
      fat,
      caloriesLow: roundTo(calories * (1 - spread[confidence]), 10),
      caloriesHigh: roundTo(calories * (1 + spread[confidence]), 10),
      source: 'estimate',
      sourceLabel: 'AI estimate',
      confidence,
      confidenceLabel: 'Estimated',
      portion,
      reviewItem: oil
        ? (() => {
          const item = estimatedItem(dish.name, calories, protein, carbs, fat, confidence, portion, restaurant);
          return { ...item, notes: [item.notes, cookingOilNote].filter(Boolean).join(' ') };
        })()
        : estimatedItem(dish.name, calories, protein, carbs, fat, confidence, portion, restaurant),
    });
  });

  return { restaurant, chain, dishes };
}
