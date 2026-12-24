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

const reviewRecap =
  /^(?:Ready to review|Reviewing) [^!?\n]+ for (?:breakfast|lunch|dinner|snack): (\d+) calories, P\d+g C\d+g F\d+g\. ([^.?!\n]+)\. Save when ready\.$/;

/** The review under a reply already lists the foods and macros, so a plain recap shrinks to its total. The iPhone app does the same. */
export function shortenReviewRecap(text: string) {
  return text.replace(reviewRecap, 'About $1 calories. $2.');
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

/** What the chat says while a reply is on its way. */
export function buildTypingCopy(message: string) {
  if (/\b(?:suggest|recommend|ideas?|lighter|healthier)\b/i.test(message)) return 'Finding ideas…';
  if (/\b(?:same|usual|again|repeat|yesterday)\b/i.test(message)) return 'Checking your recent meals…';
  if (/\b(?:how much|on track|left)\b/i.test(message)) return 'Checking your day…';
  return 'Looking up your food…';
}

export function buildQuickSuggestions(args: {
  favoriteMeals: FavoriteMealSummary[];
  recentMeals: RecentMealQuickLog[];
  assistantMemory?: AssistantMemorySnapshot;
  remainingProtein?: number | null;
  remainingCalories?: number | null;
  today?: string | null;
}) {
  const suggestions = [] as { id: string; label: string; prompt: string; food?: string }[];
  const seen = new Set<string>();

  function pushSuggestion(label: string, prompt: string, food?: string) {
    const key = `${label}:${prompt}`;
    if (seen.has(key)) {
      return;
    }

    seen.add(key);
    suggestions.push({ id: key, label, prompt, food });
  }

  const favorite = args.favoriteMeals[0];
  const remembered = args.assistantMemory?.recurringMeals?.[0];
  // Meals are filed under the person's calendar day, so compare day with day and not with the clock.
  const today = args.today ?? deviceDay();
  const yesterday = new Date(Date.parse(`${today}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const yesterdayMeal = args.recentMeals.find((meal) => (meal.date ?? meal.createdAt).slice(0, 10) === yesterday);

  if (favorite) {
    pushSuggestion(shorten(cleanMealShortcut(favorite.rawText ?? favorite.title) || 'Same as usual', 26), buildShortcutPrompt(favorite.rawText ?? favorite.title), favorite.title);
  }

  // Recent meals have their own list above the text box.
  if (remembered && !args.recentMeals.length) {
    pushSuggestion(shorten(cleanMealShortcut(remembered.rawText ?? remembered.title) || 'Usual meal', 26), buildShortcutPrompt(remembered.rawText ?? remembered.title), remembered.title);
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
      reply: 'Type the digits under the barcode.',
    };
  }

  if (labelCommand.test(normalized)) {
    return {
      kind: 'label',
      reply: 'Type the numbers from the label. Only calories are required.',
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
  // Copied from a package: "3,5 g", "<1g", "1/2" and "1,240 mg" are all numbers.
  const text = value.trim().replace(/\s*(?:g|mg|kcal|cal|calories)$/i, '');
  const fraction = text.match(/^(?:(\d+)\s+)?(\d+)\s*\/\s*([1-9]\d*)$/);
  if (fraction) return Number(fraction[1] ?? 0) + Number(fraction[2]) / Number(fraction[3]);
  if (/^(?:<|less than)\s*1$/i.test(text)) return 0.5;
  const normalized = /^[1-9]\d{0,2}(?:,\d{3})+$/.test(text) ? text.replace(/,/g, '') : text.replace(',', '.');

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
    servingQuantity: parseNonNegativeNumber(label.servingQuantity) || 1,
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

/** Today on this device's own clock. */
export function deviceDay() {
  return calendarDayInTimeZone(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone);
}

/** A meal belongs to the day it was entered, also when it is saved after midnight. Null while it is still that day. */
export function earlierMealDay(mealDay: string | null) {
  return mealDay && mealDay < deviceDay() ? mealDay : null;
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
  /** The day it was entered. */
  day?: string | null;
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
