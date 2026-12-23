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
} from 'lucide-react';

import { AppModal } from '@/components/app-modal';
import { FoodIcon } from '@/components/food-icon';
import { withReviewedItems } from '@/lib/ai/mealPendingState';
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
  getItemSourceLabel,
  summarizeParsedItems,
} from '@/lib/trust';
import { useOnlineStatus } from '@/lib/use-online-status';
import { appFetch, connectionCopy, MEAL_REPLY_TIMEOUT_MS } from '@/lib/client-request';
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
  readUnsavedMeal,
  readUnsentText,
  writeUnsavedMeal,
  writeUnsentText,
  type MealTypeValue,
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
  defaultMealType,
  today = null,
}: QuickLogProps) {
  const router = useRouter();
  const firstName = userName?.trim()?.split(/\s+/)[0] ?? null;
  const initialMealType = initialDraft?.mealType ?? defaultMealType ?? getDefaultMealType();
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
          createChatMessage('assistant', buildInitialAssistantMessage({ firstName, editingMealId: initialDraft?.editingMealId ?? null, sourceReusableMealId: initialDraft?.sourceReusableMealId ?? null })),
          createChatMessage('user', initialDraft.rawText),
        ]
      : [createChatMessage('assistant', buildInitialAssistantMessage({ firstName, editingMealId: initialDraft?.editingMealId ?? null, sourceReusableMealId: initialDraft?.sourceReusableMealId ?? null }))],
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
  const [hasSavedCurrentDraft, setHasSavedCurrentDraft] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const leaveTimers = useRef<number[]>([]);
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
  // Null until the lists saved on this device are read, and for good when private browsing blocks them.
  const [storage, setStorage] = useState<Storage | null>(null);
  const [assistantMemory, setAssistantMemory] = useState<AssistantMemorySnapshot>(() =>
    mergeAssistantMemorySnapshots(createEmptyAssistantMemory(), seedAssistantMemory),
  );
  const [quickLists, setQuickLists] = useState(defaultQuickListsState);
  const [savedFoodsOpen, setSavedFoodsOpen] = useState(false);
  const [pendingEntryMode, setPendingEntryMode] = useState<EntryMode | null>(null);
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
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const screenRef = useRef<HTMLDivElement | null>(null);
  const composerShellRef = useRef<HTMLDivElement | null>(null);
  const saveAttempt = useRef<{ draft: string; key: string } | null>(null);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const lastMessageRef = useRef<HTMLDivElement | null>(null);
  const feedReady = useRef(false);
  const canSaveMeal = items.length > 0 && !saving && isOnline && !hasSavedCurrentDraft;
  const canSaveFavorite = items.length > 0 && !favoriteSaving && !(sourceReusableMealId && favoriteState === 'saved') && isOnline;
  const canSend = composerText.trim().length > 0 && !loading && isOnline;
  const canLookupBarcode = barcodeInput.replace(/\D/g, '').length >= 8 && !loading && isOnline;
  const hasItems = items.length > 0;
  const quickSuggestions = useMemo(
    () =>
      buildQuickSuggestions({
        favoriteMeals,
        recentMeals,
        assistantMemory,
        remainingProtein,
        remainingCalories,
        today,
      }),
    [assistantMemory, favoriteMeals, recentMeals, remainingProtein, remainingCalories, today],
  );
  const logAgainMeals = recentMeals.filter((meal, index) => meal.items.length > 0 && recentMeals.findIndex((other) => other.title === meal.title) === index).slice(0, 4);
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
  const compactComposerHint = clarifyingQuestion
    ? 'Short answer is enough.'
    : entryMode === 'barcode'
      ? 'Barcode open.'
      : entryMode === 'label'
        ? 'Label entry open.'
        : assistantState.activeMode === 'recommendation_mode'
          ? 'Ask for ideas naturally.'
          : null;

  useEffect(() => () => leaveTimers.current.forEach(window.clearTimeout), []);

  // The review total sticks just above the text box, whose height changes with its text and messages.
  useEffect(() => {
    const shell = composerShellRef.current;
    if (!shell || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => screenRef.current?.style.setProperty('--composer-height', `${shell.offsetHeight}px`));
    observer.observe(shell);
    return () => observer.disconnect();
  }, []);

  // Everything only this device knows is read after the first render, so that render matches the server's page.
  useEffect(() => {
    if (!initialDraft) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the server can't read this device's clock or storage
      setMealType(getDefaultMealType());
      const unsent = readUnsentText();
      if (unsent) setComposerText(unsent);
      const unsaved = readUnsavedMeal();
      if (unsaved) {
        setMealType(unsaved.mealType);
        setItems(unsaved.items);
        setAssistantState(unsaved.assistantState);
        setChatHistory(unsaved.chatHistory);
        setActivePrompt(unsaved.prompt);
        setDisplayUserMessage(unsaved.prompt);
        setConfidenceScore(unsaved.confidenceScore);
        setSourceReusableMealId(unsaved.sourceReusableMealId);
        saveAttempt.current = unsaved.saveAttempt;
      }
    }
    try {
      const deviceStorage = window.localStorage;
      const memory = parseAssistantMemory(deviceStorage.getItem(assistantMemoryStorageKey));
      const lists = loadQuickListsFromStorage(deviceStorage);
      setAssistantMemory(mergeAssistantMemorySnapshots(memory, seedAssistantMemory));
      setQuickLists(lists);
      setStorage(deviceStorage);
    } catch {
      // Private browsing can block storage. The lists then last for this visit only.
    }
    // Runs once. A new draft remounts the logger through its key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try {
      storage?.setItem(assistantMemoryStorageKey, JSON.stringify(assistantMemory));
    } catch {
      // Keep the current conversation in memory when browser storage is full.
    }
  }, [assistantMemory, storage]);

  useEffect(() => {
    if (!storage) return;
    try {
      saveQuickListsToStorage(storage, quickLists);
    } catch {
      // The lists remain usable in this session.
    }
  }, [quickLists, storage]);

  // Text that has not been answered yet survives a reload, including a message still on its way.
  useEffect(() => {
    writeUnsentText(loading && lastAssistantMessage ? lastAssistantMessage : composerText);
  }, [composerText, lastAssistantMessage, loading]);

  // So does a meal that was checked but not saved. Edits of a saved meal reload from the saved copy instead.
  useEffect(() => {
    if (initialDraft) return;
    writeUnsavedMeal(items.length && !hasSavedCurrentDraft && !editingMealId ? {
      items, assistantState, chatHistory, mealType, prompt: activePrompt || displayUserMessage, confidenceScore, sourceReusableMealId,
      saveAttempt: saveAttempt.current,
    } : null);
  }, [activePrompt, assistantState, chatHistory, confidenceScore, displayUserMessage, editingMealId, hasSavedCurrentDraft, initialDraft, items, mealType, saving, sourceReusableMealId]);

  useEffect(() => {
    if (!composerRef.current || (typeof CSS !== 'undefined' && CSS.supports?.('field-sizing', 'content'))) {
      return;
    }

    composerRef.current.style.height = '0px';
    composerRef.current.style.height = `${Math.min(composerRef.current.scrollHeight, 160)}px`;
  }, [composerText]);

  // The page opens at the top. After that, a new reply comes into view together with the meal total under it.
  useEffect(() => {
    if (!feedReady.current) {
      feedReady.current = true;
      return;
    }
    const target = hasItems ? lastMessageRef.current : feedEndRef.current;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    target?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: hasItems ? 'start' : 'end' });
  }, [chatHistory, loading, entryMode, hasItems]);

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

  function appendChatMessage(role: ChatMessage['role'], text: string, options?: Pick<ChatMessage, 'tone'>) {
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
    return withReviewedItems({
      ...assistantState,
      mealType,
      userName: assistantState.userName ?? userName ?? null,
      confidenceScore,
      sourceReusableMealId,
      editingMealId,
    }, items);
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
      leaveAfterSave('/?saved=1');
    } else {
      setHasSavedCurrentDraft(false);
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
      setChatHistory([createChatMessage('assistant', buildInitialAssistantMessage({ firstName }))]);
    }
  }

  /** Nothing is left to do here once a meal is saved: show the check, clear the screen, and go to the day it counts toward. */
  function leaveAfterSave(path: string) {
    setHasSavedCurrentDraft(true);
    leaveTimers.current = [
      window.setTimeout(() => setLeaving(true), 280),
      window.setTimeout(() => {
        // Unseen while the screen is clear, so Today opens at its top.
        window.scrollTo?.({ top: 0, behavior: 'instant' });
        router.replace(path);
      }, 480),
      // If the next page can't load, come back to an empty logger rather than a blank screen.
      window.setTimeout(() => {
        resetDraft();
        setLeaving(false);
      }, 8000),
    ];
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
    appendChatMessage('assistant', 'I added a custom item. Fill in what looks right and I’ll keep the rest in place.');
  }

  function loadRecentMealIntoDraft(meal: RecentMealQuickLog, triggerText?: string) {
    clearFeedback();
    setEntryMode('chat');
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
      appendChatMessage('user', triggerText);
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

    setSavedFoodsOpen(false);

    if (items.length && !hasSavedCurrentDraft) {
      const combined = [...items, ...foods.map((food) => food.parsedItem)];
      markDraftChanged();
      setItems(combined);
      setAssistantState((current) => ({ ...current, currentMealItems: combined }));
      appendChatMessage('assistant', `Added ${foods.length === 1 ? foods[0]!.name : `${foods.length} foods`} to this meal.`);
      return;
    }

    clearFeedback();
    setEntryMode('chat');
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
      appendChatMessage('user', triggerText);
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
    appendChatMessage('assistant', `Saved “${name}” as a template.`);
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

  async function sendAssistantMessage(message: string) {
    const trimmedMessage = message.trim();

    if (!trimmedMessage || loading) {
      return;
    }

    const localAction = detectLocalAssistantAction(trimmedMessage);
    if (localAction.kind !== 'none') {
      clearFeedback();
      setUtilityMenuOpen(false);
      setLastAssistantMessage(trimmedMessage);

      appendChatMessage('user', trimmedMessage);
      setComposerText('');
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
      appendChatMessage('assistant', localAction.reply);
      return;
    }

    if (!isOnline) {
      setError('You appear to be offline. Reconnect to update this meal.');
      setErrorAction('parse');
      return;
    }

    if (holdForAiConsent(() => void sendAssistantMessage(message))) return;

    const startedAt = Date.now();
    setTypingCopy(buildTypingCopy(trimmedMessage));
    setLoading(true);
    setError(null);
    setErrorAction(null);
    setLastParseOptions(null);
    setLastAssistantMessage(trimmedMessage);
    setUtilityMenuOpen(false);

    const sentMessage = createChatMessage('user', trimmedMessage);
    setChatHistory((current) => [...current, sentMessage]);
    setComposerText('');

    /** A message that did not get an answer goes back in the box, ahead of anything typed since. */
    function returnToComposer(reason: string) {
      setChatHistory((current) => current.filter((entry) => entry.id !== sentMessage.id));
      setComposerText((current) => (current.trim() ? `${trimmedMessage}\n${current}` : trimmedMessage));
      setError(reason);
      setErrorAction('parse');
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
      }, MEAL_REPLY_TIMEOUT_MS);

      const data = await response.json().catch(() => null);

      if (!response.ok) {
        returnToComposer(data?.error ?? 'We could not update that meal right now. Please try again.');
        return;
      }

      const assistantResponse = data as MealAssistantResponse;
      const elapsed = Date.now() - startedAt;
      const minimumDelay = Math.min(720, Math.max(220, trimmedMessage.split(/\s+/).length * 36));
      await waitForAssistantBeat(minimumDelay - elapsed);
      applyAssistantResponse(assistantResponse, trimmedMessage);
      appendChatMessage('assistant', assistantResponse.assistant_reply, {
        tone: assistantResponse.next_state.saved ? 'success' : 'default',
      });
    } catch (error) {
      returnToComposer(connectionCopy(error, 'We could not update that meal right now. Please try again.'));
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
    setLastParseOptions(options ?? null);
    setLastAssistantMessage(null);
    setUtilityMenuOpen(false);

    const fullText = isClarification ? `${prompt}\nAdditional detail: ${nextInput}` : isCorrection ? nextInput : prompt;

    if (!isDirectPackageInput && nextInput) {
      appendChatMessage('user', nextInput);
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
      }, MEAL_REPLY_TIMEOUT_MS);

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
        appendChatMessage('assistant', nextClarifyingQuestion);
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
    if (chatHistory.length > 1 || items.length || clarifyingQuestion) {
      resetDraft({ preserveThread: true });
    }

    clearFeedback();
    setEntryMode(mode);
    setUtilityMenuOpen(false);
  }

  /** Barcode and label entry start a new meal, so ask before dropping one that is not saved. */
  function chooseEntryMode(mode: EntryMode) {
    setUtilityMenuOpen(false);
    if (items.length && !hasSavedCurrentDraft) setPendingEntryMode(mode);
    else openEntryMode(mode);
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

      saveAttempt.current = null;
      setSaving(false);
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
      const savedDay = typeof data?.meal?.date === 'string' ? data.meal.date.slice(0, 10) : null;
      if (!editingMealId) leaveAfterSave(`/?saved=${data?.meal?.id ?? 1}`);
      else if (savedDay && today && savedDay !== today) leaveAfterSave(`/history?updated=${editingMealId}`);
      else leaveAfterSave(`/?updated=${editingMealId}`);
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
        sendAssistantMessage(composerText.trim() || lastAssistantMessage);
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
      appendChatMessage('user', message);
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
    <div ref={screenRef} className={clsx('logger-assistant-screen flex min-w-0 flex-col', leaving && 'logger-leaving')} inert={leaving}>
      <header className="logger-assistant-topbar app-screen">
        <Link href="/" aria-label="Back to Today" className="logger-topbar-button">
          <ArrowLeft className="h-5 w-5" aria-hidden="true" />
        </Link>
        <h1 className="logger-topbar-title">{editingMealId ? 'Edit meal' : 'Log a meal'}</h1>
      </header>

      <section className="logger-assistant-thread-shell app-screen">
        <LoggerSessionStrip items={loggerSnapshot} />

        <div className="chat-thread">
          {chatHistory.map((message, index) => (
            <div key={message.id} ref={index === chatHistory.length - 1 ? lastMessageRef : undefined} className="chat-message">
              <ChatBubble role={message.role} tone={message.tone}>
                <p className="whitespace-pre-line">{message.text}</p>
              </ChatBubble>
            </div>
          ))}

          {showStarterPanel ? (
            <p className="max-w-[34rem] text-[0.9375rem] leading-6 mm-secondary">
              Say it the way you’d tell a friend, like “half a Chipotle chicken bowl and a Fairlife shake.” You check every food before it saves.
            </p>
          ) : null}

          {showStarterPanel && logAgainMeals.length ? (
            <section className="mt-3" aria-labelledby="log-again-heading">
              <h2 id="log-again-heading" className="mm-headline">Log again</h2>
              <ul className="mt-1">
                {logAgainMeals.map((meal) => (
                  <li key={meal.id}>
                    <button type="button" className="log-again-row" onClick={() => loadRecentMealIntoDraft(meal)}>
                      <FoodIcon name={meal.title} size={44} />
                      <span className="line-clamp-2 min-w-0 flex-1 font-medium leading-snug">{meal.title}</span>
                      <span className="mm-numeric shrink-0 mm-secondary">
                        {Math.round(meal.totalCalories).toLocaleString('en-US')}
                        <span className="sr-only"> calories</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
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

          {items.length ? (
            <MealReviewPanel
              items={items}
              totals={totals}
              trustSummary={trustSummary}
              estimateMode={assistantEstimateMode}
              editing={Boolean(editingMealId)}
              remainingCalories={remainingCalories}
              unsentText={composerText.trim()}
              expandedIndex={expandedIndex}
              onToggleExpanded={(index) => setExpandedIndex((current) => (current === index ? null : index))}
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

          <div ref={feedEndRef} className="chat-feed-end" aria-hidden="true" />
        </div>
      </section>

      <div ref={composerShellRef} className="app-chat-composer-shell">
        <div className="app-screen">
          {!isOnline ? (
            <p role="status" className="mb-2 rounded-[10px] px-3 py-2 text-sm text-slate-900" style={{ background: 'var(--estimated-surface)' }}>
              You’re offline. Your meal and text stay here. Estimating and saving need a connection.
            </p>
          ) : null}
          {error ? (
            <div role="alert" className="mb-2 flex items-center justify-between gap-3 rounded-[10px] py-1 pl-3 pr-1 text-sm text-slate-900" style={{ background: 'var(--estimated-surface)' }}>
              <p className="py-1.5">{error}</p>
              {errorAction ? (
                <button type="button" onClick={retryLastAction} className="inline-flex min-h-11 shrink-0 items-center gap-2 px-3 font-semibold">
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  Retry
                </button>
              ) : null}
            </div>
          ) : null}

          {utilityMenuOpen ? (
            <div className="chat-utility-menu">
              <button type="button" onClick={() => chooseEntryMode('barcode')} className={clsx('chat-utility-action', entryMode === 'barcode' && 'chat-utility-action-active')}>
                Barcode
              </button>
              <button type="button" onClick={() => chooseEntryMode('label')} className={clsx('chat-utility-action', entryMode === 'label' && 'chat-utility-action-active')}>
                Nutrition label
              </button>
              <button
                type="button"
                onClick={() => {
                  setUtilityMenuOpen(false);
                  setQuickListNotice(null);
                  setSavedFoodsOpen(true);
                }}
                className="chat-utility-action"
              >
                Saved foods
              </button>
              {!composerText.trim() && !items.length ? (
                <button
                  type="button"
                  onClick={() => {
                    setComposerText(promptExamples[0]);
                    setUtilityMenuOpen(false);
                    composerRef.current?.focus();
                  }}
                  className="chat-utility-action"
                >
                  Try example
                </button>
              ) : null}
            </div>
          ) : null}

          {!items.length && entryMode === 'chat' && !clarifyingQuestion && !loading && quickSuggestions.length ? (
            <div className="chat-suggestion-row" role="group" aria-label="Quick suggestions">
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
                  {suggestion.food ? <FoodIcon name={suggestion.food} size={28} /> : null}
                  {suggestion.label}
                </button>
              ))}
            </div>
          ) : null}

          <div className="chat-composer-meta-row">
            <select
              aria-label="Meal type"
              value={mealType}
              onChange={(event) => {
                const nextMealType = event.target.value as MealTypeValue;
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
            <p className="chat-composer-hint">
              {compactComposerHint ?? (
                <>
                  What you type is sent to OpenAI to estimate nutrition. <Link href={DATA_USE_PATH}>Privacy</Link>
                </>
              )}
            </p>
          </div>

          <div className="chat-composer-row">
            <button
              type="button"
              onClick={() => setUtilityMenuOpen((current) => !current)}
              className={clsx('chat-utility-toggle', utilityMenuOpen && 'chat-utility-toggle-active')}
              aria-label="More ways to log"
              aria-expanded={utilityMenuOpen}
            >
              <Plus className="h-5 w-5" aria-hidden="true" />
            </button>

            <div className="chat-composer-input-shell">
              <textarea
                ref={composerRef}
                value={composerText}
                onChange={(event) => setComposerText(event.target.value)}
                rows={1}
                className="chat-composer-textarea"
                aria-label="Meal description"
                placeholder={clarifyingQuestion ? 'Type your answer' : items.length ? 'Add, remove, or correct' : 'Tell me what you ate'}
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
                {loading ? <LoaderCircle className="h-5 w-5 animate-spin" aria-hidden="true" /> : <SendHorizontal className="h-5 w-5" aria-hidden="true" />}
              </button>
            </div>
          </div>
        </div>
      </div>

      <AppModal
        open={pendingEntryMode !== null}
        title="Start a new meal?"
        description="You haven’t saved the meal you’re reviewing. Starting a barcode or label entry clears it."
        onClose={() => setPendingEntryMode(null)}
        footer={
          <>
            <button
              type="button"
              onClick={() => {
                if (pendingEntryMode) openEntryMode(pendingEntryMode);
                setPendingEntryMode(null);
              }}
              className="app-button-secondary px-4 text-sm font-medium"
            >
              Clear and start new
            </button>
            <button type="button" onClick={() => setPendingEntryMode(null)} className="app-button-primary px-4 text-sm font-semibold">
              Keep reviewing
            </button>
          </>
        }
      />

      <AppModal open={savedFoodsOpen} title="Saved foods" description="Add one to your meal, then check it before you save." onClose={() => setSavedFoodsOpen(false)}>
        {quickListNotice ? (
          <p role="status" className="mb-3 text-sm font-medium" style={{ color: 'var(--mm-accent)' }}>
            {quickListNotice}
          </p>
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
      </AppModal>

      <AppModal
        open={aiConsentOpen}
        title="Use AI to log meals?"
        description="MacroMesh sends what you type, your current meal, recent meal names, your goals and today's totals to OpenAI to identify foods and portions."
        onClose={() => answerAiConsent('denied')}
        footer={
          <>
            <button type="button" onClick={() => answerAiConsent('denied')} className="app-button-secondary px-4 text-sm font-medium">
              Not now
            </button>
            <button type="button" onClick={() => answerAiConsent('granted')} className="app-button-primary px-4 text-sm font-semibold">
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
              className="app-button-secondary px-4 text-sm font-medium"
            >
              Cancel
            </button>
            <button type="button" onClick={saveCurrentAsTemplate} className="app-button-primary px-4 text-sm font-semibold">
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
            <button type="button" onClick={() => setTemplateRenameDialog(null)} className="app-button-secondary px-4 text-sm font-medium">
              Cancel
            </button>
            <button type="button" onClick={saveTemplateRename} className="app-button-primary px-4 text-sm font-semibold">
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
            <button type="button" onClick={() => setConfirmQuickListAction(null)} className="app-button-secondary px-4 text-sm font-medium">
              Cancel
            </button>
            <button type="button" onClick={clearRecents} className="inline-flex items-center gap-2 min-h-11 rounded-2xl bg-rose-600 px-4 text-sm font-semibold text-white">
              <Trash2 className="h-4 w-4" />
              Clear recents
            </button>
          </>
        }
      >
        <div className="text-sm leading-6 mm-secondary">
          This only clears the local quicklist. It does not delete meal history.
        </div>
      </AppModal>
    </div>
  );
}
