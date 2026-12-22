// Pure helpers, types and constants for the logger.

import { calendarDayInTimeZone } from '@/lib/calendar-day';
import type { MealAssistantState } from '@/lib/ai/mealAssistantSchema';
import { type AssistantMemorySnapshot } from '@/lib/assistant-memory';
import type { ParsedFoodItem } from '@/lib/ai/types';
import type { RecentMealQuickLog } from '@/lib/history';
import { type FavoriteMealSummary, type LoggerDraft } from '@/lib/reusable-meals';
import { type PublicNutritionLabel } from '@/lib/logger-quicklists';

export const mealTypeOptions = [
  { value: 'breakfast', label: 'Breakfast' },
  { value: 'lunch', label: 'Lunch' },
  { value: 'dinner', label: 'Dinner' },
  { value: 'snack', label: 'Snack' },
] as const;

export const promptExamples = [
  'Chipotle bowl with white rice, double chicken, cheese, corn salsa, lettuce, and green salsa',
  '42g Fairlife shake',
  '3 scrambled eggs and 2 slices of toast',
];

export type LocalAssistantAction =
  | { kind: 'none' }
  | { kind: 'barcode'; reply: string }
  | { kind: 'label'; reply: string };

export type ActionKind = 'parse' | 'save' | 'favorite' | 'removeFavorite';

export type QuickLogProps = {
  initialDraft?: LoggerDraft | null;
  favoriteMeals?: FavoriteMealSummary[];
  recentMeals?: RecentMealQuickLog[];
  seedAssistantMemory?: AssistantMemorySnapshot | null;
  nutritionPreferences?: string | null;
  userName?: string | null;
  proteinGoal?: number | null;
  dailyCalorieGoal?: number | null;
  todayProtein?: number | null;
  todayCarbs?: number | null;
  todayFat?: number | null;
  todayCalories?: number | null;
  remainingProtein?: number | null;
  remainingCarbs?: number | null;
  remainingFat?: number | null;
  remainingCalories?: number | null;
  todayMealCount?: number | null;
  /** The meal for the person's local hour, worked out on the server so both renders agree. */
  defaultMealType?: MealTypeValue;
  /** The person's calendar day, `YYYY-MM-DD`. */
  today?: string | null;
};

export type MealTypeValue = (typeof mealTypeOptions)[number]['value'];

export type ChatMessage = {
  id: string;
  role: 'assistant' | 'user';
  text: string;
  tone?: 'default' | 'success' | 'warning';
};

export type EntryMode = 'chat' | 'barcode' | 'label';
export type QuickListKind = 'favorites' | 'recents' | 'templates';

export type NutritionLabelDraft = {
  name: string;
  servingQuantity: string;
  servingUnit: string;
  calories: string;
  protein: string;
  carbs: string;
  fat: string;
  fiber: string;
  sugar: string;
  sodium: string;
};

export type ParseRequestOptions = {
  text?: string;
  barcode?: string | null;
  nutritionLabel?: ReturnType<typeof buildNutritionLabelPayload> | null;
  mode?: 'new' | 'clarification' | 'correction';
  correctionText?: string | null;
};

export function defaultNutritionLabelDraft(): NutritionLabelDraft {
  return {
    name: '',
    servingQuantity: '1',
    servingUnit: 'serving',
    calories: '',
    protein: '',
    carbs: '',
    fat: '',
    fiber: '',
    sugar: '',
    sodium: '',
  };
}

export function sumTotals(items: ParsedFoodItem[]) {
  return items.reduce(
    (acc, item) => ({
      calories: acc.calories + Number(item.calories || 0),
      protein: acc.protein + Number(item.protein || 0),
      carbs: acc.carbs + Number(item.carbs || 0),
      fat: acc.fat + Number(item.fat || 0),
      fiber: acc.fiber + Number(item.fiber || 0),
      sugar: acc.sugar + Number(item.sugar || 0),
      sodium: acc.sodium + Number(item.sodium || 0),
    }),
    { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0 },
  );
}

export function cleanPromptForReply(text: string) {
  return text
    .trim()
    .replace(/^i\s+(had|ate|drank)\s+/i, '')
    .replace(/^for\s+(breakfast|lunch|dinner|a snack),?\s*/i, '')
    .replace(/\s+/g, ' ')
    .replace(/[.?!]+$/, '');
}

export function shorten(text: string, max = 90) {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

export function sanitizeChatText(text: string) {
  return text
    .replace(/\u00e2\u20ac\u2122/g, "'")
    .replace(/\u00e2\u20ac\u0153/g, '"')
    .replace(/\u00e2\u20ac\u009d/g, '"')
    .replace(/\u00e2\u20ac\u00a6/g, '...')
    .replace(/\u00e2\u20ac\u201c/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/[\u2013\u2014]/g, '-');
}

export function buildMealReference(prompt: string, items: ParsedFoodItem[]) {
  if (items.length === 1) {
    return items[0]?.food_name ?? shorten(cleanPromptForReply(prompt) || 'that meal');
  }

  return shorten(cleanPromptForReply(prompt) || 'that meal');
}

export function buildCorrectionReference(prompt: string, items: ParsedFoodItem[]) {
  if (items.length === 1) {
    const item = items[0];
    const quantityLabel = Number.isInteger(item.quantity) ? String(item.quantity) : item.quantity.toFixed(1);
    return `${quantityLabel} ${item.food_name}`;
  }

  return buildMealReference(prompt, items);
}

export function buildTrustSentence(items: ParsedFoodItem[], estimatedCount: number) {
  if (!items.length) {
    return 'You can tweak it before saving.';
  }

  if (items.some((item) => /using your last saved values/i.test(item.notes ?? ''))) {
    return 'I used your last saved version for it.';
  }

  if (items.some((item) => item.source_type === 'OFFICIAL_RESTAURANT')) {
    return 'I found a restaurant match for it.';
  }

  if (estimatedCount === 0) {
    return 'I found a likely match for it.';
  }

  return 'This one looks estimated, so you can tweak it before saving.';
}

export function normalizeMemoryKey(text: string) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\b(i|had|have|ate|drank|from|with|and|the|a|an|for|my|usual)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildMemoryCue(prompt: string, favoriteMeals: FavoriteMealSummary[], recentMeals: RecentMealQuickLog[]) {
  const normalizedPrompt = normalizeMemoryKey(prompt);

  if (!normalizedPrompt) {
    return null;
  }

  const entries = [
    ...favoriteMeals.map((meal) => ({ title: meal.title, kind: 'favorite' as const })),
    ...recentMeals.map((meal) => ({ title: meal.title, kind: 'recent' as const })),
  ];

  const match = entries.find((entry) => {
    const normalizedTitle = normalizeMemoryKey(entry.title);
    if (!normalizedTitle) {
      return false;
    }

    return normalizedPrompt.includes(normalizedTitle) || normalizedTitle.includes(normalizedPrompt);
  });

  if (!match) {
    return null;
  }

  return match.kind === 'favorite' ? `Looks like one of your saved go-tos.` : `Looks similar to something you've logged recently.`;
}

export function cleanMealShortcut(text: string | null | undefined) {
  return (text ?? '')
    .trim()
    .replace(/^i\s+(?:had|ate|drank)\s+/i, '')
    .replace(/^for\s+(?:breakfast|lunch|dinner|a snack),?\s*/i, '')
    .replace(/\s+/g, ' ')
    .replace(/[.?!]+$/, '');
}

export function buildShortcutPrompt(text: string | null | undefined) {
  const cleaned = cleanMealShortcut(text);

  if (!cleaned) {
    return 'same as usual';
  }

  const concise = cleaned.split(',')[0]?.trim() ?? cleaned;
  return `same ${concise}`;
}

export function hashClientText(value: string) {
  let hash = 0;

  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0;
  }

  return Math.abs(hash);
}

export function chooseClientPhrase(seed: string, variants: string[]) {
  return variants[hashClientText(seed) % variants.length] ?? variants[0] ?? '';
}

export function buildTypingCopy(message: string) {
  if (/\b(?:suggest|recommend|idea|lighter|healthier|sweet|dessert|snack)\b/i.test(message)) {
    return {
      title: 'Thinking this through',
      subtitle: 'Lining up something that fits the moment.',
    };
  }

  if (/\b(?:what about|how about|carbs?|fat|protein|compare|versus|vs\b)\b/i.test(message)) {
    return {
      title: 'Staying on that thread',
      subtitle: 'Using the current meal and conversation context.',
    };
  }

  if (/\b(?:same|usual|again|repeat|yesterday)\b/i.test(message)) {
    return {
      title: 'Pulling that back in',
      subtitle: 'Checking your recent go-tos and usual meals.',
    };
  }

  if (/\b(?:protein|calories|on track|tonight|snack)\b/i.test(message)) {
    return {
      title: 'Checking today so far',
      subtitle: 'Using your goals and what you’ve logged already.',
    };
  }

  return {
    title: 'Give me a second',
    subtitle: 'I’m checking the closest match.',
  };
}

export function buildTypingSequence(message: string) {
  const first = buildTypingCopy(message);

  if (/\b(?:suggest|recommend|idea|lighter|healthier|sweet|dessert|snack)\b/i.test(message)) {
    return [
      first,
      { title: 'Still thinking', subtitle: 'Keeping it practical and easy to say yes to.' },
      { title: 'Almost there', subtitle: 'Landing on the option that fits best.' },
    ];
  }

  if (/\b(?:what about|how about|carbs?|fat|protein|compare|versus|vs\b)\b/i.test(message)) {
    return [
      first,
      { title: 'Still on it', subtitle: 'Holding the meal and today’s context together.' },
      { title: 'Almost there', subtitle: 'Making sure the answer stays on the same thread.' },
    ];
  }

  if (/\b(?:same|usual|again|repeat|yesterday)\b/i.test(message)) {
    return [
      first,
      { title: 'Checking your patterns', subtitle: 'Looking through your recent meals and usual picks.' },
      { title: 'Almost there', subtitle: 'Pulling back the closest match.' },
    ];
  }

  if (/\b(?:protein|calories|on track|tonight|snack)\b/i.test(message)) {
    return [
      first,
      { title: 'Still checking', subtitle: 'Using today’s goals and what you’ve logged so far.' },
      { title: 'Almost there', subtitle: 'Keeping the answer short and useful.' },
    ];
  }

  return [
    first,
    { title: 'Still on it', subtitle: 'Matching the meal and smoothing the details.' },
    { title: 'Almost there', subtitle: 'Getting this into a clean log.' },
  ];
}

export function buildQuickSuggestions(args: {
  favoriteMeals: FavoriteMealSummary[];
  recentMeals: RecentMealQuickLog[];
  assistantMemory?: AssistantMemorySnapshot;
  remainingProtein?: number | null;
  remainingCalories?: number | null;
  today?: string | null;
}) {
  const suggestions = [] as { id: string; label: string; prompt: string }[];
  const seen = new Set<string>();

  function pushSuggestion(label: string, prompt: string) {
    const key = `${label}:${prompt}`;
    if (seen.has(key)) {
      return;
    }

    seen.add(key);
    suggestions.push({ id: key, label, prompt });
  }

  const favorite = args.favoriteMeals[0];
  const recent = args.recentMeals[0];
  const remembered = args.assistantMemory?.recurringMeals?.[0];
  // Meals are filed under the person's calendar day, so compare day with day and not with the clock.
  const today = args.today ?? calendarDayInTimeZone(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone);
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const yesterdayMeal = args.recentMeals.find((meal) => (meal.date ?? meal.createdAt).slice(0, 10) === yesterday);

  if (favorite) {
    pushSuggestion(shorten(cleanMealShortcut(favorite.rawText ?? favorite.title) || 'Same as usual', 26), buildShortcutPrompt(favorite.rawText ?? favorite.title));
  }

  if (recent) {
    pushSuggestion(shorten(cleanMealShortcut(recent.rawText ?? recent.title) || 'Repeat recent', 26), buildShortcutPrompt(recent.rawText ?? recent.title));
  }

  if (remembered) {
    pushSuggestion(shorten(cleanMealShortcut(remembered.rawText ?? remembered.title) || 'Usual meal', 26), buildShortcutPrompt(remembered.rawText ?? remembered.title));
  }

  if (yesterdayMeal) {
    pushSuggestion('Repeat yesterday', `repeat yesterday${yesterdayMeal.mealType ? ` ${yesterdayMeal.mealType}` : ''}`.trim());
  }

  if (args.recentMeals.length >= 4) {
    pushSuggestion('Week check-in', "how's this week going?");
  }

  if (args.remainingProtein !== null && args.remainingProtein !== undefined) {
    pushSuggestion('Protein left?', 'how much protein do I have left?');
  }

  if (args.remainingCalories !== null && args.remainingCalories !== undefined) {
    pushSuggestion('Tonight idea', 'what should I eat tonight?');
  }

  return suggestions.slice(0, 4);
}

export function formatGoalValue(value: number | null | undefined, suffix = '') {
  if (value === null || value === undefined) {
    return 'Set after onboarding';
  }

  const rounded = Math.round(value);
  return `${rounded < 0 ? '+' : ''}${Math.abs(rounded).toLocaleString('en-US')}${suffix}`;
}

export function buildLoggerSnapshot(args: {
  remainingCalories?: number | null;
  remainingProtein?: number | null;
  todayMealCount?: number | null;
}) {
  return [
    {
      label: args.remainingCalories !== null && args.remainingCalories !== undefined && args.remainingCalories < 0 ? 'Over target' : 'Calories left',
      value: formatGoalValue(args.remainingCalories, ''),
      detail: args.remainingCalories !== null && args.remainingCalories !== undefined && args.remainingCalories < 0 ? 'Still useful data' : 'For today',
    },
    {
      label: 'Protein left',
      value: formatGoalValue(args.remainingProtein, 'g'),
      detail: 'Toward your goal',
    },
    {
      label: 'Meals today',
      value: String(args.todayMealCount ?? 0),
      detail: 'Logged so far',
    },
  ];
}

export function shouldShowStarterPanel(args: {
  itemsLength: number;
  entryMode: EntryMode;
  clarifyingQuestion: string | null;
  loading: boolean;
  chatHistoryLength: number;
}) {
  return args.itemsLength === 0 && args.entryMode === 'chat' && !args.clarifyingQuestion && !args.loading && args.chatHistoryLength <= 1;
}

// Only a message that is nothing but a mode command opens a panel. Any other text goes to the assistant,
// so a meal such as "snap peas and this chicken" or "use the label, 2 servings" is never swallowed here.
const barcodeCommand = /^(?:(?:scan|use|open|check)\s+(?:a\s+|the\s+|my\s+)?)?barcode(?:\s+(?:mode|scanner))?\s*[.!?]*$/i;
const labelCommand = /^(?:(?:scan|use|open|read|enter)\s+(?:a\s+|the\s+|my\s+)?)?(?:nutrition\s+)?label(?:\s+mode)?\s*[.!?]*$/i;

export function detectLocalAssistantAction(message: string): LocalAssistantAction {
  const normalized = message.trim().replace(/\s+/g, ' ');

  if (barcodeCommand.test(normalized)) {
    return {
      kind: 'barcode',
      reply: 'Barcode mode is open. Scan it or type the digits and I’ll check the packaged-food match first.',
    };
  }

  if (labelCommand.test(normalized)) {
    return {
      kind: 'label',
      reply: 'Label mode is open. Drop in the numbers and I’ll turn it into a clean packaged-food entry.',
    };
  }

  return { kind: 'none' };
}

export function waitForAssistantBeat(ms: number) {
  if (process.env.NODE_ENV === 'test' || ms <= 0) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

export function createChatMessage(role: ChatMessage['role'], text: string, options?: Pick<ChatMessage, 'tone'>): ChatMessage {
  return {
    id: `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    role,
    text: sanitizeChatText(text),
    tone: options?.tone ?? 'default',
  };
}

export function buildInitialAssistantMessage(options: {
  firstName?: string | null;
  editingMealId?: string | null;
  sourceReusableMealId?: string | null;
}) {
  if (options.editingMealId) {
    return 'I pulled up that saved meal. Make any changes you want, then save it again.';
  }

  if (options.sourceReusableMealId) {
    return 'I pulled up that favorite. You can log it as-is or tweak it first.';
  }

  return `Hey${options.firstName ? ` ${options.firstName}` : ''}, what'd you eat today?`;
}

export function buildInitialAssistantState(args: {
  initialDraft?: LoggerDraft | null;
  mealType: 'breakfast' | 'lunch' | 'dinner' | 'snack';
  userName?: string | null;
}): MealAssistantState {
  return {
    currentMealItems: args.initialDraft?.items ?? [],
    pendingClarification: null,
    lastAssistantQuestion: null,
    userCorrections: [],
    saved: false,
    mealType: args.initialDraft?.mealType ?? args.mealType,
    userName: args.userName ?? null,
    currentMealText: args.initialDraft?.rawText ?? null,
    confidenceScore: args.initialDraft?.confidenceScore ?? 0.82,
    sourceReusableMealId: args.initialDraft?.sourceReusableMealId ?? null,
    editingMealId: args.initialDraft?.editingMealId ?? null,
  };
}

export function buildManualItem(): ParsedFoodItem {
  return {
    food_name: 'Custom item',
    quantity: 1,
    unit: 'serving',
    calories: 0,
    protein: 0,
    carbs: 0,
    fat: 0,
    fiber: 0,
    sugar: 0,
    sodium: 0,
    notes: 'Added manually before saving.',
    is_trusted: false,
    source_type: 'AI_ESTIMATE',
    source_name: 'Manual adjustment',
    catalog_food_id: null,
  };
}

export function buildAssistantEstimateCopy({
  prompt,
  items,
  totalCalories,
  totalProtein,
  estimatedCount,
  mode,
  memoryCue,
}: {
  prompt: string;
  items: ParsedFoodItem[];
  totalCalories: number;
  totalProtein: number;
  estimatedCount: number;
  mode?: 'initial' | 'correction';
  memoryCue?: string | null;
}) {
  const mealReference = buildMealReference(prompt, items);
  const trustSentence = buildTrustSentence(items, estimatedCount);
  const proteinNote = totalProtein >= 20 ? ` with about ${Math.round(totalProtein)}g protein` : '';
  const cuePrefix = memoryCue ? `${memoryCue} ` : '';

  if (mode === 'correction') {
    return `Got you, I updated that to ${buildCorrectionReference(prompt, items)}. That's about ${Math.round(totalCalories)} calories total${proteinNote}. ${trustSentence}`;
  }

  if (/fairlife|core power|shake|protein shake/i.test(mealReference)) {
    return `${cuePrefix}That should be ${mealReference}. I've got it around ${Math.round(totalCalories)} calories${proteinNote}. ${trustSentence}`;
  }

  return `${cuePrefix}Got it, that looks like ${mealReference}. I've got it around ${Math.round(totalCalories)} calories${proteinNote}. ${trustSentence}`;
}

export function parseNonNegativeNumber(value: string) {
  const normalized = value.trim();

  if (!normalized) {
    return null;
  }

  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return null;
  }

  return parsed;
}

export function buildBarcodePrompt(barcode: string) {
  return `Packaged food barcode ${barcode}`;
}

export function toPublicNutritionLabel(label: string): PublicNutritionLabel {
  const normalized = label.trim();
  if (normalized === 'Verified' || normalized === 'Matched' || normalized === 'Estimated' || normalized === 'Needs Review') {
    return normalized;
  }

  return 'Needs Review';
}

export function buildNutritionLabelPrompt(label: NutritionLabelDraft) {
  const name = label.name.trim() || 'Packaged food';
  const calories = parseNonNegativeNumber(label.calories);
  const protein = parseNonNegativeNumber(label.protein);

  return `${name} nutrition label${calories !== null ? `, ${Math.round(calories)} calories` : ''}${protein !== null ? `, ${protein}g protein` : ''}`;
}

export function buildNutritionLabelPayload(label: NutritionLabelDraft) {
  const calories = parseNonNegativeNumber(label.calories);

  if (calories === null) {
    return null;
  }

  return {
    name: label.name.trim() || null,
    servingQuantity: parseNonNegativeNumber(label.servingQuantity) ?? 1,
    servingUnit: label.servingUnit.trim() || 'serving',
    calories,
    protein: parseNonNegativeNumber(label.protein),
    carbs: parseNonNegativeNumber(label.carbs),
    fat: parseNonNegativeNumber(label.fat),
    fiber: parseNonNegativeNumber(label.fiber),
    sugar: parseNonNegativeNumber(label.sugar),
    sodium: parseNonNegativeNumber(label.sodium),
  };
}

/** The meal people usually log at this hour, in `timeZone` or on this device's clock. */
export function getDefaultMealType(timeZone?: string | null): MealTypeValue {
  const hour = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: timeZone ?? undefined }).format(new Date()));

  if (hour >= 5 && hour < 11) return 'breakfast';
  if (hour >= 11 && hour < 16) return 'lunch';
  if (hour >= 16 && hour < 22) return 'dinner';
  return 'snack';
}

const unsavedMealKey = 'macromesh.unsaved-meal';
const unsavedMealHours = 12;

export type UnsavedMeal = {
  items: ParsedFoodItem[];
  assistantState: MealAssistantState;
  chatHistory: ChatMessage[];
  mealType: MealTypeValue;
  prompt: string;
  confidenceScore: number;
  sourceReusableMealId: string | null;
  saveAttempt: { draft: string; key: string } | null;
};

/** A meal that was being checked when this tab reloaded or left the page. An old one is not brought back. */
export function readUnsavedMeal(): UnsavedMeal | null {
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(unsavedMealKey) ?? 'null') as (UnsavedMeal & { at: number }) | null;
    if (!stored?.items?.length || !stored.assistantState || !Array.isArray(stored.chatHistory)) return null;
    return Date.now() - stored.at < unsavedMealHours * 3_600_000 ? stored : null;
  } catch {
    return null;
  }
}

export function writeUnsavedMeal(meal: UnsavedMeal | null) {
  try {
    if (meal) window.sessionStorage.setItem(unsavedMealKey, JSON.stringify({ ...meal, at: Date.now() }));
    else window.sessionStorage.removeItem(unsavedMealKey);
  } catch {
    // Storage is blocked or full. The meal stays on screen.
  }
}

const unsentTextKey = 'macromesh.unsent-meal';

export function readUnsentText() {
  try {
    return window.sessionStorage.getItem(unsentTextKey) ?? '';
  } catch {
    return '';
  }
}

export function writeUnsentText(text: string) {
  try {
    if (text.trim()) window.sessionStorage.setItem(unsentTextKey, text);
    else window.sessionStorage.removeItem(unsentTextKey);
  } catch {
    // Storage is blocked or full. The text stays in the box.
  }
}
