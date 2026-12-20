import type { MealAssistantItem, MealAssistantState } from '@/lib/ai/mealAssistantSchema';
import type { ParsedMealResponse } from '@/lib/ai/types';
import { buildQaMealResponse, createQaItem } from './assistantQaHarness';
import { buildItemLookupText } from '@/lib/ai/runMealAssistant';
import { normalizeFoodQuery } from '@/lib/nutrition/normalizeFoodQuery';
import { usdaTableProvider } from '@/lib/nutrition/providers/usdaTable';

/**
 * A strict stand-in for USDA used only by the route-level offline corpus (`npm run qa:corpus`).
 * Unlike `resolveQaNutrition` it matches whole words, honors modifiers that change the food
 * ("egg white" is not egg, "rice cakes" is not rice, "cheeseburger" is not cheese), ignores
 * branded and restaurant phrases, and only answers in units it knows. Anything else returns
 * null so the app's own catalog, fallback and questions decide, as they would with USDA down.
 */
type Rule = {
  name: string;
  all: string[];
  none: string[];
  units: Record<string, number>;
  per: { calories: number; protein: number; carbs: number; fat: number };
};

const SERVING = ['', 'serving', 'servings'];
const rules: Rule[] = [
  { name: 'Eggs', all: ['egg'], none: ['white', 'whites', 'eggo', 'salad', 'roll', 'rolls', 'noodle', 'noodles', 'nog', 'muffin', 'mcmuffin', 'sandwich', 'fried rice', 'drop'],
    units: Object.fromEntries([...SERVING, 'egg', 'eggs', 'large egg', 'large eggs', 'large'].map(u => [u, 1])), per: { calories: 72, protein: 6.3, carbs: 0.4, fat: 4.8 } },
  { name: 'White rice, cooked', all: ['rice'], none: ['cake', 'cakes', 'crispy', 'krispies', 'puffed', 'fried', 'pudding', 'brown', 'bowl', 'burrito', 'chex', 'milk', 'noodle', 'noodles', 'spanish', 'cilantro', 'lime', 'cauliflower'],
    units: { cup: 1, cups: 1, c: 1 }, per: { calories: 205, protein: 4.3, carbs: 45, fat: 0.4 } },
  { name: 'Chicken breast, grilled', all: ['chicken', 'breast'], none: ['pot', 'pie', 'nugget', 'nuggets', 'mcnuggets', 'orange', 'sandwich', 'salad', 'fried', 'breaded', 'tender', 'tenders', 'wrap'],
    units: { oz: 28.35 / 100, ounce: 28.35 / 100, ounces: 28.35 / 100, g: 0.01, gram: 0.01, grams: 0.01 }, per: { calories: 165, protein: 31, carbs: 0, fat: 3.6 } },
  { name: 'Blueberries', all: ['blueberries'], none: ['muffin', 'muffins', 'pancake', 'pancakes', 'pie', 'bagel', 'waffle', 'waffles', 'yogurt', 'dried'],
    units: { cup: 1, cups: 1, c: 1 }, per: { calories: 84, protein: 1.1, carbs: 21, fat: 0.5 } },
  { name: 'Peanut butter', all: ['peanut', 'butter'], none: ['cup', 'cups', 'reese', "reese's", 'reeses', 'cookie', 'cookies', 'cracker', 'crackers', 'sandwich', 'jelly', 'powdered', 'pb2', 'bar'],
    units: { tbsp: 1, tablespoon: 1, tablespoons: 1 }, per: { calories: 94, protein: 3.6, carbs: 3.6, fat: 8 } },
  { name: 'Greek yogurt, plain nonfat', all: ['greek', 'yogurt'], none: ['bar', 'parfait', 'frozen', 'dip', 'chobani', 'oikos', 'fage', 'vanilla', 'strawberry', 'honey', 'whole', 'full'],
    units: { cup: 1.3, cups: 1.3, c: 1.3, container: 1, containers: 1, ...Object.fromEntries(SERVING.map(u => [u, 1])) }, per: { calories: 100, protein: 17, carbs: 6, fat: 0.7 } },
  { name: 'Low-fat cottage cheese', all: ['cottage', 'cheese'], none: ['pancake', 'pancakes', 'full', 'whole', 'good culture'],
    units: { cup: 1, cups: 1, c: 1 }, per: { calories: 180, protein: 25, carbs: 8, fat: 5 } },
  { name: 'Oatmeal, cooked', all: ['oatmeal'], none: ['cookie', 'cookies', 'bar', 'bars', 'cream pie', 'raisin', 'instant', 'packet', 'packets'],
    units: { cup: 1, cups: 1, c: 1 }, per: { calories: 166, protein: 5.9, carbs: 28, fat: 3.6 } },
];

const words = (text: string) => ` ${text.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim()} `;
const has = (text: string, word: string) => text.includes(` ${word} `);

export async function resolveCorpusNutrition(args: { item: MealAssistantItem; mealType: MealAssistantState['mealType'] }): Promise<ParsedMealResponse | null> {
  if (args.item.brand) return null;
  // The bundled USDA table ships with the app and needs no network, so it answers here as in production.
  const text = buildItemLookupText(args.item);
  const table = await usdaTableProvider.lookup({ text, mealType: args.mealType, normalizedQuery: normalizeFoodQuery(text) });
  if (table?.items.length) return table;
  const phrase = words([...(args.item.modifiers ?? []), args.item.name].join(' '));
  const unit = (args.item.unit ?? '').toLowerCase().trim();
  const rule = rules.find(r => r.all.every(w => has(phrase, w)) && !r.none.some(w => has(phrase, w)));
  if (!rule || !(unit in rule.units)) return null;
  const quantity = args.item.quantity || 1;
  const factor = quantity * rule.units[unit];
  const round = (n: number) => Math.round(n * factor * 10) / 10;
  return buildQaMealResponse([createQaItem({
    food_name: rule.name, quantity, unit: unit || 'serving',
    calories: Math.round(rule.per.calories * factor), protein: round(rule.per.protein), carbs: round(rule.per.carbs), fat: round(rule.per.fat),
    source_type: 'GENERIC_REFERENCE', source_name: 'USDA FoodData Central (corpus stand-in)',
  })], args.mealType);
}
