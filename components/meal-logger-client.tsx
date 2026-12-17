'use client';

import Link from 'next/link';
import { DATA_USE_PATH, PRIVACY_POLICY_PATH, TERMS_PATH } from '@/lib/legal';
import { aiConsentHeader, readAiConsent, writeAiConsent } from '@/lib/ai-consent-client';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useRouter } from 'next/navigation';
import clsx from 'clsx';
import {
  ArrowLeft,
  LoaderCircle,
  Plus,
  RotateCcw,
  SendHorizontal,
  Trash2,
  WifiOff,
} from 'lucide-react';

import { AppModal } from '@/components/app-modal';
import type { MealAssistantContext, MealAssistantResponse, MealAssistantState } from '@/lib/ai/mealAssistantSchema';
import {
  assistantMemoryStorageKey,
  createEmptyAssistantMemory,
  mergeAssistantMemorySnapshots,
  parseAssistantMemory,
  rememberAssistantCorrection,
  rememberAssistantMeal,
  type AssistantMemorySnapshot,
} from '@/lib/assistant-memory';
import type { ParsedFoodItem, ParsedMealResponse } from '@/lib/ai/types';
import type { RecentMealQuickLog } from '@/lib/history';
import { detectLoggerCommand } from '@/lib/logger-intent';
import { scaleNutritionItemOnce } from '@/lib/nutrition/scaling';

import {
  getConfidenceCopy,
  getItemSourceLabel,
  summarizeParsedItems,
} from '@/lib/trust';
import { useOnlineStatus } from '@/lib/use-online-status';
import { appFetch, connectionCopy } from '@/lib/client-request';
import {
  buildQuickFoodFromParsedItem,
  buildQuickListsExport,
  createTemplate,
  defaultQuickListsState,
  deleteTemplate,
  filterMealTemplates,
  filterQuickFoods,
  importQuickListsJson,
  loadQuickListsFromStorage,
  renameTemplate,
  saveQuickListsToStorage,
  toggleFavorite,
  touchTemplate,
  upsertRecentFood,
  validateTemplateName,
  type QuickFood,
  type MealTemplate,
} from '@/lib/logger-quicklists';

import {
  mealTypeOptions,
  promptExamples,
  defaultNutritionLabelDraft,
  sumTotals,
  sanitizeChatText,
  buildMealReference,
  buildMemoryCue,
  chooseClientPhrase,
  buildTypingCopy,
  buildTypingSequence,
  buildQuickSuggestions,
  buildLoggerSnapshot,
  shouldShowStarterPanel,
  detectLocalAssistantAction,
  waitForAssistantBeat,
  createChatMessage,
  buildInitialAssistantMessage,
  buildInitialAssistantState,
  buildManualItem,
  buildAssistantEstimateCopy,
  buildBarcodePrompt,
  toPublicNutritionLabel,
  buildNutritionLabelPrompt,
  buildNutritionLabelPayload,
  getDefaultMealType,
  type ActionKind,
  type QuickLogProps,
  type ChatMessage,
  type EntryMode,
  type QuickListKind,
  type NutritionLabelDraft,
  type ParseRequestOptions,
} from '@/components/meal-logger/logger-helpers';
import { ChatBubble, TypingBubble } from '@/components/meal-logger/chat-bubbles';
import { BarcodeEntryPanel, LoggerSessionStrip, NutritionLabelPanel } from '@/components/meal-logger/entry-panels';
import { MealReviewPanel } from '@/components/meal-logger/meal-review-panel';
import { QuickListsPanel } from '@/components/meal-logger/quick-lists-panel';

export function MealLoggerClient({
  initialDraft = null,
  favoriteMeals = [],
  recentMeals = [],
  seedAssistantMemory = null,
  nutritionPreferences = null,
  userName = null,
  proteinGoal = null,
  dailyCalorieGoal = null,
  todayProtein = null,
  todayCarbs = null,
  todayFat = null,
  todayCalories = null,
  remainingProtein = null,
  remainingCarbs = null,
  remainingFat = null,
  remainingCalories = null,
  todayMealCount = null,
}: QuickLogProps) {
  const router = useRouter();
  const firstName = userName?.trim()?.split(/\s+/)[0] ?? null;
  const initialMealType = initialDraft?.mealType ?? getDefaultMealType();
  const [entryMode, setEntryMode] = useState<EntryMode>('chat');
  const [composerText, setComposerText] = useState(initialDraft?.items?.length ? '' : initialDraft?.rawText ?? '');
  const [barcodeInput, setBarcodeInput] = useState('');
  const [nutritionLabelDraft, setNutritionLabelDraft] = useState<NutritionLabelDraft>(() => defaultNutritionLabelDraft());
  const [mealType, setMealType] = useState<'breakfast' | 'lunch' | 'dinner' | 'snack'>(() => initialMealType);
  const [activePrompt, setActivePrompt] = useState(initialDraft?.rawText ?? '');
  const [displayUserMessage, setDisplayUserMessage] = useState(initialDraft?.rawText ?? '');
  const [chatHistory, setChatHistory] = useState<ChatMessage[]>(() =>
    initialDraft?.rawText
      ? [
          createChatMessage('assistant', buildInitialAssistantMessage({ firstName, editingMealId: initialDraft?.editingMealId ?? null, sourceReusableMealId: initialDraft?.sourceReusableMealId ?? null, recentMeals, todayMealCount })),
          createChatMessage('user', initialDraft.rawText, { compact: false }),
        ]
      : [createChatMessage('assistant', buildInitialAssistantMessage({ firstName, editingMealId: initialDraft?.editingMealId ?? null, sourceReusableMealId: initialDraft?.sourceReusableMealId ?? null, recentMeals, todayMealCount }))],
  );
  const [clarifyingQuestion, setClarifyingQuestion] = useState<string | null>(null);
  const [items, setItems] = useState<ParsedFoodItem[]>(initialDraft?.items ?? []);
  const [confidenceScore, setConfidenceScore] = useState(initialDraft?.confidenceScore ?? 0.82);
  const [error, setError] = useState<string | null>(null);
  const [errorAction, setErrorAction] = useState<ActionKind | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [favoriteSaving, setFavoriteSaving] = useState(false);
  const [favoriteState, setFavoriteState] = useState<'idle' | 'saved' | 'dirty'>(initialDraft?.sourceReusableMealId ? 'saved' : 'idle');
  const [expandedIndex, setExpandedIndex] = useState<number | null>(null);
  const [sourceReusableMealId, setSourceReusableMealId] = useState<string | null>(initialDraft?.sourceReusableMealId ?? null);
  const [editingMealId, setEditingMealId] = useState<string | null>(initialDraft?.editingMealId ?? null);
  const [utilityMenuOpen, setUtilityMenuOpen] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [hasSavedCurrentDraft, setHasSavedCurrentDraft] = useState(false);
  const [lastParseOptions, setLastParseOptions] = useState<ParseRequestOptions | null>(null);
  const [lastAssistantMessage, setLastAssistantMessage] = useState<string | null>(null);
  const [assistantEstimateMode, setAssistantEstimateMode] = useState<'initial' | 'correction'>('initial');
  const [assistantState, setAssistantState] = useState<MealAssistantState>(() =>
    buildInitialAssistantState({
      initialDraft,
      mealType: initialMealType,
      userName,
    }),
  );
  // Private browsing may block the storage getter, reads or writes independently.
  // Disable persistence for this page if we couldn't read the existing preferences.
  const [preferences] = useState(() => {
    if (typeof window === 'undefined') return null;
    try {
      const storage = window.localStorage;
      return {
        storage,
        memory: parseAssistantMemory(storage.getItem(assistantMemoryStorageKey)),
        lists: loadQuickListsFromStorage(storage),
      };
    } catch {
      return null;
    }
  });
  const [assistantMemory, setAssistantMemory] = useState<AssistantMemorySnapshot>(() =>
    mergeAssistantMemorySnapshots(preferences?.memory ?? createEmptyAssistantMemory(), seedAssistantMemory),
  );
  const [quickLists, setQuickLists] = useState(() => preferences?.lists ?? defaultQuickListsState());
  const [templateDraftOpen, setTemplateDraftOpen] = useState(false);
  const [aiConsentOpen, setAiConsentOpen] = useState(false);
  const pendingAiRef = useRef<(() => void) | null>(null);
  const aiOffMessage = 'AI meal logging is off. Turn it on in Profile, or log with a barcode or nutrition label.';

  /** Ask once before meal text first goes to OpenAI; true means hold this send. */
  function holdForAiConsent(run: () => void) {
    const consent = readAiConsent();
    if (consent === 'granted') return false;
    if (consent === 'denied') {
      setError(aiOffMessage);
      return true;
    }
    pendingAiRef.current = run;
    setAiConsentOpen(true);
    return true;
  }

  function answerAiConsent(choice: 'granted' | 'denied') {
    writeAiConsent(choice);
    setAiConsentOpen(false);
    const pending = pendingAiRef.current;
    pendingAiRef.current = null;
    if (choice === 'granted') pending?.();
    else setError(aiOffMessage);
  }
  const [templateDraftName, setTemplateDraftName] = useState('');
  const [templateDraftError, setTemplateDraftError] = useState<string | null>(null);
  const [templateRenameDialog, setTemplateRenameDialog] = useState<{ templateId: string; name: string; error: string | null } | null>(null);
  const [quickListSearch, setQuickListSearch] = useState<Record<QuickListKind, string>>({ favorites: '', recents: '', templates: '' });
  const [quickListSettingsOpen, setQuickListSettingsOpen] = useState<QuickListKind | null>(null);
  const [quickListNotice, setQuickListNotice] = useState<string | null>(null);
  const [confirmQuickListAction, setConfirmQuickListAction] = useState<'clearRecents' | null>(null);
  const [typingCopy, setTypingCopy] = useState(() => buildTypingCopy(initialDraft?.rawText ?? ''));
  const isOnline = useOnlineStatus();

  const totals = useMemo(() => sumTotals(items), [items]);
  const trustSummary = useMemo(() => summarizeParsedItems(items), [items]);
  const confidence = getConfidenceCopy(confidenceScore);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const saveAttempt = useRef<{ draft: string; key: string } | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const canSaveMeal = items.length > 0 && !saving && isOnline && !hasSavedCurrentDraft;
  const canSaveFavorite = items.length > 0 && !favoriteSaving && !(sourceReusableMealId && favoriteState === 'saved') && isOnline;
  const canSend = composerText.trim().length > 0 && !loading && isOnline;
  const canLookupBarcode = barcodeInput.replace(/\D/g, '').length >= 8 && !loading && isOnline;
  const conversationPrompt = displayUserMessage || activePrompt;
  const memoryCue = useMemo(() => buildMemoryCue(conversationPrompt, favoriteMeals, recentMeals), [conversationPrompt, favoriteMeals, recentMeals]);
  const quickSuggestions = useMemo(
    () =>
      buildQuickSuggestions({
        favoriteMeals,
        recentMeals,
        assistantMemory,
        remainingProtein,
        remainingCalories,
      }),
    [assistantMemory, favoriteMeals, recentMeals, remainingProtein, remainingCalories],
  );
  const filteredQuickLists = useMemo(
    () => ({
      favorites: filterQuickFoods(quickLists.favorites, quickListSearch.favorites),
      recents: filterQuickFoods(quickLists.recents, quickListSearch.recents),
      templates: filterMealTemplates(quickLists.templates, quickListSearch.templates),
    }),
    [quickLists, quickListSearch],
  );
  const loggerSnapshot = useMemo(
    () => buildLoggerSnapshot({ remainingCalories, remainingProtein, todayMealCount }),
    [remainingCalories, remainingProtein, todayMealCount],
  );
  const showStarterPanel = shouldShowStarterPanel({
    itemsLength: items.length,
    entryMode,
    clarifyingQuestion,
    loading,
    chatHistoryLength: chatHistory.length,
  });
  const conversationLabel = useMemo(() => {
    switch (assistantState.activeMode) {
      case 'meal_building':
        return 'Building meal';
      case 'correction_mode':
        return 'Updating meal';
      case 'nutrition_coaching':
        return 'Nutrition coach';
      case 'macro_discussion':
        return 'Macro chat';
      case 'recommendation_mode':
        return 'Ideas';
      case 'review_save':
        return 'Review';
      default:
        return 'Assistant';
    }
  }, [assistantState.activeMode]);
  const compactComposerHint = clarifyingQuestion
    ? 'Short answer is enough.'
    : entryMode === 'barcode'
      ? 'Barcode open.'
      : entryMode === 'label'
        ? 'Label entry open.'
        : assistantState.activeMode === 'recommendation_mode'
          ? 'Ask for ideas naturally.'
          : null;

  useEffect(() => {
    try {
      preferences?.storage.setItem(assistantMemoryStorageKey, JSON.stringify(assistantMemory));
    } catch {
      // Keep the current conversation in memory when browser storage is full.
    }
  }, [assistantMemory, preferences]);

  useEffect(() => {
    if (!preferences) return;
    try {
      saveQuickListsToStorage(preferences.storage, quickLists);
    } catch {
      // The lists remain usable in this session.
    }
  }, [quickLists, preferences]);

  useEffect(() => {
    if (!composerRef.current || (typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content'))) {
      return;
    }

    composerRef.current.style.height = '0px';
    composerRef.current.style.height = `${Math.min(composerRef.current.scrollHeight, 160)}px`;
  }, [composerText]);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [chatHistory, clarifyingQuestion, items, loading, error, saveMessage, quickListNotice, expandedIndex, entryMode, utilityMenuOpen]);

  useEffect(() => {
    if (!loading) {
      return;
    }

    const sequence = buildTypingSequence(lastAssistantMessage ?? activePrompt ?? '');

    if (sequence.length <= 1 || process.env.NODE_ENV === 'test') {
      return;
    }

    let index = 0;
    const timer = window.setInterval(() => {
      index += 1;
      setTypingCopy(sequence[index]);
      if (index === sequence.length - 1) window.clearInterval(timer);
    }, 850);

    return () => {
      window.clearInterval(timer);
    };
  }, [loading, lastAssistantMessage, activePrompt]);

  function appendChatMessage(role: ChatMessage['role'], text: string, options?: Pick<ChatMessage, 'tone' | 'compact'>) {
    const trimmed = sanitizeChatText(text).trim();

    if (!trimmed) {
      return;
    }

    setChatHistory((current) => {
      const previous = current[current.length - 1];

      if (role === 'assistant' && previous?.role === 'assistant' && previous.text.trim() === trimmed) {
        return current;
      }

      return [...current, createChatMessage(role, trimmed, options)];
    });
  }

  function clearFeedback() {
    setError(null);
    setErrorAction(null);
    setSaveMessage(null);
  }

  function markDraftChanged() {
    clearFeedback();
    setHasSavedCurrentDraft(false);
    setAssistantState((current) => ({
      ...current,
      saved: false,
    }));

    if (sourceReusableMealId) {
      setFavoriteState((current) => (current === 'saved' ? 'dirty' : current));
    }
  }

  function buildAssistantRequestState(): MealAssistantState {
    return {
      ...assistantState,
      currentMealItems: items,
      mealType,
      userName: assistantState.userName ?? userName ?? null,
      confidenceScore,
      sourceReusableMealId,
      editingMealId,
    };
  }

  function buildAssistantRequestContext(): MealAssistantContext {
    return {
      favoriteMeals: favoriteMeals.map((meal) => ({
        id: meal.id,
        title: meal.title,
        rawText: meal.rawText ?? null,
        mealType: meal.mealType,
        totalCalories: meal.totalCalories,
        confidenceScore: meal.confidenceScore ?? 0.92,
        sourceReusableMealId: meal.id,
        lastUsedAt: meal.lastUsedAt ?? null,
        items: meal.items ?? [],
      })),
      recentMeals: recentMeals.map((meal) => ({
        id: meal.id,
        title: meal.title,
        rawText: meal.rawText ?? null,
        mealType: meal.mealType as 'breakfast' | 'lunch' | 'dinner' | 'snack',
        totalCalories: meal.totalCalories,
        confidenceScore: meal.confidenceScore ?? 0.82,
        date: meal.date,
        createdAt: meal.createdAt,
        items: meal.items,
      })),
      assistantMemory,
      nutritionPreferences,
      proteinGoal,
      dailyCalorieGoal,
      todayProtein,
      todayCarbs,
      todayFat,
      todayCalories,
      remainingProtein,
      remainingCarbs,
      remainingFat,
      remainingCalories,
      todayMealCount,
    };
  }

  function buildAssistantConversationHistory(nextUserMessage: string) {
    return [
      // The opening greeting is canned and can include the person's first name, so it never goes to the AI provider.
      ...chatHistory
        .filter((message, index) => !(index === 0 && message.role === 'assistant'))
        .slice(-11)
        .map((message) => ({
        role: message.role,
        text: message.text,
      })),
      {
        role: 'user' as const,
        text: nextUserMessage,
      },
    ];
  }

  function rememberMealLocally(options?: {
    title?: string | null;
    rawText?: string | null;
    itemsOverride?: ParsedFoodItem[];
    mealTypeOverride?: 'breakfast' | 'lunch' | 'dinner' | 'snack';
    confidenceOverride?: number | null;
    source?: 'saved' | 'favorite' | 'recent' | 'draft';
  }) {
    const nextItems = options?.itemsOverride ?? items;
    if (!nextItems.length) {
      return;
    }

    setAssistantMemory((current) =>
      rememberAssistantMeal(current, {
        title: options?.title?.trim() || activePrompt || displayUserMessage || buildMealReference(activePrompt || displayUserMessage || 'meal', nextItems),
        rawText: options?.rawText ?? activePrompt ?? displayUserMessage ?? null,
        mealType: options?.mealTypeOverride ?? mealType,
        items: nextItems,
        confidenceScore: options?.confidenceOverride ?? confidenceScore,
        source: options?.source ?? 'saved',
      }),
    );
  }

  function rememberCorrectionLocally(text: string) {
    setAssistantMemory((current) => rememberAssistantCorrection(current, text));
  }

  function applyAssistantResponse(response: MealAssistantResponse, message: string) {
    setAssistantState(response.next_state);
    setMealType(response.next_state.mealType);
    setItems(response.meal.items);
    setConfidenceScore(response.meal.confidence_score);
    setClarifyingQuestion(response.clarification_question);
    setExpandedIndex(null);
    setEntryMode('chat');
    setBarcodeInput('');
    setNutritionLabelDraft(defaultNutritionLabelDraft());
    setUtilityMenuOpen(false);
    setComposerText('');
    setActivePrompt(response.next_state.currentMealText ?? '');
    setDisplayUserMessage(response.next_state.currentMealText ?? (response.meal.items.length ? message : ''));
    setSourceReusableMealId(response.next_state.sourceReusableMealId ?? null);
    setEditingMealId(response.next_state.editingMealId ?? null);
    setFavoriteState(response.next_state.sourceReusableMealId ? 'saved' : 'idle');
    setAssistantEstimateMode(
      response.intent === 'correction' || response.intent === 'quantity_change' || response.intent === 'remove_item'
        ? 'correction'
        : 'initial',
    );

    if (response.next_state.saved) {
      setHasSavedCurrentDraft(true);
      setSaveMessage('saved');
      router.refresh();
    } else {
      setHasSavedCurrentDraft(false);
      setSaveMessage(null);
    }

    if (
      response.next_state.sourceReusableMealId &&
      ['new_food_item', 'add_to_current_meal', 'correction', 'quantity_change', 'remove_item', 'clarification_answer'].includes(response.intent)
    ) {
      setFavoriteState((current) => (current === 'saved' ? 'dirty' : current));
    }

    if (['correction', 'quantity_change', 'remove_item', 'clarification_answer'].includes(response.intent)) {
      rememberCorrectionLocally(message);
    }

    if (response.intent === 'repeat_meal' && response.meal.items.length) {
      rememberMealLocally({
        title: response.next_state.currentMealText,
        rawText: response.next_state.currentMealText,
        itemsOverride: response.meal.items,
        mealTypeOverride: response.next_state.mealType,
        confidenceOverride: response.meal.confidence_score,
        source: 'recent',
      });
    }
  }

  function resetDraft(options?: { preserveThread?: boolean }) {
    saveAttempt.current = null;
    clearFeedback();
    setEntryMode('chat');
    setComposerText('');
    setBarcodeInput('');
    setNutritionLabelDraft(defaultNutritionLabelDraft());
    setActivePrompt('');
    setDisplayUserMessage('');
    setItems([]);
    setClarifyingQuestion(null);
    setExpandedIndex(null);
    setSourceReusableMealId(null);
    setFavoriteState('idle');
    setEditingMealId(null);
    setUtilityMenuOpen(false);
    setHasSavedCurrentDraft(false);
    setLastParseOptions(null);
    setLastAssistantMessage(null);
    setAssistantEstimateMode('initial');
    setAssistantState({
      currentMealItems: [],
      pendingClarification: null,
      lastAssistantQuestion: null,
      userCorrections: [],
      saved: false,
      mealType,
      userName: userName ?? null,
      currentMealText: null,
      confidenceScore: 0.82,
      sourceReusableMealId: null,
      editingMealId: null,
    });
    if (!options?.preserveThread) {
      setChatHistory([createChatMessage('assistant', buildInitialAssistantMessage({ firstName, recentMeals, todayMealCount }))]);
    }
  }

  function startAnotherMeal(message = 'Ready for the next one. What’d you eat?') {
    resetDraft({ preserveThread: true });
    appendChatMessage('assistant', message, { compact: true });
  }

  function addManualItem() {
    const nextIndex = items.length;
    const nextItems = [...items, buildManualItem()];
    markDraftChanged();
    setItems(nextItems);
    setAssistantState((current) => ({
      ...current,
      currentMealItems: nextItems,
      mealType,
      confidenceScore,
      sourceReusableMealId,
      editingMealId,
    }));
    setExpandedIndex(nextIndex);
    appendChatMessage('assistant', 'I added a custom item. Fill in what looks right and I’ll keep the rest in place.', { compact: true });
  }

  function loadRecentMealIntoDraft(meal: RecentMealQuickLog, triggerText?: string) {
    clearFeedback();
    setEntryMode('chat');
    setComposerText('');
    setBarcodeInput('');
    setNutritionLabelDraft(defaultNutritionLabelDraft());
    setMealType((meal.mealType as 'breakfast' | 'lunch' | 'dinner' | 'snack') ?? getDefaultMealType());
    setActivePrompt(meal.rawText?.trim() || meal.title);
    setDisplayUserMessage(meal.rawText?.trim() || meal.title);
    setItems(meal.items);
    setConfidenceScore(meal.confidenceScore ?? 0.82);
    setClarifyingQuestion(null);
    setExpandedIndex(null);
    setSourceReusableMealId(null);
    setFavoriteState('idle');
    setEditingMealId(null);
    setUtilityMenuOpen(false);
    setHasSavedCurrentDraft(false);
    setLastParseOptions(null);
    setLastAssistantMessage(null);
    setAssistantEstimateMode('initial');
    setSaveMessage(null);
    setAssistantState({
      currentMealItems: meal.items,
      pendingClarification: null,
      lastAssistantQuestion: null,
      userCorrections: [],
      saved: false,
      mealType: (meal.mealType as 'breakfast' | 'lunch' | 'dinner' | 'snack') ?? getDefaultMealType(),
      userName: userName ?? null,
      currentMealText: meal.rawText?.trim() || meal.title,
      confidenceScore: meal.confidenceScore ?? 0.82,
      sourceReusableMealId: null,
      editingMealId: null,
    });

    if (triggerText) {
      appendChatMessage('user', triggerText, { compact: true });
    }

    appendChatMessage('assistant', `Got it, I loaded ${meal.title} again. I’ll keep it here so you can save it or tweak it first.`);
    rememberMealLocally({
      title: meal.title,
      rawText: meal.rawText,
      itemsOverride: meal.items,
      mealTypeOverride: (meal.mealType as 'breakfast' | 'lunch' | 'dinner' | 'snack') ?? getDefaultMealType(),
      confidenceOverride: meal.confidenceScore ?? 0.82,
      source: 'recent',
    });
  }

  function loadFoodsIntoDraft(foods: QuickFood[], triggerText?: string) {
    if (!foods.length) {
      return;
    }

    clearFeedback();
    setEntryMode('chat');
    setComposerText('');
    setBarcodeInput('');
    setNutritionLabelDraft(defaultNutritionLabelDraft());
    setMealType(getDefaultMealType());
    const label = foods.length === 1 ? foods[0]!.name : `${foods.length} foods`;
    setActivePrompt(label);
    setDisplayUserMessage(label);
    const nextItems = foods.map((food) => food.parsedItem);
    setItems(nextItems);
    setConfidenceScore(0.82);
    setClarifyingQuestion(null);
    setExpandedIndex(null);
    setSourceReusableMealId(null);
    setFavoriteState('idle');
    setEditingMealId(null);
    setUtilityMenuOpen(false);
    setHasSavedCurrentDraft(false);
    setLastParseOptions(null);
    setLastAssistantMessage(null);
    setAssistantEstimateMode('initial');
    setSaveMessage(null);
    setAssistantState({
      currentMealItems: nextItems,
      pendingClarification: null,
      lastAssistantQuestion: null,
      userCorrections: [],
      saved: false,
      mealType: getDefaultMealType(),
      userName: userName ?? null,
      currentMealText: label,
      confidenceScore: 0.82,
      sourceReusableMealId: null,
      editingMealId: null,
    });

    if (triggerText) {
      appendChatMessage('user', triggerText, { compact: true });
    }

    appendChatMessage('assistant', 'Loaded into review. Adjust anything, then save when it looks right.');
  }

  function buildQuickFood(item: ParsedFoodItem): QuickFood {
    return buildQuickFoodFromParsedItem({ item, sourceLabel: toPublicNutritionLabel(getItemSourceLabel(item)) });
  }

  function isFavorited(item: ParsedFoodItem) {
    const candidate = buildQuickFood(item);
    const identity = `${candidate.name}::${candidate.brand ?? ''}::${candidate.servingUnit}`.toLowerCase();
    return quickLists.favorites.some((favorite) => `${favorite.name}::${favorite.brand ?? ''}::${favorite.servingUnit}`.toLowerCase() === identity);
  }

  function toggleFavoriteFood(item: ParsedFoodItem) {
    const food = buildQuickFood(item);
    setQuickLists((current) => ({
      ...current,
      favorites: toggleFavorite(current.favorites, food),
    }));
  }

  function recordRecentsFromSaved(itemsToRecord: ParsedFoodItem[]) {
    const foods = itemsToRecord.map(buildQuickFood);

    setQuickLists((current) => {
      let nextRecents = current.recents;
      for (const food of foods) {
        nextRecents = upsertRecentFood(nextRecents, food, 45);
      }
      return { ...current, recents: nextRecents };
    });
  }

  function openTemplateDialog() {
    setTemplateDraftName('');
    setTemplateDraftError(null);
    setTemplateDraftOpen(true);
  }

  function saveCurrentAsTemplate() {
    const foods = items.map(buildQuickFood);
    const name = templateDraftName.trim();
    const validationError = validateTemplateName(quickLists.templates, name);

    if (validationError) {
      setTemplateDraftError(validationError);
      return;
    }

    setQuickLists((current) => ({
      ...current,
      templates: createTemplate(current.templates, { name, foods }),
    }));

    setTemplateDraftOpen(false);
    setTemplateDraftName('');
    setTemplateDraftError(null);
    setQuickListNotice(`Saved "${name}" as a template.`);
    appendChatMessage('assistant', `Saved “${name}” as a template.`, { compact: true });
  }

  function openRenameTemplateDialog(template: MealTemplate) {
    setTemplateRenameDialog({ templateId: template.id, name: template.name, error: null });
  }

  function saveTemplateRename() {
    if (!templateRenameDialog) return;
    const validationError = validateTemplateName(quickLists.templates, templateRenameDialog.name, templateRenameDialog.templateId);

    if (validationError) {
      setTemplateRenameDialog((current) => current ? { ...current, error: validationError } : current);
      return;
    }

    const nextName = templateRenameDialog.name.trim();
    setQuickLists((current) => ({
      ...current,
      templates: renameTemplate(current.templates, templateRenameDialog.templateId, nextName),
    }));
    setTemplateRenameDialog(null);
    setQuickListNotice(`Renamed template to "${nextName}".`);
  }

  function updateQuickListSearch(kind: QuickListKind, value: string) {
    setQuickListSearch((current) => ({ ...current, [kind]: value }));
  }

  function downloadJsonFile(filename: string, contents: string) {
    const blob = new Blob([contents], { type: 'application/json' });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
  }

  function exportQuickList(kind: Exclude<QuickListKind, 'recents'>) {
    const items = kind === 'favorites' ? quickLists.favorites : quickLists.templates;
    downloadJsonFile(`macromesh-${kind}-${new Date().toISOString().slice(0, 10)}.json`, buildQuickListsExport(kind, items));
    setQuickListNotice(`${kind === 'favorites' ? 'Favorites' : 'Templates'} exported as JSON.`);
  }

  function mergeImportedFavorites(imported: QuickFood[]) {
    setQuickLists((current) => {
      const existing = new Set(current.favorites.map((food) => `${food.name}::${food.brand ?? ''}::${food.servingUnit}`.toLowerCase()));
      const additions = imported.filter((food) => !existing.has(`${food.name}::${food.brand ?? ''}::${food.servingUnit}`.toLowerCase()));
      return { ...current, favorites: [...additions, ...current.favorites] };
    });
    setQuickListNotice(`Imported ${imported.length} favorite${imported.length === 1 ? '' : 's'}.`);
  }

  function mergeImportedTemplates(imported: MealTemplate[]) {
    setQuickLists((current) => {
      const existing = new Set(current.templates.map((template) => template.name.trim().toLowerCase()));
      const additions = imported.filter((template) => !existing.has(template.name.trim().toLowerCase()));
      return { ...current, templates: [...additions, ...current.templates] };
    });
    setQuickListNotice(`Imported ${imported.length} template${imported.length === 1 ? '' : 's'}.`);
  }

  function importQuickList(kind: Exclude<QuickListKind, 'recents'>, file: File | null) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = importQuickListsJson(kind, String(reader.result ?? ''));
      if (!result.ok) {
        setQuickListNotice(result.error);
        return;
      }

      if (result.kind === 'favorites') {
        mergeImportedFavorites(result.items);
      } else {
        mergeImportedTemplates(result.items);
      }
    };
    reader.onerror = () => setQuickListNotice('We could not read that JSON file.');
    reader.readAsText(file);
  }

  function clearRecents() {
    setQuickLists((current) => ({ ...current, recents: [] }));
    setConfirmQuickListAction(null);
    setQuickListSettingsOpen(null);
    setQuickListNotice('Recent foods cleared.');
  }

  async function sendAssistantMessage(message: string, options?: { retry?: boolean }) {
    const trimmedMessage = message.trim();

    if (!trimmedMessage || loading) {
      return;
    }

    const localAction = detectLocalAssistantAction(trimmedMessage);
    if (localAction.kind !== 'none') {
      clearFeedback();
      setUtilityMenuOpen(false);
      setLastAssistantMessage(trimmedMessage);

      if (!options?.retry) {
        appendChatMessage('user', trimmedMessage, { compact: items.length > 0 || Boolean(clarifyingQuestion) });
        setComposerText('');
      }

      openEntryMode(localAction.kind);

      setAssistantState((current) => ({
        ...current,
        activeTopic: 'meal',
        activeMode: 'logging_mode',
        activeQuestion: trimmedMessage,
        previousIntent: 'casual_message',
        previousUserMessage: trimmedMessage,
        lastAssistantReply: localAction.reply,
      }));
      appendChatMessage('assistant', localAction.reply, { compact: true });
      return;
    }

    if (!isOnline) {
      setError('You appear to be offline. Reconnect to update this meal.');
      setErrorAction('parse');
      return;
    }

    if (holdForAiConsent(() => void sendAssistantMessage(message, options))) return;

    const startedAt = Date.now();
    setTypingCopy(buildTypingCopy(trimmedMessage));
    setLoading(true);
    setError(null);
    setErrorAction(null);
    setSaveMessage(null);
    setLastParseOptions(null);
    setLastAssistantMessage(trimmedMessage);
    setUtilityMenuOpen(false);

    if (!options?.retry) {
      appendChatMessage('user', trimmedMessage, { compact: items.length > 0 || Boolean(clarifyingQuestion) });
      setComposerText('');
    }

    try {
      const response = await appFetch('/api/meal-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...aiConsentHeader(readAiConsent()) },
        body: JSON.stringify({
          message: trimmedMessage,
          state: buildAssistantRequestState(),
          context: buildAssistantRequestContext(),
          conversationHistory: buildAssistantConversationHistory(trimmedMessage),
        }),
      });

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        setError(data?.error ?? 'We could not update that meal right now. Please try again.');
        setErrorAction('parse');
        return;
      }

      const assistantResponse = data as MealAssistantResponse;
      const elapsed = Date.now() - startedAt;
      const minimumDelay = Math.min(720, Math.max(220, trimmedMessage.split(/\s+/).length * 36));
      await waitForAssistantBeat(minimumDelay - elapsed);
      applyAssistantResponse(assistantResponse, trimmedMessage);
      appendChatMessage('assistant', assistantResponse.assistant_reply, {
        compact: assistantResponse.meal.items.length === 0 && !assistantResponse.next_state.saved,
        tone: assistantResponse.next_state.saved ? 'success' : 'default',
      });
    } catch (error) {
      setError(connectionCopy(error, 'We could not update that meal right now. Please try again.'));
      setErrorAction('parse');
    } finally {
      setLoading(false);
    }
  }

  async function parseMeal(options?: ParseRequestOptions) {
    const isDirectPackageInput = Boolean(options?.barcode || options?.nutritionLabel);
    const mode = options?.mode ?? (clarifyingQuestion && !isDirectPackageInput ? 'clarification' : 'new');
    const isClarification = mode === 'clarification';
    const isCorrection = mode === 'correction';
    const nextInput = (options?.text ?? composerText).trim();
    const prompt = isClarification ? activePrompt.trim() : nextInput;

    if (loading || !prompt) {
      return;
    }

    if (!isDirectPackageInput && holdForAiConsent(() => void parseMeal(options))) return;

    if (!isOnline) {
      setError('You appear to be offline. Reconnect to estimate this meal.');
      setErrorAction('parse');
      return;
    }

    if (isClarification && !nextInput) {
      return;
    }

    setLoading(true);
    setError(null);
    setErrorAction(null);
    setSaveMessage(null);
    setLastParseOptions(options ?? null);
    setLastAssistantMessage(null);
    setUtilityMenuOpen(false);

    const fullText = isClarification ? `${prompt}\nAdditional detail: ${nextInput}` : isCorrection ? nextInput : prompt;

    if (!isDirectPackageInput && nextInput) {
      appendChatMessage('user', nextInput, { compact: mode !== 'new' });
    }

    if (!isClarification && !isCorrection) {
      setActivePrompt(prompt);
      setDisplayUserMessage(prompt);
    }

    try {
      const response = await appFetch('/api/ai/parse-meal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(isDirectPackageInput
          // Without a yes, a barcode or label is resolved from structured sources only.
          ? { 'x-macromesh-ai-consent': readAiConsent() === 'granted' ? 'granted' : 'denied' }
          : aiConsentHeader(readAiConsent())) },
        body: JSON.stringify({
          text: fullText,
          mealType,
          barcode: options?.barcode ?? undefined,
          nutritionLabel: options?.nutritionLabel ?? undefined,
          conversation:
            isCorrection || isClarification
              ? {
                  mode,
                  previousMealText: activePrompt || null,
                  correctionText: isCorrection ? options?.correctionText ?? nextInput : null,
                  currentItems: items,
                }
              : undefined,
        }),
      });

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        setError(data?.error ?? 'We could not estimate that meal right now. Please try again.');
        setErrorAction('parse');
        return;
      }

      const parsed = data as ParsedMealResponse;
      setConfidenceScore(parsed.confidence_score);
      setHasSavedCurrentDraft(false);

      if (parsed.needs_clarification) {
        const nextClarifyingQuestion = parsed.clarifying_question ?? 'I just need one quick detail to tighten that up.';
        setClarifyingQuestion(nextClarifyingQuestion);
        setItems([]);
        setExpandedIndex(null);
        setComposerText('');
        setAssistantEstimateMode('initial');
        setAssistantState((current) => ({
          ...current,
          currentMealItems: [],
          pendingClarification: nextClarifyingQuestion,
          lastAssistantQuestion: nextClarifyingQuestion,
          saved: false,
          mealType,
          userName: current.userName ?? userName ?? null,
          currentMealText: prompt,
          confidenceScore: parsed.confidence_score,
          sourceReusableMealId,
          editingMealId,
        }));
        appendChatMessage('assistant', nextClarifyingQuestion, { compact: true });
        return;
      }

      if (!parsed.items.length) {
        setError('We could not estimate that meal right now. Please try again.');
        setErrorAction('parse');
        return;
      }

      if (sourceReusableMealId) {
        setFavoriteState('dirty');
      }

      if (isClarification) {
        setActivePrompt(fullText.trim());
      }

      setClarifyingQuestion(null);
      setItems(parsed.items);
      setExpandedIndex(null);
      setEntryMode('chat');
      setBarcodeInput('');
      setNutritionLabelDraft(defaultNutritionLabelDraft());
      setComposerText('');
      setAssistantEstimateMode(isCorrection ? 'correction' : 'initial');
      setAssistantState((current) => ({
        ...current,
        currentMealItems: parsed.items,
        pendingClarification: null,
        lastAssistantQuestion: null,
        saved: false,
        mealType,
        userName: current.userName ?? userName ?? null,
        currentMealText: isCorrection ? `${activePrompt}\nCorrection: ${nextInput}`.trim() : fullText.trim(),
        confidenceScore: parsed.confidence_score,
        sourceReusableMealId,
        editingMealId,
      }));

      appendChatMessage(
        'assistant',
        buildAssistantEstimateCopy({
          prompt: isCorrection ? activePrompt || prompt : prompt,
          items: parsed.items,
          totalCalories: sumTotals(parsed.items).calories,
          totalProtein: sumTotals(parsed.items).protein,
          estimatedCount: summarizeParsedItems(parsed.items).estimatedCount,
          mode: isCorrection ? 'correction' : 'initial',
          memoryCue: buildMemoryCue(prompt, favoriteMeals, recentMeals),
        }),
      );

      if (isCorrection) {
        setActivePrompt(`${activePrompt}\nCorrection: ${nextInput}`.trim());
      }
    } catch {
      setError('We could not estimate that meal right now. Please try again.');
      setErrorAction('parse');
    } finally {
      setLoading(false);
    }
  }

  function updateNutritionLabelField(field: keyof NutritionLabelDraft, value: string) {
    setNutritionLabelDraft((current) => ({
      ...current,
      [field]: value,
    }));
  }

  function openEntryMode(mode: EntryMode) {
    if (chatHistory.length > 1 || items.length || clarifyingQuestion || saveMessage) {
      resetDraft({ preserveThread: true });
    }

    clearFeedback();
    setEntryMode(mode);
    setUtilityMenuOpen(false);
  }

  function closeEntryMode() {
    setEntryMode('chat');
    setUtilityMenuOpen(false);
  }

  async function lookupBarcode() {
    const barcode = barcodeInput.replace(/\D/g, '');

    if (!barcode || barcode.length < 8 || barcode.length > 14) {
      setError('Enter the 8 to 14 digits under the barcode so I can look it up.');
      setErrorAction(null);
      return;
    }

    await parseMeal({
      text: buildBarcodePrompt(barcode),
      barcode,
    });
  }

  async function useNutritionLabel() {
    const nutritionLabel = buildNutritionLabelPayload(nutritionLabelDraft);

    if (!nutritionLabel) {
      setError('Add at least the calories from the label so I can build the item.');
      setErrorAction(null);
      return;
    }

    await parseMeal({
      text: buildNutritionLabelPrompt(nutritionLabelDraft),
      nutritionLabel,
    });
  }

  async function saveMeal() {
    if (!canSaveMeal) {
      if (!isOnline) {
        setError('You appear to be offline. Reconnect to save this meal.');
        setErrorAction('save');
      }
      return;
    }

    setSaving(true);
    setError(null);
    setErrorAction(null);
    setSaveMessage(null);

    try {
      const endpoint = editingMealId ? `/api/meals/${editingMealId}` : '/api/meals';
      const method = editingMealId ? 'PATCH' : 'POST';
      const draft = { meal_type: mealType, confidence_score: confidenceScore,
        raw_text: activePrompt, source_reusable_meal_id: sourceReusableMealId, items };
      const signature = JSON.stringify(draft);
      if (saveAttempt.current?.draft !== signature) {
        saveAttempt.current = { draft: signature, key: crypto.randomUUID() };
      }
      const response = await appFetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...draft,
          ...(editingMealId ? {} : { idempotency_key: saveAttempt.current.key }),
        }),
      });

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        setError(data?.error ?? 'We couldn’t save your meal right now. Please try again.');
        setErrorAction('save');
        setSaving(false);
        return;
      }

      await waitForAssistantBeat(180);
      saveAttempt.current = null;
      const saveReply = editingMealId
        ? chooseClientPhrase(`save:update:${activePrompt}:${items.length}`, ['Saved the update.', 'Alright, that update is saved.', 'Done, I saved the changes.'])
        : chooseClientPhrase(`save:new:${activePrompt}:${items.length}`, ['Saved it. Want to log anything else?', 'All set, that one is logged.', 'Got it saved. Want to keep going?']);
      setSaving(false);
      setHasSavedCurrentDraft(true);
      setSaveMessage(saveReply);
      setAssistantState((current) => ({
        ...current,
        currentMealItems: items,
        pendingClarification: null,
        lastAssistantQuestion: null,
        saved: true,
        mealType,
        userName: current.userName ?? userName ?? null,
        currentMealText: activePrompt || current.currentMealText,
        confidenceScore,
        sourceReusableMealId,
        editingMealId,
      }));
      recordRecentsFromSaved(items);
      rememberMealLocally({ source: 'saved' });
      appendChatMessage('assistant', saveReply, { tone: 'success' });
      router.refresh();
    } catch (error) {
      setSaving(false);
      setError(connectionCopy(error, 'We couldn’t save your meal right now. Please try again.'));
      setErrorAction('save');
    }
  }

  async function saveFavorite() {
    if (!canSaveFavorite) {
      if (!isOnline) {
        setError('You appear to be offline. Reconnect to save this favorite.');
        setErrorAction('favorite');
      }
      return;
    }

    setFavoriteSaving(true);
    setError(null);
    setErrorAction(null);

    try {
      const response = await fetch('/api/reusable-meals', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reusable_meal_id: sourceReusableMealId,
          meal_type: mealType,
          confidence_score: confidenceScore,
          raw_text: activePrompt,
          items,
        }),
      });

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        setError(data?.error ?? 'We couldn’t save your favorite right now. Please try again.');
        setErrorAction('favorite');
        setFavoriteSaving(false);
        return;
      }

      await waitForAssistantBeat(150);
      const nextReusableMealId = data?.favoriteMeal?.id ?? sourceReusableMealId;
      const favoriteReply = sourceReusableMealId
        ? chooseClientPhrase(`favorite:update:${activePrompt}:${items.length}`, ['Updated your favorite.', 'Alright, I refreshed that favorite.', 'Done, your favorite is updated.'])
        : chooseClientPhrase(`favorite:new:${activePrompt}:${items.length}`, ['Saved that as a favorite.', 'Nice, I saved that to your favorites.', 'Alright, that one is in favorites now.']);
      setSourceReusableMealId(nextReusableMealId);
      setAssistantState((current) => ({
        ...current,
        sourceReusableMealId: nextReusableMealId,
      }));
      rememberMealLocally({ source: 'favorite' });
      setFavoriteState('saved');
      setFavoriteSaving(false);
      appendChatMessage('assistant', favoriteReply, { tone: 'success' });
      router.refresh();
    } catch {
      setFavoriteSaving(false);
      setError('We couldn’t save your favorite right now. Please try again.');
      setErrorAction('favorite');
    }
  }

  async function removeFavorite() {
    if (!sourceReusableMealId || favoriteSaving) {
      return;
    }

    if (!isOnline) {
      setError('You appear to be offline. Reconnect to remove this favorite.');
      setErrorAction('removeFavorite');
      return;
    }

    setFavoriteSaving(true);
    setError(null);
    setErrorAction(null);

    try {
      const response = await fetch(`/api/reusable-meals/${sourceReusableMealId}`, {
        method: 'DELETE',
      });

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        setError(data?.error ?? 'We couldn’t remove that favorite right now. Please try again.');
        setErrorAction('removeFavorite');
        setFavoriteSaving(false);
        return;
      }

      await waitForAssistantBeat(120);
      const removeFavoriteReply = chooseClientPhrase(`favorite:remove:${activePrompt}:${items.length}`, [
        'Removed the favorite. The meal is still here if you want it.',
        'Okay, I took it out of favorites. The meal is still here.',
        'Favorite removed. I kept the meal in place in case you still want it.',
      ]);
      setSourceReusableMealId(null);
      setAssistantState((current) => ({
        ...current,
        sourceReusableMealId: null,
      }));
      setFavoriteState('idle');
      setFavoriteSaving(false);
      appendChatMessage('assistant', removeFavoriteReply, { tone: 'success' });
      router.refresh();
    } catch {
      setFavoriteSaving(false);
      setError('We couldn’t remove that favorite right now. Please try again.');
      setErrorAction('removeFavorite');
    }
  }

  function retryLastAction() {
    if (errorAction === 'parse') {
      if (lastAssistantMessage) {
        sendAssistantMessage(lastAssistantMessage, { retry: true });
        return;
      }

      parseMeal(lastParseOptions ?? undefined);
      return;
    }

    if (errorAction === 'save') {
      saveMeal();
      return;
    }

    if (errorAction === 'favorite') {
      saveFavorite();
      return;
    }

    if (errorAction === 'removeFavorite') {
      removeFavorite();
    }
  }

  function updateItem(index: number, key: keyof ParsedFoodItem, value: string | number | null) {
    const quantity = key === 'quantity' ? Number(value) : null;
    if (quantity !== null && (!Number.isFinite(quantity) || quantity <= 0 || quantity === items[index]?.quantity)) return;

    markDraftChanged();
    const nextItems = items.map((item, itemIndex) => {
      if (itemIndex !== index) return item;

      if (quantity !== null) {
        const servingUnit = item.unit.trim() || 'serving';
        const scaled = scaleNutritionItemOnce(item, {
          requestedQuantity: quantity,
          requestedUnit: servingUnit,
          providerServingQuantity: item.quantity,
          providerServingUnit: servingUnit,
        });
        if (!scaled) return { ...item, quantity };

        const factor = quantity / item.quantity;
        const basis = item.nutrition_basis;
        return {
          ...scaled,
          unit: item.unit,
          userUnit: item.unit,
          normalizedGrams: item.normalizedGrams == null ? item.normalizedGrams : item.normalizedGrams * factor,
          normalizedOunces: item.normalizedOunces == null ? item.normalizedOunces : item.normalizedOunces * factor,
          nutrition_basis: basis && { ...basis, scale_factor: basis.scale_factor * factor },
        };
      }

      const isText = ['food_name', 'unit', 'notes', 'source_name', 'source_type', 'catalog_food_id'].includes(key);
      return {
        ...item,
        [key]: isText ? value : Number(value),
      };
    });
    setItems(nextItems);
    setAssistantState((current) => ({
      ...current,
      currentMealItems: nextItems,
      mealType,
      confidenceScore,
      sourceReusableMealId,
      editingMealId,
    }));
  }

  function removeItem(index: number) {
    markDraftChanged();
    const nextItems = items.filter((_, itemIndex) => itemIndex !== index);
    setItems(nextItems);
    setAssistantState((current) => ({
      ...current,
      currentMealItems: nextItems,
      mealType,
      confidenceScore,
      sourceReusableMealId,
      editingMealId,
    }));
    setExpandedIndex((current) => (current === index ? null : current));
  }

  function submitComposer() {
    const message = composerText.trim();
    const hasActiveMeal = items.length > 0;

    if (!message || loading) {
      return;
    }

    const command = detectLoggerCommand(message, {
      hasActiveMeal,
      hasFavorite: Boolean(sourceReusableMealId),
      hasRecentMeal: Boolean(recentMeals[0]),
    });

    if (command === 'repeat_last_meal' || command === 'favorite' || command === 'remove_favorite' || command === 'edit') {
      clearFeedback();
      appendChatMessage('user', message, { compact: hasActiveMeal || command === 'repeat_last_meal' });
      setComposerText('');
      setUtilityMenuOpen(false);

      if (command === 'repeat_last_meal') {
        if (recentMeals[0]) {
          loadRecentMealIntoDraft(recentMeals[0]);
        } else {
          appendChatMessage('assistant', "I don't have a recent meal to repeat yet. Once you've logged one, I can pull it back in fast.");
        }
        return;
      }

      if (command === 'edit') {
        setExpandedIndex((current) => current ?? 0);
        appendChatMessage('assistant', 'Sure. You can tweak the items below, or just tell me what to change.');
        return;
      }

      if (command === 'favorite') {
        saveFavorite();
        return;
      }

      if (command === 'remove_favorite') {
        removeFavorite();
        return;
      }
    }

    sendAssistantMessage(message);
  }

  return (
    <div className="logger-assistant-screen app-page-chat flex min-w-0 flex-col pt-1 pb-2">
      <div className="logger-assistant-topbar app-screen">
        <Link href="/" aria-label="Back to dashboard" className="logger-topbar-button">
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div className="logger-topbar-meta min-w-0">
          <p className="logger-topbar-title">{conversationLabel}</p>
          {assistantState.activeQuestion ? <p className="logger-topbar-subtitle truncate">{assistantState.activeQuestion}</p> : null}
        </div>
      </div>

      <section className="logger-assistant-thread-shell app-screen">
        <LoggerSessionStrip items={loggerSnapshot} />

        <div className="chat-thread">
          {!isOnline ? (
            <ChatBubble role="assistant" tone="warning" compact>
              <div className="flex items-start gap-3">
                <WifiOff className="mt-0.5 h-4 w-4" />
                <div>
                  <p className="text-sm font-medium text-slate-900">You’re offline right now.</p>
                  <p className="mt-1 text-sm leading-6 text-slate-700">You can still review meals, but estimating and saving need a connection.</p>
                </div>
              </div>
            </ChatBubble>
          ) : null}

          {chatHistory.map((message) => (
            <ChatBubble key={message.id} role={message.role} compact={message.compact} tone={message.tone === 'success' ? 'success' : message.tone === 'warning' ? 'warning' : 'default'}>
              <p className={clsx('text-sm leading-6', message.role === 'user' ? 'font-medium text-slate-950' : 'text-slate-700')}>{message.text}</p>
            </ChatBubble>
          ))}

          {showStarterPanel ? (
            <ChatBubble role="assistant" compact>
              <div className="logger-starter-panel">
                <div className="logger-starter-hero">
                  <div>
                    <p className="text-sm font-semibold text-slate-950">Log like you’d text a coach</p>
                    <p className="mt-1 text-sm leading-6 text-slate-600">Give me a messy meal, a branded food, or a partial serving. I’ll turn it into reviewable nutrition with sources before anything saves.</p>
                  </div>
                  <div className="logger-starter-proof" aria-label="AI product capabilities">
                    <span>Understands corrections</span>
                    <span>Handles restaurants</span>
                    <span>Remembers repeats</span>
                  </div>
                </div>
                <p className="text-xs leading-5 text-slate-600">
                  Sending a message can share your text and meal context with OpenAI before you save.{' '}
                  <Link className="underline" href="/privacy#data-collection">How your data is used</Link>
                </p>
                <div className="logger-demo-card" aria-label="Sample interaction">
                  <div className="logger-demo-user">half a Chipotle chicken bowl and a Fairlife shake</div>
                  <div className="logger-demo-assistant">I’ll split the bowl serving, keep the branded shake separate, and show verification before you save.</div>
                </div>
                <div className="logger-starter-actions">
                  <button
                    type="button"
                    onClick={() => {
                      setComposerText(promptExamples[0]);
                      setUtilityMenuOpen(false);
                      composerRef.current?.focus();
                    }}
                    className="logger-starter-action"
                  >
                    Try example
                  </button>
                  <button type="button" onClick={() => openEntryMode('barcode')} className="logger-starter-action">
                    Barcode
                  </button>
                  <button type="button" onClick={() => openEntryMode('label')} className="logger-starter-action">
                    Nutrition label
                  </button>
                </div>

                {quickListNotice ? (
                  <div className="mt-4 rounded-[18px] border border-sky-200 bg-sky-50 px-4 py-3 text-sm leading-6 text-sky-800">
                    {quickListNotice}
                  </div>
                ) : null}

                <QuickListsPanel
                  filtered={filteredQuickLists}
                  hasRecents={quickLists.recents.length > 0}
                  search={quickListSearch}
                  onSearchChange={updateQuickListSearch}
                  settingsOpen={quickListSettingsOpen}
                  onToggleSettings={(kind) => setQuickListSettingsOpen((current) => (current === kind ? null : kind))}
                  onExport={exportQuickList}
                  onImport={importQuickList}
                  onAddFoods={loadFoodsIntoDraft}
                  onRemoveFavorite={(foodId) =>
                    setQuickLists((current) => ({ ...current, favorites: current.favorites.filter((candidate) => candidate.id !== foodId) }))
                  }
                  onClearRecents={() => setConfirmQuickListAction('clearRecents')}
                  onRenameTemplate={openRenameTemplateDialog}
                  onDeleteTemplate={(templateId) => setQuickLists((current) => ({ ...current, templates: deleteTemplate(current.templates, templateId) }))}
                  onUseTemplate={(template) => {
                    setQuickLists((current) => ({ ...current, templates: touchTemplate(current.templates, template.id) }));
                    loadFoodsIntoDraft(template.foods, `Add template: ${template.name}`);
                  }}
                />
              </div>
            </ChatBubble>
          ) : null}

          {!items.length && entryMode === 'barcode' ? (
            <BarcodeEntryPanel
              value={barcodeInput}
              onChange={setBarcodeInput}
              onLookup={lookupBarcode}
              onCancel={closeEntryMode}
              canLookup={canLookupBarcode}
              loading={loading}
            />
          ) : null}

          {!items.length && entryMode === 'label' ? (
            <NutritionLabelPanel
              draft={nutritionLabelDraft}
              onFieldChange={updateNutritionLabelField}
              onUse={useNutritionLabel}
              onCancel={closeEntryMode}
              loading={loading}
              isOnline={isOnline}
            />
          ) : null}

          {loading ? <TypingBubble title={typingCopy.title} subtitle={typingCopy.subtitle} /> : null}

          {error ? (
            <ChatBubble role="assistant" tone="warning" compact>
              <div className="space-y-3">
                <p className="text-sm leading-6 text-slate-700">{error}</p>
                {errorAction ? (
                  <button
                    type="button"
                    onClick={retryLastAction}
                    className="inline-flex items-center gap-2 rounded-full border border-amber-200 bg-white px-4 py-2 text-sm font-medium text-amber-700 transition hover:bg-amber-50 active:scale-[0.99]"
                  >
                    <RotateCcw className="h-4 w-4" />
                    Retry
                  </button>
                ) : null}
              </div>
            </ChatBubble>
          ) : null}

          {items.length ? (
            <MealReviewPanel
              items={items}
              totals={totals}
              trustSummary={trustSummary}
              confidence={confidence}
              memoryCue={memoryCue}
              estimateMode={assistantEstimateMode}
              expandedIndex={expandedIndex}
              onToggleExpanded={(index, open) => setExpandedIndex((current) => (open ? index : current === index ? null : index))}
              isFavorited={isFavorited}
              onToggleFavoriteFood={toggleFavoriteFood}
              onUpdateItem={updateItem}
              onRemoveItem={removeItem}
              onSave={saveMeal}
              canSave={canSaveMeal}
              saving={saving}
              hasSaved={hasSavedCurrentDraft}
              onSaveTemplate={openTemplateDialog}
              onAddItem={addManualItem}
              onSaveFavorite={saveFavorite}
              canSaveFavorite={canSaveFavorite}
              favoriteSaving={favoriteSaving}
              favoriteState={favoriteState}
              sourceReusableMealId={sourceReusableMealId}
              onRemoveFavorite={removeFavorite}
            />
          ) : null}

          {saveMessage ? (
            <ChatBubble role="assistant" tone="success" compact>
              <div className="space-y-3">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-emerald-700">Next</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => startAnotherMeal()} className="app-button-secondary inline-flex items-center gap-2 px-4 py-2 text-sm font-medium">
                    <Plus className="h-4 w-4" />
                    Log another
                  </button>
                  <Link href="/history" className="app-button-secondary inline-flex items-center gap-2 px-4 py-2 text-sm font-medium">
                    View history
                  </Link>
                </div>
              </div>
            </ChatBubble>
          ) : null}

          <div ref={feedEndRef} className="chat-feed-end" aria-hidden="true" />
        </div>
      </section>

      <div className="app-chat-composer-shell">
        <div className="app-chat-composer-inner app-screen">
          {utilityMenuOpen ? (
            <div className="chat-utility-menu">
              <button
                type="button"
                onClick={() => openEntryMode('barcode')}
                className={clsx('chat-utility-action', entryMode === 'barcode' && 'chat-utility-action-active')}
              >
                Barcode
              </button>
              <button
                type="button"
                onClick={() => openEntryMode('label')}
                className={clsx('chat-utility-action', entryMode === 'label' && 'chat-utility-action-active')}
              >
                Nutrition label
              </button>
              <button
                type="button"
                onClick={() => {
                  setComposerText(promptExamples[0]);
                  setUtilityMenuOpen(false);
                }}
                className="chat-utility-action"
              >
                Use an example
              </button>
            </div>
          ) : null}

          <div className="app-chat-composer-card">
            {!items.length && entryMode === 'chat' && !clarifyingQuestion && quickSuggestions.length ? (
              <div className="chat-suggestion-row" aria-label="Quick suggestions">
                {quickSuggestions.map((suggestion) => (
                  <button
                    key={suggestion.id}
                    type="button"
                    onClick={() => {
                      setUtilityMenuOpen(false);
                      sendAssistantMessage(suggestion.prompt);
                    }}
                    className="chat-suggestion-chip"
                  >
                    {suggestion.label}
                  </button>
                ))}
              </div>
            ) : null}

            <div className="chat-composer-meta-row">
              <label className="chat-meal-type-field">
                <select
                  aria-label="Meal type"
                  value={mealType}
                  onChange={(event) => {
                    const nextMealType = event.target.value as 'breakfast' | 'lunch' | 'dinner' | 'snack';
                    setMealType(nextMealType);
                    setAssistantState((current) => ({
                      ...current,
                      mealType: nextMealType,
                    }));
                  }}
                  className="chat-meal-type-select"
                >
                  {mealTypeOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <p className="chat-composer-hint">
                {compactComposerHint ?? (
                  <>
                    What you type is sent to OpenAI to estimate nutrition.{' '}
                    <Link className="underline" href={DATA_USE_PATH}>Privacy</Link>
                  </>
                )}
              </p>
            </div>

            <div className="chat-composer-row">
              <button
                type="button"
                onClick={() => setUtilityMenuOpen((current) => !current)}
                className={clsx('chat-utility-toggle', utilityMenuOpen && 'chat-utility-toggle-active')}
                aria-label="Open helper actions"
              >
                <Plus className="h-4 w-4" />
              </button>

              <div className="chat-composer-input-shell">
                <textarea
                  ref={composerRef}
                  value={composerText}
                  onChange={(event) => setComposerText(event.target.value)}
                  rows={1}
                  className="chat-composer-textarea"
                  aria-label="Meal description"
                  placeholder={clarifyingQuestion ? 'Add the one detail that matters here' : items.length ? 'Add, remove, or correct anything' : 'Tell me what you ate'}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      submitComposer();
                    }
                  }}
                />
                <button
                  type="button"
                  onPointerDown={(event) => {
                    if (composerRef.current === document.activeElement) event.preventDefault();
                  }}
                  onClick={() => {
                    submitComposer();
                    composerRef.current?.blur();
                  }}
                  disabled={!canSend}
                  className="chat-send-button"
                  aria-label={clarifyingQuestion ? 'Send clarification' : 'Send meal'}
                >
                  {loading ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <SendHorizontal className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <AppModal
        open={aiConsentOpen}
        title="Use AI to log meals?"
        description="MacroMesh sends what you type, your current meal, recent meal names, your goals and today's totals to OpenAI to identify foods and portions."
        onClose={() => answerAiConsent('denied')}
        footer={
          <>
            <button type="button" onClick={() => answerAiConsent('denied')} className="app-button-secondary px-4 py-2 text-sm font-medium">
              Not now
            </button>
            <button type="button" onClick={() => answerAiConsent('granted')} className="app-button-primary px-4 py-2 text-sm font-semibold">
              Agree and continue
            </button>
          </>
        }
      >
        <ul className="list-disc space-y-1.5 pl-5 text-sm leading-6 text-slate-700">
          <li>OpenAI does not train on it and keeps it for up to 30 days to prevent abuse.</li>
          <li>MacroMesh does not add your name, email, weight or Apple Health data. Anything you type is sent as written.</li>
          <li>Estimates can be wrong. Review each food before you save.</li>
          <li>Without AI you can still log with a barcode or nutrition label. Change this anytime in Profile.</li>
        </ul>
        <p className="mt-3 text-sm leading-6 text-slate-700">
          By agreeing you accept the <Link className="font-medium text-slate-900 underline underline-offset-2" href={TERMS_PATH}>Terms of Service</Link> and{' '}
          <Link className="font-medium text-slate-900 underline underline-offset-2" href={PRIVACY_POLICY_PATH}>Privacy Policy</Link>.
        </p>
      </AppModal>

      <AppModal
        open={templateDraftOpen}
        title="Save template"
        description="Name this reviewed meal so it can reload into review before saving again."
        onClose={() => {
          setTemplateDraftOpen(false);
          setTemplateDraftError(null);
        }}
        footer={
          <>
            <button
              type="button"
              onClick={() => {
                setTemplateDraftOpen(false);
                setTemplateDraftError(null);
              }}
              className="app-button-secondary px-4 py-2 text-sm font-medium"
            >
              Cancel
            </button>
            <button type="button" onClick={saveCurrentAsTemplate} className="app-button-primary px-4 py-2 text-sm font-semibold">
              Save
            </button>
          </>
        }
      >
        <label className="space-y-2 text-sm text-slate-600">
          <span>Template name</span>
          <input
            aria-label="Template name"
            value={templateDraftName}
            onChange={(event) => {
              setTemplateDraftName(event.target.value);
              setTemplateDraftError(null);
            }}
            placeholder={activePrompt || displayUserMessage || 'Weekday breakfast'}
            className="app-input px-4 py-3 text-sm"
          />
        </label>
        {templateDraftError ? <p className="mt-2 text-sm text-rose-700">{templateDraftError}</p> : null}
      </AppModal>

      <AppModal
        open={Boolean(templateRenameDialog)}
        title="Rename template"
        description="Update the saved meal name without changing its foods or nutrition."
        onClose={() => setTemplateRenameDialog(null)}
        footer={
          <>
            <button type="button" onClick={() => setTemplateRenameDialog(null)} className="app-button-secondary px-4 py-2 text-sm font-medium">
              Cancel
            </button>
            <button type="button" onClick={saveTemplateRename} className="app-button-primary px-4 py-2 text-sm font-semibold">
              Save
            </button>
          </>
        }
      >
        <label className="space-y-2 text-sm text-slate-600">
          <span>Template name</span>
          <input
            aria-label="Template name"
            value={templateRenameDialog?.name ?? ''}
            onChange={(event) => setTemplateRenameDialog((current) => current ? { ...current, name: event.target.value, error: null } : current)}
            className="app-input px-4 py-3 text-sm"
          />
        </label>
        {templateRenameDialog?.error ? <p className="mt-2 text-sm text-rose-700">{templateRenameDialog.error}</p> : null}
      </AppModal>

      <AppModal
        open={confirmQuickListAction === 'clearRecents'}
        title="Clear recents"
        description="Remove locally remembered recent foods from this device. Favorites, templates, and saved meals stay untouched."
        onClose={() => setConfirmQuickListAction(null)}
        footer={
          <>
            <button type="button" onClick={() => setConfirmQuickListAction(null)} className="app-button-secondary px-4 py-2 text-sm font-medium">
              Cancel
            </button>
            <button type="button" onClick={clearRecents} className="inline-flex items-center gap-2 rounded-full border border-rose-200 bg-rose-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-700">
              <Trash2 className="h-4 w-4" />
              Clear recents
            </button>
          </>
        }
      >
        <div className="rounded-[20px] border border-rose-100 bg-rose-50 px-4 py-3 text-sm leading-6 text-rose-800">
          This only clears the local quicklist. It does not delete meal history.
        </div>
      </AppModal>
    </div>
  );
}
