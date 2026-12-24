import { foldDishFillings } from '@/lib/nutrition/dishFillings';
import { singularUnit, sourcedDishRow } from '@/lib/ai/sourcedDish';
import { spellOutWith, trailingCountFirst, withoutHedge, withoutShorthand } from '@/lib/ai/messyInput';
import { describedRow, foodThenCalories, restatedAmount } from '@/lib/ai/restatedFood';
import { matchRow, resolveRemoval, type Removal } from '@/lib/ai/removeFood';
import { namedAmountEdit } from '@/lib/ai/namedAmountEdit';
import { isFoodNoun } from '@/lib/nutrition/trust/foodVocabulary';
import { calendarDayInTimeZone } from '@/lib/calendar-day';
import { householdPortions } from '@/lib/nutrition/householdPortions';
import { exactWeight } from '@/lib/nutrition/exactWeight';
import { scalePortion } from '@/lib/nutrition/scaling';
import { mealDescription, readWeight, weighedFood } from '@/lib/nutrition/weighedFood';
import { mealFraction, parsePortionCorrection } from '@/lib/ai/mealContract';
import catalogData from '@/data/nutrition-catalog.json';
import { customizeOrder, editPortions, replaceWeight, revisePortion, portionSwap, specificPortion } from '@/lib/nutrition/portionFollowUp';
import { correctedPortion } from '@/lib/nutrition/correctedPortion';
import { countedMenuWithMeasuredSides, exactMenuPortion, explicitPackagedPortion, isSupplementalMenuItem, mealFragments, uncertainOrder, weighedFoods, measuredSides, measuredItem, portionReference, restaurantOrderWithMeasuredSide } from '@/lib/nutrition/portionReference';
import { normalizeKnownFoodTypos } from '@/lib/nutrition/trust/foodVocabulary';
import { parseCount, normalizeLeadingDecimalText, normalizeQuantityUnit } from '@/lib/nutrition/quantityText';
import OpenAI from 'openai';

import { getMockParsedMeal } from '@/lib/ai/mock';
import { normalizeQuantityNotation } from '@/lib/nutrition/quantityText';
import {
  normalizeText,
  normalizeFoodText,
  parseLeadingServingFood,
  stripConversationalLeadIn,
  makeGenericEstimate,
  dedupeParsedItems,
  makeCerealMilkItem,
  estimateBroccoli,
  detectKnownFoodEstimates, recipeEstimate,
  detectChipotleBowlEstimate,
  restaurantIdentityCues,
  detectRestaurantCue,
  messageHasRestaurantCue,
  messageHasPackagedBrandCue,
  isSeparateChipotleSide,
  isChipotleBuildName,
  dropItemsInsideChipotleBuild,
  dropCombinationCountedTwice,
  stripEmotionalPreface,
  stripCorrectionLeadIn,
  cleanMealMutationFoodText,
} from '@/lib/nutrition/knownFoodFallback';
import { getOpenAIMealModel, getServerOpenAIApiKey } from '@/lib/ai/runtimeConfig';
import { getOpenAIReplyTimeoutMs, isMockMealParserAllowed } from '@/lib/ai/runtimeConfig';
import { warmFoodTables } from '@/lib/ai/warmFoodTables';
import { createFoodPipelineTrace, recordOpenAIIntent, type FoodPipelineTrace } from '@/lib/ai/foodPipelineTrace';
import { mapFoodIntelligenceToMealAssistantDecision, runOpenAIFoodIntelligence, type FoodIntelligenceOutcome, type FoodIntelligenceResult } from '@/lib/ai/openaiFoodIntelligence';
import { expandFoodEmoji, expandFoodShorthand, countDozens, invalidAmountQuestion, plainAmounts } from '@/lib/ai/messageAmounts';
import { frameMealMessage } from '@/lib/ai/mealFraming';
import { calorieOnlyItem, foodWithItsNumbers, statedCaloriePack, statedCaloriesAnswer, titleCaseFoodLabel } from '@/lib/ai/userCalories';
import { getTrustedCatalogEstimate } from '@/lib/ai/trusted';
import {
  type MealAssistantAction,
  type MealAssistantContext,
  type MealAssistantItem,
  type MealAssistantMemoryMeal,
  type MealAssistantModelOutput,
  type MealAssistantOperation,
  type MealAssistantResponse,
  type MealAssistantState,
  type MealAssistantTranscriptMessage,
  type PendingClarificationDetails,
} from '@/lib/ai/mealAssistantSchema';
import {
  buildIrrelevantModifierReply,
  buildNoMealMacroReply,
  buildPendingMealMacroReply,
  buildPendingReviewReply,
  buildSavedMealMacroReply,
  buildStalePendingReply,
  createReadyPendingMeal,
  discardPendingMeal,
  extractMealTypeCorrection,
  getActivePendingMeal,
  hasActivePendingMeal,
  isIrrelevantModifierRemoval,
  isMacroRequestMessage,
  isPendingDiscardMessage,
  isPendingMealExpired,
  markPendingMealSaveFailed,
  markPendingMealSaved,
  markPendingMealStale,
  migratePendingMealState,
  syncPendingMealWithCurrentItems,
  updatePendingMealType,
  formatPendingMealItemTitle,
} from '@/lib/ai/mealPendingState';
import type { ParsedFoodItem, ParsedMealResponse } from '@/lib/ai/types';
import type { FoodIntelligenceUserData } from '@/lib/food-intelligence/engine';
import { saveConfirmedMeal, updateSavedMeal } from '@/lib/meals';
import { resolveNutritionEstimate } from '@/lib/nutrition/resolver';
import { isUncertainIdentity, pendingChoicePhrase } from '@/lib/ai/foodChoice';
import { measuredLookupText, preparedReference, usdaAskItem, usdaTableItemFor } from '@/lib/nutrition/providers/usdaTable';
import { countPiecesNotOrders } from '@/lib/nutrition/orderPieces';
import { answersToName, brandNotSaid, everydayFoodWords, isEverydayWord, saysAnotherDish, unheardOfDish, unknownNameIn } from '@/lib/nutrition/unknownFood';
import { readSpokenOrder, sharesItemName, sizeNotOnFile } from '@/lib/nutrition/spokenMenu';
import { namesAFood } from '@/lib/nutrition/usdaLoose';
import { answersSpokenFood, readSpokenMeal } from '@/lib/nutrition/spokenMeal';
import { foodWords as usdaFoodWords, isReviewedUsdaName, readAmount, singular as singularFood } from '@/lib/nutrition/usdaTable';
import { spokenServing } from '@/lib/nutrition/spokenServing';
import { usdaDensityEstimate, withoutUnsaidRaw } from '@/lib/nutrition/usdaDensity';
import { dietVersion, findCatalogFoodMatch } from '@/lib/nutrition/catalog';
import { normalizeParsedMealResponse } from '@/lib/ai/normalize';
import { normalizeFoodQuery } from '@/lib/nutrition/normalizeFoodQuery';
import { detectBrands, normalizeBrandText } from '@/lib/nutrition/trust/brandLexicon';
import { isCommonFoodWord, isFoodWord, namedWordsInQuery, splitFoods } from '@/lib/nutrition/trust/foodVocabulary';
import { checkIdentity } from '@/lib/nutrition/trust/identityGate';
import { isCountableServingUnit, normalizeServingUnit as normalizeNutritionServingUnit, scaleNutritionItemOnce } from '@/lib/nutrition/scaling';
import { buildLearnedFoodItem, isLearnedFoodItem, learnedFoodMatchKey, type LearnedFood } from '@/lib/nutrition/learnedFoods';
import { splitHomemadeDish } from '@/lib/nutrition/homemadeDishes';
import { applyStandardPortion } from '@/lib/nutrition/standardPortions';
import { withPlausibleCount } from '@/lib/nutrition/countSanity';
import { findMissingNamedToppings, standardizeNamedToppingPortions } from '@/lib/nutrition/namedToppings';
import { countedCandy, needsBagSize, snackLabelQuestion } from '@/lib/nutrition/snackIdentity';
import { keepNamedFallbackFoods } from '@/lib/nutrition/fallbackIdentity';
import { nameForAmount } from '@/lib/food-amount';
import { foodLeftOut, isMissedFoodRow, notCountedRow, saysNothingEaten, usdaNamedRow } from '@/lib/ai/missingFoods';
import { countedDrinks, drinkLabel, namedLabelRow } from '@/lib/nutrition/namedLabel';
import { findCatalogFoodById, getCatalogFoods, scaleCatalogFood, scaleParsedFoodItem, snackLabel } from '@/lib/nutrition/catalog';
import { packageNamedFor, packagePortion, packagedFoods, packagesInMeal } from '@/lib/nutrition/packagePortion';
import { dominosSlice, mergeSplitPizzaToppings } from '@/lib/nutrition/pizzaToppings';
import { applyRestaurantPlate } from '@/lib/nutrition/restaurantPlates';
import { exactRestaurantMeal, exactRestaurantPortion } from '@/lib/nutrition/menuPortion';
import { hasImpossibleMacros } from '@/lib/nutrition/trust/macroCheck';
import { gramsNameProteinLine, labelRungs, rungOf } from '@/lib/nutrition/trust/sourceLadder';
import { deterministicParse } from '@/lib/nutrition/ir/deterministicParse';
import { countCorrectionWordMatches, fatAddingPrep, parseBrandReveal, parseNamedCountCorrection, parsePrepCorrection, replaceCountedMenuSize, withPrep } from '@/lib/ai/followUpCorrections';
import { readCardEdit, readTrade } from '@/lib/ai/cardEdits';
import { milkInItsDrink } from '@/lib/ai/spokenAmounts';
import { canonicalFollowUp } from '@/lib/ai/followUpPhrasing';
import { holdsWords, namedAfterSentence, readShortFollowUp, readSwap } from '@/lib/ai/shortFollowUp';
import { uncertaintyQuestion } from '@/lib/ai/uncertainFood';
import { oneServing, amountOnly, asksAmount, saysSize, saysUsualAmount, withoutPackage } from '@/lib/ai/spokenPackages';
import { tidyMealChatter } from '@/lib/ai/mealChatter';
import { applyCountCorrection, applyStatedProteinLine, parseCountOnlyCorrection, parseSizeOnlyCorrection, withSize } from '@/lib/ai/mealContract';

const greetingRegex = /^(?:hi|hello|hey|yo|sup|good morning|good afternoon|good evening)\b/i;
const continuationRegex = /^(?:and|also|plus|with|anyway|wait(?:\s+also)?|i also had|and i had|also add|throw in|add)\b/i;
const removeRegex = /^(?:(?:nvm|nevermind|never mind)\s+)?(?:remove|delete|drop|without|hold the|skip the)\s+(.+)$|^no\s+(?!i\b|actually\b|instead\b|make\b|change\b|update\b|that\b|this\b|it\b|just\b)(.+)$/i;
const startNewRegex = /^(?:start over|new meal|clear this|reset|fresh one|different meal)\b/i;
const saveRegex = /^(?:save(?: it| that| this)?|log(?: it| that| this)|confirm(?: it| that| this| meal| entry)?|looks good|done)\b|\b(?:save|log|confirm)\s+(?:it|that|this|meal|entry)\b/i;
const negatedSaveRegex = /\b(?:do not|don't|dont|never|not)\s+(?:save|log|confirm)(?:\s+(?:it|that|this|meal|entry))?\b/i;
const saveQuestionRegex = /^(?:should\s+(?:i|we)|do you think i should|think i should)\s+(?:save|log|confirm)(?:\s+(?:it|that|this|meal|entry))?[?.! ]*$/i;
const explicitQuantityUpdateRegex = /^(?:actually\s+)?(?:make|change|update)\s+(?:it|that|this)(?:\s+to)?\s+(\d+(?:\.\d+)?|\.\d+|a half|half|three quarters?|a quarter(?! pounder)|quarter(?! pounder)|a|an|one|two|three|four|five|six|seven|eight|nine|ten)\b/i;
const editRegex = /^(?:edit(?: it| that| this)?|change(?: it| that| this)?|tweak(?: it| that| this)?|adjust(?: it| that| this)?)\b/i;
const reviewRegex = /\b(?:review (?:it|this|that)|show me (?:the )?(?:meal|review)|what do i have so far|show me what i have)\b/i;
const quantityOnlyRegex = /^(?:actually|make that|update that to|it was|that was|no|i meant|instead)\s+(?:only\s+)?(\d+(?:\.\d+)?|\.\d+|a half|half|three quarters?|a quarter(?! pounder)|quarter(?! pounder)|a|an|one|two|three|four|five|six|seven|eight|nine|ten)\b/i;
const directQuantityRegex = /^(\d+(?:\.\d+)?|\.\d+|a half|half|three quarters?|a quarter(?! pounder)|quarter(?! pounder)|a|an|one|two|three|four|five|six|seven|eight|nine|ten)(?:\s*x)?\b/i;
const casualRegex = /^(?:hi|hello|hey|yo|sup|what(?:'|’)??s up|thanks|thank you|cool|okay|ok|nice|lol|how are you|how(?:'|’)??s your day)\b/i;
const offTopicRegex = /\b(?:weather|movie|music|homework|code|browser|news|sports|joke|workout|gym|training|lift|lifting|destroyed me)\b/i;
const repeatYesterdayRegex = /\b(?:repeat|log|use|same as|what(?: did)? i (?:have|eat|log))\s+yesterday(?:'?s)?\b|\byesterday(?:'?s)?\b/i;
const usualRegex = /\b(?:same as usual|my usual|the usual|usual)\b/i;
const repeatCueRegex = /\b(?:same|usual|again|repeat|yesterday|last time|last meal)\b/i;
const followUpMacroRegex = /\bwhat about (?:carbs?|protein|fat|calories?)\b|\bhow about (?:carbs?|protein|fat|calories?)\b/i;
const calorieLeftRegex = /\b(?:how many|how much|what(?:'s| is))\s+(?:calories?|cals?)\s+(?:do i have\s+)?(?:left|remaining)\b|\b(?:calories?|cals?|cal)\s+left\b/i;
const proteinLeftRegex = /\b(?:how many|how much|what(?:'s| is))\s+protein\s+(?:do i have\s+)?(?:left|remaining)\b|\bprotein\s+left\b/i;
const carbsQuestionRegex = /\b(?:carbs?|carbohydrates?)\b/i;
const fatQuestionRegex = /\b(?:fat|fats)\b/i;
const proteinQuestionRegex = /\bprotein\b/i;
const caloriesQuestionRegex = /\bcalories?\b/i;
const onTrackRegex = /\bam i on track\b|\bhow am i doing\b|\bdid i hit my goal\b|\bon track\b/i;
const dinnerSuggestionRegex = /\b(?:what should i eat tonight|what should i have tonight|what should i eat for dinner|what should i have for dinner|dinner idea|dinner ideas|dinner diea|dinner dieas|idea for dinner|ideas for dinner|good idea for dinner|good dinner idea|good dinner ideas|yummy dinner|tonight idea|tonight ideas)\b/i;
const snackSuggestionRegex = /\b(?:high protein snack|protein snack|sweet snack|healthy sweet snack|snack idea|snack ideas|what should i snack on|what's a good snack|what is a good snack)\b/i;
const snackRoomRegex = /\b(?:do i have room for a snack|room for a snack|can i have a snack|can i fit a snack|i(?: am|'m) in the snack room|in the snack room)\b/i;
const recommendationRegex = /\b(?:what should i eat|what should i have|what sounds good|give me (?:an?|some)?\s*(?:yummy\s+)?(?:dinner\s+)?(?:ideas?|dieas?)|any ideas?|recommend|suggest|something (?:sweet|lighter|healthy|healthier)|healthy snack|healthy dessert|dessert idea|quick meal|quick food|restaurant idea|healthier version|lighter version|good idea for dinner|good dinner idea|yummy dinner|high protein breakfast|breakfast idea|breakfast ideas|healthy breakfast|what should i eat for breakfast|what should i have for breakfast)\b/i;
const sweetHealthyRegex = /\b(?:sweet|dessert)\b.*\b(?:healthy|healthier|lighter|light)\b|\b(?:healthy|healthier|lighter|light)\b.*\b(?:sweet|dessert)\b/i;
const healthyTreatRegex = /\b(?:healthy treat|healthy snack|healthier treat|dessert|sweet snack)\b/i;
const lighterVersionRegex = /\b(?:lighter|healthier)\s+(?:version|option)\b|\bsomething lighter\b|\bhealthier version\b/i;
const recommendationFollowUpRegex = /^(?:something|anything|maybe|more|less|lower|higher|another|other|different|not that|not really|too heavy|too much|too many|sweeter|sweet|savory|lighter|healthier|quicker|quick|easy|easier|more protein|higher protein|high protein|lower carb|less carb|more filling|filling|dessert|snacky)\b/i;
const grilledSwapRegex = /\b(?:make it grilled|grilled instead|swap .* for grilled|make that grilled)\b/i;
const doubleThatRegex = /^(?:double that|double it|make it double|double this)\b/i;
const comparisonRegex = /\b(?:better than|vs\.?|versus|compare)\b/i;
const currentMealProteinRegex = /\b(?:how much|how many|what(?:'s| is)).*protein.*(?:this|that|meal|shake|bowl|burger)\b|\bhow much protein is (?:this|that)\b/i;
const currentMealCaloriesRegex = /\b(?:how many|how much|what(?:'s| is)).*calories?.*(?:this|that|meal|shake|bowl|burger)\b|\bhow many calories is (?:this|that)\b/i;
const enoughProteinRegex = /\b(?:was|is)\s+(?:that|this|it|the meal)\s+enough\s+protein\b|\benough protein\??$/i;
const mealTypeHintRegex = /\b(breakfast|lunch|dinner|snack)\b/i;
const weeklySummaryRegex = /\b(?:how(?:'s| is) (?:this|my) week|weekly summary|week so far|how am i doing this week|this week)\b/i;
const stopWordRegex = /\b(i|me|my|mine|had|have|ate|drank|log|repeat|again|same|usual|use|using|as|the|a|an|for|to|of|this|that|yesterday|today|tonight|please|my|last|meal|food)\b/g;
const laughRegex = /^(?:lol|lmao|haha+|hehe+|rofl|😂|🤣)+[!. ]*$/i;
const appreciationRegex = /^(?:thanks|thank you|thx|appreciate it)[!. ]*$/i;
const frustrationRegex = /\b(?:ugh|oops|my bad|sorry|whoops|damn|dang|wtf|fuck|fucking|shit|frustrat(?:ed|ing))\b/i;
const confusionComplaintRegex = /\b(?:makes no sense|make no sense|that is wrong|that's wrong|this is wrong|wrong item|not what i meant|confusing|messed that up|messed up|you messed that up|you messed up|fix that|fix this)\b/i;
const negativeFeedbackRegex = /^(?:no|nah|nope|wrong|try again|bro what|nvm|never mind|(?:no|nah|nope)\s+(?:that(?:'s| is)?\s+)?(?:not right|wrong|way off|not even close)|that(?:'s| is) not right|that(?:'s| is) way off|way off|not right|not even close)[!. ]*$/i;
const jokeRequestRegex = /\b(?:tell me a joke|say a joke|joke)\b/i;
const sizeUpRegex = /\b(?:huge|massive|giant|enormous|really big|extra big|super big|heaping|piled high)\b/i;
// "it was a pretty big plate", "the portion was large": a bigger serving of what's logged, not a new food.
// Kept apart from food names like "Big Mac" or "large fries" by requiring a portion word or a "was" before it.
const moderateSizeUpRegex = /\b(?:(?:was|were|is|it's|its|that's|thats)\s+(?:a\s+)?(?:(?:pretty|really|very|kinda|kind of|quite|super|fairly)\s+)?(?:big|large|bigger|larger)(?:\s+(?:plate|playe|plat|portion|serving|helping|bowl|order|one|meal))?\s*[.!]*$|(?:big|large|bigger|larger|generous)\s+(?:plate|playe|plat|portion|serving|helping)s?\b|(?:plate|portion|serving|helping)s?\s+(?:was|were)\s+(?:(?:pretty|really|very|kinda|quite)\s+)?(?:big|large))/i;
const sizeDownRegex = /\b(?:small|tiny|light|not that much|pretty small)\b/i;
const healthyCueRegex = /\b(?:healthy|balanced|pretty healthy|pretty balanced|not too bad|clean)\b/i;
const mealDescriptorReferenceRegex = /\b(?:that|this|it|meal|burger|bowl|shake|sandwich|breakfast|lunch|dinner|snack)\b/i;
const ambiguousFollowUpRegex = /^(?:what about that|what about it|how about that|how about it|is that okay|is it okay|does that work|which one|what do you mean|what does that mean|wdym|wym|huh|wait)\b/i;
const clarificationMetaQuestionRegex = /^(?:like what|what details?|what detail do you need|what do you need|what info|what information|what kind of details?|what do you mean|what does that mean|wdym|wym|huh|examples?\??|such as\??|like\??)$/i;
const nothingYetRegex = /^(?:nothing|nothing yet|not yet|haven't eaten yet|havent eaten yet|no food yet|none yet|nothing today)\b/i;
const alreadySentFoodRegex = /^(?:i did|i already did|i just did|already did|i told you|sent it|i sent it)\b/i;

const genericResolvedFoodRegex = /^(?:estimated\s+)?(?:mixed\s+)?meal(?:\s+estimate)?$|^food(?:\s+item)?$|^item$/i;
const pizzaNameRegex = /\bpizza\b/i;
const pizzaSliceUnitRegex = /\b(?:slice|slices)\b/i;
const genericFallbackNameRegex = /\b(?:estimated mixed meal|mixed meal|meal item|unknown food)\b/i;
const correctionCueRegex = /^(?:actually|no|nah|i meant|make that|change (?:it|that|this)|update (?:it|that|this)|(?:lets|let's) go back to|go back to|back to|instead|not )\b/i;
const discourseFoodBlockerRegex = /\b(?:actually|make that|instead(?: of)?|what should i eat|what should i have|tonight|add that|change it|change that|remove|keep|also|btw|wym|what do you mean)\b/i;
const strongFoodSignalRegex = /\b(?:sunflower seeds?|seeds?|cookie|cookies|oatmeal|oats?|blueberr(?:y|ies)|greek yogurt|cottage cheese|cheese|rice cakes?|rice|peanut butter|toast|eggs?|bacon|orange juice|hash browns?|pizza|little caesars?|chipotle|taco\s*bell|tacobell|wendy'?s|mcdouble|mc double|mcdonald'?s?|mc\s*donalds?|chic?k?[-\s]*fil[-\s]*a|starbucks|subway|white castle|arby'?s?|arbys|burger\s*king|burgerking|panda express|domino'?s?|dominos|pizza hut|raising canes?|canes|popeyes|panera|dunkin|kfc|five guys|jersey mikes?|trader joe'?s?|mcchicken|big mac|nuggets?|tacos?|sandwich|sandwhich|butterburgers?|burgers?|fries|fry|latte|macchiato|footlong|slider|orange chicken|caniac|mac and cheese|fairlife|core power|quest|pop[-\s]*tarts?|cheez[-\s]*its?|cheezits?|beans?|pickles?|bananas?|apples?|corn|butter|protein bars?|protein shake|protein powder|whey|shakes?|grilled chicken|chicken breast|chicken tenders?|chicken|turkey sausage|sausage|coke zero|coke|soda|chips?|guac(?:amole)?|broccoli|cereal|cinnamon toast crunch|granola|milk|coffee|muffins?|steak|potatoes|salmon|avocado|salsa|sauce|ranch|pasta|gummy worms?|skittles?|snickers?|m&ms?|mms?|candy|candies|candy bars?|kombucha|popcorn)\b/i;

const emptyContext: MealAssistantContext = {
  favoriteMeals: [],
  recentMeals: [],
  assistantMemory: undefined,
  nutritionPreferences: null,
  proteinGoal: null,
  dailyCalorieGoal: null,
  todayProtein: null,
  todayCarbs: null,
  todayFat: null,
  todayCalories: null,
  remainingProtein: null,
  remainingCarbs: null,
  remainingFat: null,
  remainingCalories: null,
  todayMealCount: null,
};

const fallbackRecommendationOptions: FallbackRecommendationOption[] = catalogData.estimateOnly.recommendations.map(option => {
  const { label, mealType, calories, protein, carbs, fat, tags } = option;
  if (mealType !== 'lunch' && mealType !== 'breakfast' && mealType !== 'snack' && mealType !== 'dinner') throw Error('Unknown recommendation meal type');
  return { label, mealType, calories, protein, carbs, fat, tags };
});

type MealAssistantRunInput = {
  message: string;
  /** What the person typed, before the wording was tidied ("add" is put in front of some follow-ups). */
  typedMessage?: string;
  state: MealAssistantState;
  context?: MealAssistantContext;
  userPreferences?: string | null;
  conversationHistory?: MealAssistantTranscriptMessage[];
};

type NutritionResolver = ((args: { item: MealAssistantItem; mealType: MealAssistantState['mealType']; trace?: FoodPipelineTrace }) => Promise<ParsedMealResponse | null>) & {
  // Foods this person corrected before; checked ahead of every database lookup.
  learnedFoods?: LearnedFood[];
};
type ModelClassifier = (args: MealAssistantRunInput, trace?: FoodPipelineTrace) => Promise<MealAssistantModelOutput>;
type SaveExecutor = (args: { state: MealAssistantState; items: ParsedFoodItem[] }) => Promise<void>;
type NormalizedMealAssistantOperation = {
  action: MealAssistantAction;
  target_item: string | null;
  target_item_id: string | null;
  target_item_index: number | null;
  items: MealAssistantItem[];
  should_lookup_nutrition: boolean;
  should_save_meal: boolean;
};

type OperationApplicationResult = {
  nextItems: ParsedFoodItem[];
  removedTargets: string[];
  summaryParts: string[];
  resolvedItems: ParsedFoodItem[];
  shouldSaveMeal: boolean;
  mutated: boolean;
};

type AssistantReplyGenerator = (args: {
  input: MealAssistantRunInput;
  decision: MealAssistantModelOutput;
  draftReply: string;
  nextState: MealAssistantState;
  mealItems: ParsedFoodItem[];
  context: MealAssistantContext;
  saved: boolean;
  clarificationQuestion: string | null;
  removedTargets: string[];
}) => Promise<string | null>;

type MealAssistantDependencies = {
  classify?: ModelClassifier;
  resolveItemNutrition?: NutritionResolver;
  learnedFoods?: LearnedFood[];
  saveMeal?: SaveExecutor;
  generateAssistantReply?: AssistantReplyGenerator;
  trace?: FoodPipelineTrace;
  /** Shared by every step of one message. Once the AI fails, the rest of that message is read without it. */
  model?: { down: boolean };
};

type MemoryEntry = MealAssistantMemoryMeal & {
  source: 'favorite' | 'recent' | 'memory';
};

type MemoryMatch = {
  candidate: MemoryEntry;
  mode: 'yesterday' | 'usual' | 'recent';
  appendToCurrentMeal: boolean;
};

type RecommendationProfile = {
  mealType: MealAssistantState['mealType'] | null;
  wantsSweet: boolean;
  wantsHighProtein: boolean;
  wantsLight: boolean;
  wantsRestaurant: boolean;
  wantsQuick: boolean;
  wantsHealthy: boolean;
  wantsLowerCarb: boolean;
  prefersCurrentRecommendationThread: boolean;
  maxCalories: number | null;
  minProtein: number;
};

type FallbackRecommendationOption = {
  label: string;
  mealType: MealAssistantState['mealType'];
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  tags: string[];
};

type MixedIntentSplit = {
  foodMessage: string | null;
  followUpMessage: string | null;
};

function sumTotals(items: ParsedFoodItem[]) {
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

function isLikelyNonsenseInput(message: string) {
  const normalized = normalizeFoodText(message);
  const compact = normalized.replace(/\s+/g, '');

  if (!compact || strongFoodSignalRegex.test(normalized)) {
    return false;
  }

  return /^(?:asdf+|asdfghjkl+|qwerty+|blah+|test+|[bcdfghjklmnpqrstvwxyz]{7,})$/.test(compact);
}

function sanitizeAssistantText(text: string) {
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

function shorten(text: string, max = 72) {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function tokenizeText(text: string) {
  return normalizeFoodText(text)
    .replace(stopWordRegex, ' ')
    .split(/\s+/)
    .map((token) => token.trim())
    .filter(Boolean);
}

function namesFoodNotInMeal(target: string, items: ParsedFoodItem[]) {
  // "1.5 cups, with a sliced peach" sizes the food on the card and adds another.
  const foods = namesAFood(target) && !/^\W*(?:with|and|plus|but)\b/i.test(target) ? usdaFoodWords(target) : [];
  return foods.length > 0 && !foods.some(word => items.some(item => buildItemTargetHints(item).some(hint => countCorrectionWordMatches(word, hint, true))));
}

function parseCorrectedServing(message: string) {
  const foodTextWithoutLeadIn = stripCorrectionLeadIn(stripConversationalLeadIn(stripEmotionalPreface(message).toLowerCase()));
  const normalized = normalizeQuantityNotation(normalizeLeadingDecimalText(foodTextWithoutLeadIn)).trim();
  const quantityWords = 'a|an|one|two|three|four|five|six|seven|eight|nine|ten';
  const quantityPattern = `a half|half|three quarters?|a quarter(?! pounder)|quarter(?! pounder)|\\d+(?:\\.\\d+)?|\\.\\d+|${quantityWords}`;
  const unitPattern = 'cups?|grams?|g|oz|ounces?|tbsp|tablespoons?|tsp|teaspoons?|slices?|pieces?|servings?|cakes?|eggs?|bottles?|cans?|scoops?|bowls?|bars?|muffins?|burgers?';
  const match = normalized.match(
    new RegExp(`^(?:(?:no|nah|actually|i meant|instead|it was|that was|make that|update that to|change that to|make it|change it to|update it to|lets go back to|let's go back to|go back to|back to|nvm|nevermind|never mind)\\s+)?(?:i\\s+)?(?:(?:only\\s+)?(?:had|ate|drank)\\s+)?(?:about\\s+|around\\s+)?(?:only\\s+)?(${quantityPattern})(?:\\s+whole)?\\s*(?:of\\s+)?(?:a\\s+|an\\s+)?(${unitPattern})?\\b`),
  );

  if (!match) {
    return null;
  }

  const rawQuantity = match[1] ?? '1';
  const unit = normalizeQuantityUnit(match[2]);
  if ((rawQuantity === 'a' || rawQuantity === 'an') && !unit) {
    return null;
  }

  const namedUnit = match[2] && hasStrongFoodSignal(match[2]) ? match[2] : '';
  const targetText = cleanMealMutationFoodText(normalized.slice(match[0].length).trim().replace(/^of\s+/, ''))
    .replace(new RegExp(`(?:^|\\s+)(?:i meant|instead|(?:in )?total|this time|not\\s+(?:${quantityPattern}))$`), '');
  // "half the meal", "half of everything": meal-wide, so it must not land on whichever item was logged last.
  if (/^(?:the\s+)?(?:whole\s+|entire\s+)?(?:meal|plate|order|everything|all of it|thing|lot)\b/.test(targetText)) return null;
  return {
    quantity: parseCount(rawQuantity),
    unit,
    targetText: targetText || namedUnit,
  };
}

function modifierTextForLookup(modifier: string) {
  const normalized = modifier.trim();
  if (/^(?:must include|must not match|expected (?:restaurant|brand|category|item)|serving default|amount):/i.test(normalized)) {
    return null;
  }

  const structured = normalized.match(
    /^(?:remove|add|extra|light|substitute|preparation|portion|size|serving):\s*(.+?)(?::\s*[^:]+)?$/i,
  );
  return structured?.[1]?.trim() || normalized;
}

const UNSTATED_AMOUNT = 'amount: unstated';

/** True when the person named no amount for this food, so its quantity and unit are only a default. */
function amountIsDefault(item: MealAssistantItem) {
  return item.modifiers.includes(UNSTATED_AMOUNT);
}

/** No number, fraction or unit right before the food in what the person wrote. */
function amountUnstatedBefore(text: string, pattern: RegExp) {
  const match = pattern.exec(text);
  if (!match) return false;
  // The words since the previous food ("and", "with", a comma) are this food's amount, if any.
  const before = text.slice(0, match.index).split(/,|\band\b(?! a half)|\bwith\b|\bplus\b/).at(-1) ?? '';
  return !/\d|\b(?:a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half|quarter|dozen|couple|few|some|several|cups?|tbsp|tablespoons?|tsp|teaspoons?|oz|ounces?|grams?|g|lbs?|pounds?|slices?|pieces?|scoops?|bowls?|plates?|glass(?:es)?|cans?|bottles?|handful|small|medium|large|big|little)\b/.test(before);
}

export function buildItemLookupText(item: MealAssistantItem) {
  // A defaulted amount stays out of the lookup, so every source uses its own typical serving.
  const defaulted = amountIsDefault(item);
  const prefix = item.quantity > 0 && !defaulted ? `${item.quantity} ` : '';
  const unit = !defaulted && item.unit?.trim() && !/^counts?$/i.test(item.unit.trim()) ? `${item.unit.trim()} ` : '';
  const normalizedName = normalizeFoodText(item.name);
  const normalizedBrand = normalizeFoodText(item.brand ?? '');
  const brand = item.brand?.trim() && normalizedBrand && !normalizedName.includes(normalizedBrand)
    ? `${item.brand.trim()} `
    : '';
  const identityText = normalizeFoodText(`${brand}${item.name}`);
  const lookupModifiers = item.modifiers
    .map(modifierTextForLookup)
    .filter((modifier): modifier is string => Boolean(modifier))
    .filter((modifier) => {
      const normalizedModifier = normalizeFoodText(modifier);
      return normalizedModifier && !identityText.includes(normalizedModifier);
    });
  const modifiers = lookupModifiers.length ? `${lookupModifiers.join(' ')} ` : '';
  return `${prefix}${unit}${brand}${modifiers}${item.name}`.replace(/\s+/g, ' ').trim();
}

function buildMealTextFromItems(items: ParsedFoodItem[]) {
  return items.map((item) => formatParsedItemLabel(item)).join(', ');
}

function buildHumanFoodNameFromAssistantItem(item: MealAssistantItem) {
  const brand = item.brand?.trim() ? `${item.brand.trim()} ` : '';
  const modifiers = item.modifiers.length ? `${item.modifiers.join(' ')} ` : '';
  return `${brand}${modifiers}${item.name}`
    .replace(/\bundefined\b/gi, '')
    .replace(/\bnull\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasStrongFoodSignal(text: string) {
  return strongFoodSignalRegex.test(normalizeKnownFoodTypos(text.toLowerCase()));
}

const broadReviewableFoodSignalRegex = /\b(?:applebee'?s?|bdubs|buffalo wild wings|ihop|jimmy john'?s?|olive garden|papa john'?s?|qdoba|texas roadhouse|waffle house|wingstop|cheetos?|doritos?|lays|lay s|oreo|oreos|pepsi|coke|sprite|dr\.? ?pepper|root beer|7 ?up|fanta|mountain dew|gatorade|celsius|red bull|monster|nature valley|kind bar|clif|goldfish|ritz|crackers?|berries|asparagus|green beans|corn|beans|burritos?|wraps?|subs?|wings?|nachos|breadsticks?|yogurts?|smoothies?|salads?|breakfast sandwich(?:es)?|bagels?|pancakes?|waffles?|omelettes?|omelets?|hash browns?|breadsticks?|spaghetti|marinara|ranch|dressing|ground beef|turkey|tuna|soups?|bisque|stew|chili|grilled cheese|cream cheese|apple juice|orange juice|hummus)\b/i;

function hasReviewableFoodSignal(text: string) {
  const normalized = normalizeKnownFoodTypos(text.toLowerCase());
  return hasStrongFoodSignal(normalized) || messageHasRestaurantCue(normalized) || broadReviewableFoodSignalRegex.test(normalized);
}

function hasFoodAfterConversationalLeadIn(message: string) {
  const normalized = stripEmotionalPreface(message).toLowerCase();
  const stripped = stripConversationalLeadIn(normalized);
  return stripped !== normalized && hasStrongFoodSignal(stripped);
}

function isNonFoodDialogueMessage(message: string) {
  const normalized = stripEmotionalPreface(message).toLowerCase();
  if (hasFoodAfterConversationalLeadIn(message)) {
    return false;
  }

  if (/\b(?:barely ate|barely eaten|didn'?t eat much|haven'?t eaten much)\b/i.test(normalized)) {
    return true;
  }

  return (
    recommendationRegex.test(normalized) ||
    lighterVersionRegex.test(normalized) ||
    sweetHealthyRegex.test(normalized) ||
    healthyTreatRegex.test(normalized) ||
    followUpMacroRegex.test(normalized) ||
    calorieLeftRegex.test(normalized) ||
    proteinLeftRegex.test(normalized) ||
    onTrackRegex.test(normalized) ||
    comparisonRegex.test(normalized) ||
    weeklySummaryRegex.test(normalized) ||
    snackRoomRegex.test(normalized) ||
    nothingYetRegex.test(normalized) ||
    alreadySentFoodRegex.test(normalized) ||
    confusionComplaintRegex.test(normalized) ||
    negativeFeedbackRegex.test(normalized) ||
    casualRegex.test(normalized) ||
    offTopicRegex.test(normalized) ||
    jokeRequestRegex.test(normalized) ||
    (isQuestionLikeText(normalized) && !hasStrongFoodSignal(normalized))
  );
}

function isFoodReplacementClarification(message: string, state: MealAssistantState) {
  if (!state.currentMealItems.length) {
    return false;
  }

  const normalized = stripEmotionalPreface(message).toLowerCase();
  const hasReplacementCue =
    correctionCueRegex.test(normalized) ||
    /\b(?:meant|actually|instead)\b/i.test(normalized);

  if (!hasReplacementCue || !hasStrongFoodSignal(normalized)) {
    return false;
  }

  const currentText = itemTextForCoverage(state.currentMealItems);
  const relevantTokens = normalizeText(normalized)
    .split(' ')
    .filter((token) => token.length > 2)
    .filter((token) => !['actually', 'meant', 'instead', 'that', 'this', 'pack', 'packet', 'package'].includes(token));

  return relevantTokens.some((token) => !currentText.includes(token));
}

function hasAffirmativeSaveCommand(message: string) {
  const trimmed = message.trim();
  return !/\?$/.test(trimmed) && saveRegex.test(message) && !negatedSaveRegex.test(message) && !saveQuestionRegex.test(trimmed);
}

function isSaveReviewQuestion(message: string) {
  const trimmed = message.trim();
  const normalized = normalizeFoodText(stripEmotionalPreface(message));
  return saveQuestionRegex.test(normalized)
    || (/\?$/.test(trimmed) && saveRegex.test(normalized) && !negatedSaveRegex.test(normalized));
}

function isBareSaveCommand(message: string, hasMealState = false) {
  if (isSaveReviewQuestion(message)) {
    return false;
  }

  const normalized = normalizeFoodText(stripEmotionalPreface(message))
    .replace(/^please\s+/, '')
    .replace(/\s+please$/, '')
    .trim();

  if (hasMealState && /^(?:yes|yep|yeah)$/.test(normalized)) {
    return true;
  }

  if (!hasAffirmativeSaveCommand(normalized)) {
    return false;
  }

  return /^(?:save|log|confirm)(?:\s+(?:it|that|this|meal|entry|this meal|that meal))?$/.test(normalized)
    || /^(?:looks good|done)$/.test(normalized)
    || /^(?:yes|yep|yeah|ok|okay|sure)\s+(?:save|log|confirm)(?:\s+(?:it|that|this|meal|entry|this meal|that meal))?$/.test(normalized);
}

function isRecentSavedMealUndoCommand(message: string) {
  const normalized = normalizeFoodText(stripEmotionalPreface(message));
  return /^(?:delete|remove|discard|undo|clear)\s+(?:that|it|this|last|last meal)(?:\s+(?:nvm|nevermind|never mind))?$/.test(normalized)
    || /^(?:nvm|nevermind|never mind)\s+(?:delete|remove|discard|undo|clear)\s+(?:that|it|this|last|last meal)$/.test(normalized);
}

function isSoftCancelKeepMessage(message: string) {
  return /^(?:nvm|nevermind|never mind|undo(?: that| it)?|go back)[.! ]*$/i.test(message.trim());
}

function extractExplicitFoodLogCommand(message: string) {
  const trimmed = message.trim().replace(/[.?!]+$/g, '');
  const colonMatch = trimmed.match(/^(?:log|add|repeat)\s+(?:this|that|it|meal)?\s*(?:again)?\s*:\s*(.+)$/i);
  const inlineMatch = trimmed.match(/^(?:log|add)\s+(?:this|that|it|meal)?\s*(?:again)?\s+(.+)$/i);
  const foodText = (colonMatch?.[1] ?? inlineMatch?.[1] ?? '').trim();

  if (!foodText || /^(?:it|that|this|meal)$/i.test(foodText)) {
    return null;
  }

  return hasStrongFoodSignal(normalizeFoodText(foodText)) ? foodText : null;
}

function isRecommendationRequestMessage(message: string) {
  const normalized = stripEmotionalPreface(message).toLowerCase();
  // "Dessert" may be part of the menu item's full name.
  if (healthyTreatRegex.test(normalized) && exactMenuPortion(message)) return false;
  return (
    recommendationRegex.test(normalized) ||
    dinnerSuggestionRegex.test(normalized) ||
    snackSuggestionRegex.test(normalized) ||
    lighterVersionRegex.test(normalized) ||
    sweetHealthyRegex.test(normalized) ||
    healthyTreatRegex.test(normalized)
  );
}

function isRecommendationFollowUpMessage(message: string, state: MealAssistantState) {
  const normalized = stripEmotionalPreface(message).toLowerCase().trim();

  if (state.activeTopic !== 'recommendation' && state.previousIntent !== 'recommendation_request') {
    return false;
  }

  if (hasStrongFoodSignal(normalized) || correctionCueRegex.test(normalized) || hasAffirmativeSaveCommand(normalized)) {
    return false;
  }

  return recommendationFollowUpRegex.test(normalized) || /^what about\b/i.test(normalized);
}

function shouldAppendToCurrentMeal(message: string, state: MealAssistantState) {
  if (!state.currentMealItems.length) {
    return false;
  }

  const normalized = stripCorrectionLeadIn(stripEmotionalPreface(message)).toLowerCase().trim()
    .replace(/^(?:(?:please|(?:can|could|would) you)\s+)+/, '');
  const savedMealAppend = state.saved && /^(?:wait|actually|oh|oops|also|and|plus|with|anyway)\b.*\b(?:add|also|with|plus|too|as well)\b/i.test(normalized);
  return (
    savedMealAppend
    ||
    continuationRegex.test(normalized)
    || /^(?:add|include|throw in|put in)\b/i.test(normalized)
    || /\b(?:too|as well)\b/i.test(normalized)
    || /\b(?:another|one more)\b/i.test(normalized)
  );
}

function inferActionFromIntent(intent: MealAssistantModelOutput['intent']): MealAssistantAction {
  switch (intent) {
    case 'new_food_item':
    case 'add_to_current_meal':
    case 'repeat_meal':
    case 'clarification_answer':
      return 'add_food';
    case 'quantity_change':
      return 'update_item_quantity';
    case 'correction':
    case 'edit_command':
      return 'update_item_name';
    case 'remove_item':
    case 'delete_command':
      return 'remove_item';
    case 'recommendation_request':
      return 'recommend_food';
    case 'save_meal':
      return 'save_meal';
    case 'greeting':
    case 'casual_message':
      return 'casual_reply';
    case 'complaint_repair':
      return 'complaint_repair';
    case 'nutrition_question':
    case 'nutrition_guidance':
    case 'macro_question':
    case 'meal_feedback':
    case 'meal_review':
    case 'comparison_question':
    case 'goal_question':
      return 'answer_question';
    default:
      return 'unclear';
  }
}

function buildActiveItemId(item: ParsedFoodItem, index: number) {
  return `${index}:${item.food_name.trim().toLowerCase()}`;
}

function resolveDecisionTargetIndex(decision: MealAssistantModelOutput, state: MealAssistantState, message?: string) {
  if (!state.currentMealItems.length) {
    return -1;
  }

  if (typeof decision.target_item_index === 'number' && state.currentMealItems[decision.target_item_index]) {
    return decision.target_item_index;
  }

  if (decision.target_item_id) {
    const idIndex = state.currentMealItems.findIndex((item, index) => buildActiveItemId(item, index) === decision.target_item_id);
    if (idIndex >= 0) {
      return idIndex;
    }
  }

  if (decision.target_item) {
    const namedIndex = findItemIndex(state.currentMealItems, decision.target_item);
    if (namedIndex >= 0) {
      return namedIndex;
    }
  }

  return message ? findContextualItemIndex(message, state.currentMealItems) : state.currentMealItems.length - 1;
}

function isMutatingOperationAction(action: MealAssistantAction) {
  return action === 'add_food' || action === 'update_item_quantity' || action === 'update_item_name' || action === 'remove_item';
}

function buildItemTargetHints(item: ParsedFoodItem) {
  const hints = new Set<string>();
  const normalizedName = normalizeText(item.food_name);
  const normalizedUnit = normalizeQuantityUnit(item.unit) ?? '';

  normalizedName.split(' ').filter(Boolean).forEach((token) => {
    if (token.length >= 3) {
      hints.add(token);
    }
  });

  if (normalizedUnit) {
    hints.add(normalizedUnit);
    if (!normalizedUnit.endsWith('s')) {
      hints.add(`${normalizedUnit}s`);
    }
  }

  if (/mcdouble|burger/i.test(item.food_name)) {
    hints.add('burger');
    hints.add('burgers');
  }

  if (/fr(?:y|ies)/i.test(item.food_name)) {
    hints.add('fry');
    hints.add('fries');
  }

  // A pasta row is named by its shape too: "2 cups of penne" resizes the logged "Pasta".
  const pastaShapes = ['pasta', 'penne', 'spaghetti', 'macaroni', 'rotini', 'linguine', 'fettuccine', 'ziti', 'rigatoni', 'farfalle', 'noodles'];
  if (pastaShapes.some((shape) => normalizedName.split(' ').includes(shape))) {
    pastaShapes.forEach((shape) => hints.add(shape));
  }

  if (/egg/i.test(item.food_name)) {
    hints.add('egg');
    hints.add('eggs');
  }

  if (/shake|fairlife/i.test(item.food_name)) {
    hints.add('shake');
    hints.add('shakes');
    hints.add('bottle');
    hints.add('bottles');
  }

  if (/cereal|cinnamon toast crunch/i.test(item.food_name)) {
    hints.add('cereal');
    hints.add('bowls');
    hints.add('bowl');
  }

  if (/muffin/i.test(item.food_name)) {
    hints.add('muffin');
    hints.add('muffins');
  }

  if (/potatoes|potato/i.test(item.food_name)) {
    hints.add('potato');
    hints.add('potatoes');
  }

  if (/pizza/i.test(item.food_name)) {
    hints.add('pizza');
    hints.add('slice');
    hints.add('slices');
  }

  if (/guac|guacamole/i.test(item.food_name)) {
    hints.add('guac');
    hints.add('guacamole');
  }

  if (/chipotle|bowl/i.test(item.food_name)) {
    hints.add('chipotle');
    hints.add('bowl');
    hints.add('bowls');
  }

  return [...hints];
}

function findOperationTargetIndexByHint(text: string, items: ParsedFoodItem[]) {
  const normalizedText = normalizeText(text);
  if (!normalizedText) {
    return -1;
  }

  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (!item) {
      continue;
    }

    const normalizedName = normalizeText(item.food_name);
    if (normalizedText.includes(normalizedName)) {
      return index;
    }

    const hints = buildItemTargetHints(item);
    if (hints.some((hint) => normalizedText.includes(hint))) {
      return index;
    }
  }

  return -1;
}

function resolveOperationTargetIndex(operation: NormalizedMealAssistantOperation, items: ParsedFoodItem[], message?: string) {
  if (!items.length) {
    return -1;
  }

  if (typeof operation.target_item_index === 'number' && items[operation.target_item_index]) {
    return operation.target_item_index;
  }

  if (operation.target_item_id) {
    const byId = items.findIndex((item, index) => buildActiveItemId(item, index) === operation.target_item_id);
    if (byId >= 0) {
      return byId;
    }
  }

  if (operation.target_item) {
    const byTarget = findOperationTargetIndexByHint(operation.target_item, items);
    if (byTarget >= 0) {
      return byTarget;
    }
  }

  const firstItemName = operation.items[0] ? buildHumanFoodNameFromAssistantItem(operation.items[0]) : '';
  if (firstItemName) {
    const byItem = findOperationTargetIndexByHint(firstItemName, items);
    if (byItem >= 0) {
      return byItem;
    }
  }

  if (message) {
    const byMessage = findOperationTargetIndexByHint(message, items);
    if (byMessage >= 0) {
      return byMessage;
    }
  }

  return items.length - 1;
}

/** Which row a removal takes out, or -1. Unlike an edit, it never falls back to the last food: that deletes the wrong one. */
function resolveRemovalIndex(operation: NormalizedMealAssistantOperation, items: ParsedFoodItem[], message: string) {
  if (typeof operation.target_item_index === 'number' && items[operation.target_item_index]) return operation.target_item_index;
  if (operation.target_item_id) {
    const byId = items.findIndex((item, index) => buildActiveItemId(item, index) === operation.target_item_id);
    if (byId >= 0) return byId;
  }
  const target = operation.target_item || (operation.items[0] ? buildHumanFoodNameFromAssistantItem(operation.items[0]) : '');
  // The parser's notes on the food ("typical bag") aren't in the row's name, so fall back to the bare name.
  const match = [target, operation.items[0]?.name].map((name) => (name ? matchRow(name, items) : null)).find((found) => found && found.kind !== 'none') ?? null;
  if (match?.kind === 'one') return match.index;
  if (match?.kind === 'many' && new Set(match.indexes.map((index) => items[index]!.food_name)).size === 1) return match.indexes.at(-1)!;
  const pointsAtLast = /^\W*(?:it|that|this|(?:the )?last(?: one| item| food)?)?\W*$/i.test(target) && /\b(?:it|that|this|last)\b/i.test(message);
  return pointsAtLast ? items.length - 1 : -1;
}

function normalizeAssistantOperation(args: {
  operation?: MealAssistantOperation | null;
  decision: MealAssistantModelOutput;
}): NormalizedMealAssistantOperation {
  const { operation, decision } = args;
  const fallbackAction = operation?.action ?? decision.action ?? inferActionFromIntent(decision.intent);
  const baseItems = operation?.items ?? decision.items ?? [];

  return {
    action: fallbackAction,
    target_item: operation?.target_item ?? decision.target_item ?? null,
    target_item_id: operation?.target_item_id ?? decision.target_item_id ?? null,
    target_item_index: operation?.target_item_index ?? decision.target_item_index ?? null,
    items: baseItems,
    should_lookup_nutrition: operation?.should_lookup_nutrition
      ?? (((fallbackAction === 'add_food' || fallbackAction === 'update_item_name') && baseItems.length > 0)),
    should_save_meal: operation?.should_save_meal ?? (fallbackAction === 'save_meal' || decision.should_save_meal),
  };
}

function normalizeDecisionOperations(decision: MealAssistantModelOutput) {
  const rawOperations = decision.operations?.length
    ? decision.operations
    : [null];

  const operations = rawOperations
    .map((operation) => normalizeAssistantOperation({ operation, decision }))
    .filter((operation) => operation.action !== 'unclear' || operation.items.length || operation.should_save_meal);

  return operations;
}

function splitCompoundEditClauses(message: string) {
  const cleaned = stripEmotionalPreface(message)
    .replace(/,/g, ' and ')
    .replace(/\s+\+\s+/g, ' and ')
    .replace(/\s+plus\s+/gi, ' and ')
    .replace(/\s+/g, ' ')
    .trim();

  // "2 cups of penne with 4 oz grilled chicken" restates two foods, each with its own amount.
  return cleaned
    .split(/\s+and\s+/i)
    .flatMap((part) => part.split(/\s+(?:with|w\/|w)\s+(?=(?:\d+(?:\.\d+)?|\.\d+)\s*(?:cups?|oz|ounces?|g|grams?|tbsp|tsp|slices?|pieces?|servings?)\b)/i))
    .map((part) => part.trim())
    .filter(Boolean);
}

function getNormalizedMutationClause(clause: string) {
  return normalizeLeadingDecimalText(
    stripCorrectionLeadIn(stripConversationalLeadIn(stripEmotionalPreface(clause).toLowerCase())),
  ).trim();
}

function extractQuantityTargetText(clause: string) {
  const normalized = getNormalizedMutationClause(clause);
  const match = normalized.match(/^(?:actually\s+)?(?:make|change|update)\s+(?:it|that|this)(?:\s+to)?\s+(?:\d+(?:\.\d+)?|\.\d+|a|an|one|two|three|four|five|six|seven|eight|nine|ten)\s+(.+)$/i);
  return cleanMealMutationFoodText(match?.[1] ?? '');
}

function findNamedServingTargets(text: string, items: ParsedFoodItem[]) {
  const target = learnedFoodMatchKey(text);
  if (!target) return [];
  // Database names lead with the food ("Egg, Whole, Fried"), so the part before the first comma names it too.
  const matches = items
    .map((item, index) => ({ name: learnedFoodMatchKey(item.food_name), head: item.food_name.includes(',') ? learnedFoodMatchKey(item.food_name.split(',')[0]!) : '', index }))
    .filter(({ name, head }) => name === target || name.endsWith(` ${target}`) || (head && (head === target || head.endsWith(` ${target}`))))
    // Only a full name is an exact match: "eggs" over "Egg, Whole, Fried" and "Scrambled eggs" is still two foods.
    .map(({ name, index }) => ({ name, index }));
  const exactMatches = matches.filter(({ name }) => name === target);
  return exactMatches.length ? exactMatches : matches;
}

function unresolvedServingCorrectionReply(message: string, items: ParsedFoodItem[]) {
  for (const clause of splitCompoundEditClauses(message)) {
    const normalized = stripEmotionalPreface(clause).toLowerCase();
    if (!correctionCueRegex.test(normalized) && !quantityOnlyRegex.test(normalized)) continue;
    const targetText = parseCorrectedServing(clause)?.targetText;
    if (!targetText) continue;
    const matches = findNamedServingTargets(targetText, items);
    if (matches.length > 1) {
      const names = matches.map(({ index }) => items[index].food_name);
      return `Tell me which item and amount to change: ${names.join(', ')}.`;
    }
    if (!matches.length) {
      return `I don’t see ${targetText} in this meal. Tell me which item and amount to change.`;
    }
  }
  return null;
}

function parseTargetedQuantityChangeClause(clause: string) {
  const normalized = getNormalizedMutationClause(clause)
    .replace(/^the\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  const quantityPattern = '\\d+(?:\\.\\d+)?|\\.\\d+|a half|half|three quarters?|a quarter(?! pounder)|quarter(?! pounder)|a|an|one|two|three|four|five|six|seven|eight|nine|ten';
  const unitPattern = 'cups?|grams?|g|oz|ounces?|tbsp|tablespoons?|tsp|teaspoons?|slices?|pieces?|servings?|cakes?|eggs?|bottles?|cans?|scoops?|bowls?|bars?|muffins?|burgers?';
  const patterns = [
    new RegExp(`^(?:make|change|update)\\s+(?:the\\s+)?(.+?)\\s+(?:to\\s+)?(${quantityPattern})(?:\\s+whole)?\\s*(?:of\\s+)?(?:a\\s+|an\\s+)?(${unitPattern})?\\b`, 'i'),
    new RegExp(`^(?:the\\s+)?(.+?)\\s+(?:to|was|is)\\s+(${quantityPattern})(?:\\s+whole)?\\s*(?:of\\s+)?(?:a\\s+|an\\s+)?(${unitPattern})?\\b`, 'i'),
  ];

  for (const pattern of patterns) {
    const match = normalized.match(pattern);
    if (!match) {
      continue;
    }

    const targetText = cleanMealMutationFoodText(match[1] ?? '');
    const quantityText = match[2] ?? '';
    const unit = normalizeQuantityUnit(match[3]);
    if (!targetText || /^(?:it|that|this)$/i.test(targetText) || !quantityText) {
      continue;
    }

    return {
      targetText,
      quantity: parseCount(quantityText),
      unit,
    };
  }

  return null;
}

function parseTargetedDoubleClause(clause: string) {
  const normalized = getNormalizedMutationClause(clause)
    .replace(/^the\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  const match =
    normalized.match(/^(?:make|change|update)\s+(?:the\s+)?(.+?)\s+(?:double|twice|2x)$/i)
    ?? normalized.match(/^(?:double)\s+(?:the\s+)?(.+)$/i);

  if (!match) {
    return null;
  }

  const targetText = cleanMealMutationFoodText(match[1] ?? '');
  return targetText && !/^(?:it|that|this)$/i.test(targetText) ? targetText : null;
}

function extractRemoveTargetFromMessage(message: string) {
  const normalized = stripEmotionalPreface(message).toLowerCase();
  const normalizedClause = getNormalizedMutationClause(message);
  const noRemoveMatch = normalized.match(/^no\s+remove\s+(?:the\s+)?(.+)$/i) ?? normalizedClause.match(/^no\s+remove\s+(?:the\s+)?(.+)$/i);
  if (noRemoveMatch) {
    return cleanMealMutationFoodText(noRemoveMatch[1] ?? '');
  }
  if (/\bnot\b/.test(normalizedClause) || /\b(?:go back|back to|lets go|let's go)\b/.test(normalizedClause)) {
    return null;
  }

  const removeMatch = normalized.match(removeRegex) ?? normalizedClause.match(removeRegex);
  const removeTarget = cleanMealMutationFoodText(removeMatch?.[1] ?? removeMatch?.[2] ?? '');

  if (removeTarget && hasStrongFoodSignal(removeTarget)) {
    return removeTarget;
  }

  const noTargetMatch = normalizedClause.match(/^no\s+(.+)$/i);
  const noTarget = cleanMealMutationFoodText(noTargetMatch?.[1] ?? '').replace(/\bguac\b/gi, 'guacamole');
  return noTarget && hasStrongFoodSignal(noTarget) ? noTarget : null;
}

function extractHeuristicMutationOperations(message: string, state: MealAssistantState): NormalizedMealAssistantOperation[] {
  if (!state.currentMealItems.length || state.saved) {
    return [];
  }

  const clauses = splitCompoundEditClauses(message);

  const operations: NormalizedMealAssistantOperation[] = [];

  for (const clause of clauses) {
    const normalizedClause = getNormalizedMutationClause(clause);

    if (hasAffirmativeSaveCommand(normalizedClause)) {
      operations.push({
        action: 'save_meal',
        target_item: null,
        target_item_id: null,
        target_item_index: null,
        items: [],
        should_lookup_nutrition: false,
        should_save_meal: true,
      });
      continue;
    }

    const removeTarget = extractRemoveTargetFromMessage(clause);
    if (removeTarget) {
      operations.push({
        action: 'remove_item',
        target_item: removeTarget,
        target_item_id: null,
        target_item_index: null,
        items: [{ name: removeTarget, brand: null, quantity: 1, unit: null, modifiers: [], action: 'remove' }],
        should_lookup_nutrition: false,
        should_save_meal: false,
      });
      continue;
    }

    const targetedDouble = parseTargetedDoubleClause(clause);
    if (targetedDouble) {
      const targetIndex = findOperationTargetIndexByHint(targetedDouble, state.currentMealItems);
      const targetItem = state.currentMealItems[targetIndex] ?? state.currentMealItems.at(-1) ?? null;
      if (targetItem) {
        if (/\bchicken\b/i.test(targetedDouble) && /chipotle|bowl/i.test(targetItem.food_name)) {
          operations.push({
            action: 'update_item_name',
            target_item: targetItem.food_name,
            target_item_id: buildActiveItemId(targetItem, targetIndex >= 0 ? targetIndex : state.currentMealItems.length - 1),
            target_item_index: targetIndex >= 0 ? targetIndex : state.currentMealItems.length - 1,
            items: [{ name: targetItem.food_name, brand: 'Chipotle', quantity: targetItem.quantity, unit: targetItem.unit ?? null, modifiers: ['double chicken'], action: 'replace' }],
            should_lookup_nutrition: false,
            should_save_meal: false,
          });
          continue;
        }

        operations.push({
          action: 'update_item_quantity',
          target_item: targetItem.food_name,
          target_item_id: buildActiveItemId(targetItem, targetIndex >= 0 ? targetIndex : state.currentMealItems.length - 1),
          target_item_index: targetIndex >= 0 ? targetIndex : state.currentMealItems.length - 1,
          items: [{
            name: targetItem.food_name,
            brand: null,
            quantity: targetItem.quantity * 2,
            unit: targetItem.unit ?? null,
            modifiers: [],
            action: 'update',
          }],
          should_lookup_nutrition: false,
          should_save_meal: false,
        });
        continue;
      }
    }

    const addFoodText = extractAddCommandFoodText(clause);
    if (addFoodText) {
      operations.push({
        action: 'add_food',
        target_item: null,
        target_item_id: null,
        target_item_index: null,
        items: [{ name: addFoodText, brand: null, quantity: 1, unit: null, modifiers: [], action: 'add' }],
        should_lookup_nutrition: true,
        should_save_meal: false,
      });
      continue;
    }

    const targetedQuantityChange = parseTargetedQuantityChangeClause(clause);
    if (targetedQuantityChange) {
      const targetIndex = findOperationTargetIndexByHint(targetedQuantityChange.targetText, state.currentMealItems);
      const targetItem = state.currentMealItems[targetIndex] ?? state.currentMealItems.at(-1) ?? null;
      if (targetItem) {
        operations.push({
          action: 'update_item_quantity',
          target_item: targetItem.food_name,
          target_item_id: buildActiveItemId(targetItem, targetIndex >= 0 ? targetIndex : state.currentMealItems.length - 1),
          target_item_index: targetIndex >= 0 ? targetIndex : state.currentMealItems.length - 1,
          items: [{
            name: targetItem.food_name,
            brand: null,
            quantity: targetedQuantityChange.quantity,
            unit: targetedQuantityChange.unit ?? targetItem.unit ?? null,
            modifiers: [],
            action: 'update',
          }],
          should_lookup_nutrition: false,
          should_save_meal: false,
        });
        continue;
      }
    }

    const correctedServing = parseCorrectedServing(clause);
    if (correctedServing) {
      const targetHint = extractQuantityTargetText(clause);
      const namedTargets = findNamedServingTargets(correctedServing.targetText, state.currentMealItems);
      const namedTargetIndex = namedTargets.length === 1 ? namedTargets[0].index : -1;
      const namedFood = cleanMealMutationFoodText(correctedServing.targetText ?? '');
      const hintedIndex = !targetHint && namedTargetIndex < 0 && namedFood ? findOperationTargetIndexByHint(namedFood, state.currentMealItems) : -1;
      // A food the person named that matches no logged item is not a reason to resize the last one.
      if (!targetHint && namedTargetIndex < 0 && hintedIndex < 0 && namedFood && state.currentMealItems.length > 1 && /[a-z]{3,}/i.test(namedFood)) continue;
      const targetIndex = targetHint
        ? findOperationTargetIndexByHint(targetHint, state.currentMealItems)
        : namedTargetIndex >= 0 ? namedTargetIndex : hintedIndex >= 0 ? hintedIndex : state.currentMealItems.length - 1;
      const targetItem = state.currentMealItems[targetIndex] ?? state.currentMealItems.at(-1) ?? null;
      if (targetItem) {
        operations.push({
          action: 'update_item_quantity',
          target_item: targetItem.food_name,
          target_item_id: buildActiveItemId(targetItem, targetIndex >= 0 ? targetIndex : state.currentMealItems.length - 1),
          target_item_index: targetIndex >= 0 ? targetIndex : state.currentMealItems.length - 1,
          items: [{
            name: targetItem.food_name,
            brand: null,
            quantity: correctedServing.quantity,
            unit: correctedServing.unit ?? targetItem.unit ?? null,
            modifiers: [],
            action: 'update',
          }],
          should_lookup_nutrition: false,
          should_save_meal: false,
        });
        continue;
      }
    }

    if (/\b(?:make|change|update)\s+(?:the\s+)?chicken\s+(?:double|extra)\b/.test(normalizedClause) && state.currentMealItems.some((item) => /chipotle|bowl/i.test(item.food_name))) {
      const targetIndex = state.currentMealItems.findIndex((item) => /chipotle|bowl/i.test(item.food_name));
      const targetItem = state.currentMealItems[targetIndex] ?? state.currentMealItems.at(-1) ?? null;
      if (targetItem) {
        operations.push({
          action: 'update_item_name',
          target_item: targetItem.food_name,
          target_item_id: buildActiveItemId(targetItem, targetIndex >= 0 ? targetIndex : state.currentMealItems.length - 1),
          target_item_index: targetIndex >= 0 ? targetIndex : state.currentMealItems.length - 1,
          items: [{ name: targetItem.food_name, brand: 'Chipotle', quantity: targetItem.quantity, unit: targetItem.unit ?? null, modifiers: ['double chicken'], action: 'replace' }],
          should_lookup_nutrition: false,
          should_save_meal: false,
        });
        continue;
      }
    }

    if (/\b(?:regular chicken|chicken regular)\b/.test(normalizedClause) && state.currentMealItems.some((item) => /chipotle|bowl/i.test(item.food_name))) {
      const targetIndex = state.currentMealItems.findIndex((item) => /chipotle|bowl/i.test(item.food_name));
      const targetItem = state.currentMealItems[targetIndex] ?? state.currentMealItems.at(-1) ?? null;
      if (targetItem) {
        const replacementName = targetItem.food_name.replace(/\bdouble chicken\b/gi, 'chicken').replace(/\bextra chicken\b/gi, 'chicken');
        operations.push({
          action: 'update_item_name',
          target_item: targetItem.food_name,
          target_item_id: buildActiveItemId(targetItem, targetIndex >= 0 ? targetIndex : state.currentMealItems.length - 1),
          target_item_index: targetIndex >= 0 ? targetIndex : state.currentMealItems.length - 1,
          items: [{ name: replacementName, brand: 'Chipotle', quantity: targetItem.quantity, unit: targetItem.unit ?? null, modifiers: [], action: 'replace' }],
          should_lookup_nutrition: false,
          should_save_meal: false,
        });
        continue;
      }
    }

    const addMatch = normalizedClause.match(/^(?:add|also add)\s+(.+)$/i);
    if (addMatch) {
      const addText = cleanMealMutationFoodText(addMatch[1] ?? '');
      if (addText) {
        operations.push({
          action: 'add_food',
          target_item: null,
          target_item_id: null,
          target_item_index: null,
          items: [{ name: addText, brand: null, quantity: 1, unit: null, modifiers: [], action: 'add' }],
          should_lookup_nutrition: true,
          should_save_meal: false,
        });
        continue;
      }
    }
  }

  if (operations.length && hasAffirmativeSaveCommand(message) && !operations.some((operation) => operation.action === 'save_meal' || operation.should_save_meal)) {
    operations.push({
      action: 'save_meal',
      target_item: null,
      target_item_id: null,
      target_item_index: null,
      items: [],
      should_lookup_nutrition: false,
      should_save_meal: true,
    });
  }

  return operations.length ? operations : [];
}

function joinSummaryParts(parts: string[]) {
  if (!parts.length) {
    return '';
  }

  if (parts.length === 1) {
    return parts[0] ?? '';
  }

  if (parts.length === 2) {
    return `${parts[0]} and ${parts[1]}`;
  }

  return `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1)}`;
}

function buildOperationLookupMessage(operation: NormalizedMealAssistantOperation, fallbackMessage: string) {
  const itemText = operation.items
    .map((item) => buildItemLookupText(item))
    .filter(Boolean)
    .join(', ')
    .trim();

  if (itemText) {
    return itemText;
  }

  return operation.target_item?.trim() || fallbackMessage;
}

function buildCompoundOperationReply(args: {
  summaryParts: string[];
  nextItems: ParsedFoodItem[];
  saved: boolean;
  repairTone?: boolean;
  previousReply?: string | null;
}) {
  // "changed 2 cups Pasta" and "changed 4 oz Chicken" read as one change: "2 cups Pasta and 4 oz Chicken".
  const summary = joinSummaryParts(args.summaryParts.map((part, index) => (
    index > 0 && part.startsWith('changed ') && args.summaryParts[index - 1]?.startsWith('changed ') ? part.slice('changed '.length) : part
  )));
  const calories = Math.round(sumTotals(args.nextItems).calories);
  const previousStartedUpdated = /^updated that\b/i.test(args.previousReply ?? '');
  const base = summary
    ? summary.startsWith('changed ')
      ? args.repairTone
        ? `${summary.replace(/^changed /, 'No worries, fixed that - updated that to ')}.`
        : previousStartedUpdated
          ? `${summary.replace(/^changed (.+)$/, '$1 is set now')}.`
          : `${summary.replace(/^changed /, 'Updated that to ')}.`
      : summary.startsWith('removed ')
        ? `${summary.replace(/^removed /, 'Removed ')}.`
        : summary.startsWith('added ')
          ? `${summary.replace(/^added /, 'Added ')}.`
          : `Updated - ${summary}.`
    : 'Updated.';
  const caloriesText = args.nextItems.length ? ` About ${calories} calories total.` : '';
  const savedText = args.saved ? ' Saved it too.' : '';
  return `${base}${caloriesText}${savedText}`.trim();
}

function isUntargetedWholeMealReplacement(message: string, operation: NormalizedMealAssistantOperation) {
  if (operation.target_item || operation.target_item_id || operation.target_item_index !== null) {
    return false;
  }

  const normalized = normalizeFoodText(stripEmotionalPreface(message));
  return /^(?:replace(?:\s+(?:it|that|this|meal|entry))?\s+(?:with|to)|change(?:\s+(?:it|that|this|meal|entry))?\s+to|switch(?:\s+(?:it|that|this|meal|entry))?\s+to)\b/.test(normalized);
}

const weightUnitGrams: Record<string, number> = { g: 1, gram: 1, grams: 1, kg: 1000, oz: 28.35, ounce: 28.35, ounces: 28.35, lb: 453.6, lbs: 453.6, pound: 453.6, pounds: 453.6 };

/** Grams per unit when an edit moves an item to a different weight unit ("1 cup" -> "200 g"). */
function changedWeightUnit(current: string | null | undefined, next: string | null | undefined) {
  const to = weightUnitGrams[(next ?? '').trim().toLowerCase()];
  const from = weightUnitGrams[(current ?? '').trim().toLowerCase()];
  if (!to || (from && from === to)) return null;
  return to;
}

const volumeMl: Record<string, number> = { ml: 1, tsp: 4.93, tbsp: 14.79, 'fl oz': 29.57, cup: 236.6, cups: 236.6 };

/** How many old units one new unit is, 'other' when only a lookup can tell, or null when the measure didn't change. */
function changedMeasure(current: string | null | undefined, next: string | null | undefined): number | 'other' | null {
  const from = normalizeQuantityUnit(current) ?? '';
  const to = normalizeQuantityUnit(next) ?? '';
  if (!from || !to || from === to) return null;
  if (volumeMl[from] && volumeMl[to]) return volumeMl[to]! / volumeMl[from]!;
  if (volumeMl[to] && /^(?:servings?|portions?|orders?)$/.test(from)) return 'other';
  return (volumeMl[to] && weightUnitGrams[from]) || (volumeMl[from] && weightUnitGrams[to]) ? 'other' : null;
}

/** Rescales an item to a stated weight from its source basis or its known weight. Null when the weight is unknown. */
function rescaleItemToGrams(item: ParsedFoodItem, grams: number): ParsedFoodItem | null {
  if (!(grams > 0)) return null;
  const fromBasis = rescaleToEstimatedWeight(item, grams);
  if (fromBasis) return fromBasis;
  const currentGrams = itemGrams(item) ?? inferNormalizedGrams(item);
  if (!currentGrams || currentGrams <= 0) return null;
  const factor = grams / currentGrams;
  return {
    ...item,
    quantity: Math.round(grams),
    unit: 'g',
    calories: roundNutrition(item.calories * factor),
    protein: roundNutrition(item.protein * factor),
    carbs: roundNutrition(item.carbs * factor),
    fat: roundNutrition(item.fat * factor),
    fiber: roundNutrition((item.fiber ?? 0) * factor),
    sugar: roundNutrition((item.sugar ?? 0) * factor),
    sodium: roundNutrition((item.sodium ?? 0) * factor),
    normalizedGrams: Math.round(grams),
    is_trusted: false,
    confidence_label: item.confidence_label === 'Verified' || item.confidence_label === 'Matched' ? 'Estimated' : item.confidence_label,
    notes: [item.notes, `Rescaled from about ${Math.round(currentGrams)} g to ${Math.round(grams)} g. Check the weight before saving.`].filter(Boolean).join(' '),
  };
}

const flavorWords = new Set(['breakfast', 'protein', 'vanilla', 'chocolate', 'caramel', 'cinnamon', 'cream', 'garlic', 'basil', 'lemon', 'lime', 'honey', 'teriyaki', 'barbecue', 'ranch', 'buffalo']);

/** The kind-of-food words in a name ("Chicken, Breast, Roasted" -> chicken), for spotting a restated row. */
function foodNounsInName(name: string) {
  return new Set(normalizeText(name).split(' ').filter((word) => word.length >= 3 && isCommonFoodWord(word) && !flavorWords.has(word))
    .map((word) => word.replace(/(?:es|s)$/, '')));
}

/**
 * "about 2 cups of penne with 4 oz grilled chicken" after "pasta with chicken" restates both foods. When a
 * revision brings a food that is already logged as another row (same kind of food, row not changed in this
 * turn) and the person didn't say "add", "another" or "more", that row is the one being restated, so it
 * is replaced instead of counted twice. Returns that row's index, or -1.
 */
function restatedRowIndex(added: ParsedFoodItem, items: ParsedFoodItem[], untouched: Set<ParsedFoodItem>, message: string) {
  if (/\b(?:add|also|another|more|extra|second|plus|too|as well)\b/i.test(message)) return -1;
  const nouns = foodNounsInName(added.food_name);
  if (!nouns.size) return -1;
  const matches = items.flatMap((item, index) => untouched.has(item) && [...foodNounsInName(item.food_name)].some((noun) => nouns.has(noun)) ? [index] : []);
  return matches.length === 1 ? matches[0]! : -1;
}

/**
 * "Chicken nuggets" then "10 piece from mcdonalds" says more about the same nuggets, it isn't a second order.
 * So does "large fries" after "big mac and fries". Only when they gave no amount for that food before.
 * Returns the row it's about, or -1.
 */
function rowWithNewDetail(added: ParsedFoodItem[], items: ParsedFoodItem[], state: MealAssistantState, message: string) {
  const text = stripCorrectionLeadIn(message.trim());
  if (added.length !== 1 || /^(?:i\s+)?(?:had|ate|got|and|with|then|plus|w\/)\b/i.test(text)) return -1;
  const sameName = items.length === 1 && normalizeText(items[0]!.food_name) === normalizeText(added[0]!.food_name);
  if (sameName && amountOnly(text)) return 0;
  const size = /^(?:a\s+|the\s+)?(?:small|medium|large|xl|extra large)\b/i;
  if (!statesAmount(text) && !size.test(text)) return -1;
  const row = sameName ? 0 : restatedRowIndex(added[0]!, items, new Set(items), message);
  if (row < 0 || (items.length > 1 && !size.test(text))) return -1;
  const typed = state.previousUserMessage ?? '';
  const before = items.length === 1 ? (splitFoods(typed, pairJoiner).length > 1 ? '' : typed)
    : splitFoods(typed, pairJoiner).find((part) => [...foodNounsInName(items[row]!.food_name)].some((noun) => normalizeText(part).includes(noun))) ?? '';
  return before && !statesAmount(before) && !size.test(before.trim()) ? row : -1;
}

const dishWords = /\b(?:bowl|burrito|salad|wrap|smoothie|shake|plate|platter|poke|stir[- ]?fry|sandwich|sub|quesadilla)\b/i;

/** The one logged dish this message lists the parts of ("with rice, beans and chicken"), or -1. */
function dishWhosePartsAreListed(added: ParsedFoodItem[], items: ParsedFoodItem[], untouched: Set<ParsedFoodItem>, message: string) {
  if (added.length < 2 || items.length !== 1 || !untouched.has(items[0]!)) return -1;
  if (!/^\s*(?:with|w\/|it had|it came with|had|made with|inside was|in it was)\b/i.test(message)) return -1;
  if (/\b(?:add|also|another|extra|plus|side|on the side|too|as well)\b/i.test(message)) return -1;
  const dish = items[0]!;
  if (!dishWords.test(dish.food_name)) return -1;
  // A part shares a food word with the dish ("chicken" in "chicken burrito bowl"); a side does not.
  const dishNouns = foodNounsInName(dish.food_name);
  return added.some((item) => [...foodNounsInName(item.food_name)].some((noun) => dishNouns.has(noun))) ? 0 : -1;
}

/**
 * "Change the rice to quinoa" can come back as the whole new meal, quinoa and beans. The foods that are already
 * logged stay as they are, and the one new food takes the place of the one row it doesn't mention.
 */
function onlyTheSwappedFood(operation: NormalizedMealAssistantOperation, rows: ParsedFoodItem[]): NormalizedMealAssistantOperation {
  if (operation.items.length < 2 || rows.length !== operation.items.length) return operation;
  const left = new Set(rows.map((_, index) => index));
  const fresh = operation.items.filter((item) => {
    const match = matchRow(item.name, rows);
    if (match.kind !== 'one' || !left.has(match.index)) return true;
    left.delete(match.index);
    return false;
  });
  const [index] = left;
  if (fresh.length !== 1 || left.size !== 1 || index === undefined) return operation;
  return { ...operation, items: fresh, target_item: rows[index]!.food_name, target_item_id: null, target_item_index: index };
}

async function applyDecisionOperations(args: {
  operations: NormalizedMealAssistantOperation[];
  state: MealAssistantState;
  message: string;
  resolveItemNutrition: NutritionResolver;
}): Promise<OperationApplicationResult> {
  const nextItems = cloneParsedItems(args.state.currentMealItems);
  // Rows nothing in this turn has changed yet (a restated food may replace one of them).
  const untouched = new Set(nextItems);
  const removedTargets: string[] = [];
  const summaryParts: string[] = [];
  let resolvedItems: ParsedFoodItem[] = [];
  let shouldSaveMeal = false;
  let mutated = false;

  for (let operation of args.operations) {
    if (operation.action === 'save_meal' || operation.should_save_meal) {
      shouldSaveMeal = true;
      continue;
    }

    if (operation.action === 'remove_item') {
      const targetText = [
        operation.target_item,
        buildHumanFoodNameFromAssistantItem(operation.items[0] ?? { name: '', brand: null, quantity: 1, unit: null, modifiers: [], action: 'remove' }),
      ].filter(Boolean).join(' ');
      const chipotleCheeseIndex = /\bcheese\b/i.test(targetText)
        ? nextItems.findIndex((item) => /chipotle|bowl/i.test(item.food_name) && /\bcheese\b/i.test(item.food_name))
        : -1;
      if (chipotleCheeseIndex >= 0) {
        nextItems[chipotleCheeseIndex] = removeChipotleCheese(nextItems[chipotleCheeseIndex]);
        summaryParts.push('removed cheese');
        mutated = true;
        continue;
      }

      const targetIndex = resolveRemovalIndex(operation, nextItems, args.message);

      if (targetIndex >= 0) {
        const targetItem = nextItems[targetIndex];
        if (targetItem && /\bcheese\b/i.test(targetText) && /chipotle|bowl/i.test(targetItem.food_name)) {
          nextItems[targetIndex] = removeChipotleCheese(targetItem);
          summaryParts.push('removed cheese');
          mutated = true;
          continue;
        }

        if (targetItem) {
          removedTargets.push(targetItem.food_name);
          summaryParts.push(`removed ${targetItem.food_name}`);
          nextItems.splice(targetIndex, 1);
          mutated = true;
        }
      }
      continue;
    }

    if (operation.action === 'update_item_quantity') {
      const targetIndex = resolveOperationTargetIndex(operation, nextItems, args.message);
      const targetItem = targetIndex >= 0 ? nextItems[targetIndex] : null;
      if (targetItem) untouched.delete(targetItem);
      const nextQuantity = operation.items[0]?.quantity ?? targetItem?.quantity ?? null;

      if (targetItem && nextQuantity && nextQuantity > 0) {
        // "200 grams" on 1 cup of rice is a new weight, not 200 cups. Rescale by weight, or skip when the weight is unknown.
        const nextUnit = operation.items[0]?.unit ?? null;
        // A new measured amount on a row with no known weight ("4 oz" on "1 serving" of chicken, "2 cups" on
        // "1 serving" of pasta) is looked up again at that amount instead of being skipped or misread.
        const lookUpAtAmount = async () => {
          const looked = await resolveAssistantItems(
            [{ name: targetItem.food_name, brand: targetItem.brand ?? null, quantity: nextQuantity, unit: nextUnit, modifiers: [], action: 'replace' }],
            args.state.mealType,
            args.resolveItemNutrition,
            `${formatDisplayQuantity(nextQuantity)} ${nextUnit ?? ''} ${targetItem.food_name}`.replace(/\s+/g, ' ').trim(),
          );
          const replacement = looked.length === 1 ? looked[0]! : null;
          // Only the same food at the new amount: an uncertain match or a brand they never named ("chips" ->
          // a SunChips flavor) is worse than the row they already have.
          if (!replacement || replacement.confidence_label === 'Needs Review' || replacement.review_status === 'required') return false;
          if (replacement.brand && !targetItem.brand) return false;
          nextItems[targetIndex] = replacement;
          summaryParts.push(`changed ${formatParsedItemLabel(replacement)}`);
          resolvedItems = [replacement];
          mutated = true;
          return true;
        };
        const weightUnit = changedWeightUnit(targetItem.unit, nextUnit);
        if (weightUnit) {
          const rescaled = rescaleItemToGrams(targetItem, nextQuantity * weightUnit);
          if (rescaled) {
            nextItems[targetIndex] = rescaled;
            summaryParts.push(`changed ${formatParsedItemLabel(rescaled)}`);
            resolvedItems = [rescaled];
            mutated = true;
          } else {
            await lookUpAtAmount();
          }
          continue;
        }
        // "1/4 cup" after 1 oz of almonds is a different measure. A quarter of the ounce is not a quarter cup,
        // and 3 tbsp after 1 serving is not 3 servings.
        const measures = changedMeasure(targetItem.unit, nextUnit);
        if (measures === 'other' && await lookUpAtAmount()) continue;
        const inOldUnit = typeof measures === 'number' ? nextQuantity * measures : nextQuantity;
        const updatedItem = scaleParsedItems([targetItem], inOldUnit)[0] ?? targetItem;
        nextItems[targetIndex] = {
          ...updatedItem,
          quantity: nextQuantity,
          unit: operation.items[0]?.unit ?? updatedItem.unit,
          ...(measures === 'other' ? {
            is_trusted: false,
            confidence_label: 'Needs Review' as const,
            review_status: 'required' as const,
            notes: `${targetItem.notes ?? ''} The amount changed from ${targetItem.unit} to ${nextUnit}, and the weight of the new amount isn't known. Check the calories.`.trim(),
          } : {}),
        };
        summaryParts.push(`changed ${formatParsedItemLabel(nextItems[targetIndex])}`);
        resolvedItems = [nextItems[targetIndex]];
        mutated = true;
      }
      continue;
    }

    if (operation.action === 'update_item_name') {
      // "actually it was brown rice" names brown rice: the correction words are never part of the food.
      operation = { ...operation, items: operation.items.map((item) => ({ ...item, name: stripCorrectionCue(item.name) || item.name })) };
      operation = onlyTheSwappedFood(operation, nextItems);
      const targetIndex = resolveOperationTargetIndex(operation, nextItems, args.message);
      const targetItem = targetIndex >= 0 ? nextItems[targetIndex] : null;
      if (!targetItem) {
        continue;
      }

      let replacementItems: ParsedFoodItem[] = [];
      const replacementText = buildHumanFoodNameFromAssistantItem(operation.items[0] ?? { name: '', brand: null, quantity: 1, unit: null, modifiers: [], action: 'replace' });
      const operationLookupMessage = buildOperationLookupMessage(operation, args.message);
      const operationText = `${replacementText} ${operationLookupMessage} ${operation.items.flatMap((item) => item.modifiers).join(' ')} ${args.message}`;

      if (/chipotle|bowl/i.test(targetItem.food_name) && /\b(?:regular chicken|chicken regular)\b/i.test(operationText)) {
        replacementItems = [regularizeChipotleChicken(targetItem)];
      } else if (/chipotle|bowl/i.test(targetItem.food_name) && /\b(?:double|extra)\s+chicken\b|\bchicken\s+(?:double|extra)\b/i.test(operationText)) {
        replacementItems = [doubleChipotleChicken(targetItem)];
      } else if (operation.should_lookup_nutrition && operation.items.length) {
        replacementItems = await resolveAssistantItems(operation.items, args.state.mealType, args.resolveItemNutrition, operationLookupMessage);
      }

      if (replacementItems.length) {
        // A swap that states no amount keeps the amount already logged, and must be the food named.
        const statedAmount = statesAmount(args.message);
        const amountKept = isUntargetedWholeMealReplacement(args.message, operation) && nextItems.length > 1
          ? replacementItems
          : matchSwapAmount(replacementItems, targetItem, replacementText || operationLookupMessage, statedAmount);
        const displayReplacementItems = preserveFrySizeCorrectionLabel(amountKept, args.message, targetItem);
        if (isUntargetedWholeMealReplacement(args.message, operation)) {
          nextItems.splice(0, nextItems.length, ...displayReplacementItems);
        } else {
          untouched.delete(targetItem);
          // A second food in the replacement that restates another logged row replaces that row.
          const restated = displayReplacementItems.length > 1
            ? displayReplacementItems.slice(1).map((item) => nextItems[restatedRowIndex(item, nextItems, untouched, args.message)]).filter((item): item is ParsedFoodItem => Boolean(item))
            : [];
          nextItems.splice(targetIndex, 1, ...displayReplacementItems);
          for (const stale of restated) {
            const staleIndex = nextItems.indexOf(stale);
            if (staleIndex >= 0) nextItems.splice(staleIndex, 1);
            untouched.delete(stale);
          }
        }
        resolvedItems = displayReplacementItems;
        summaryParts.push(`switched ${targetItem.food_name} to ${displayReplacementItems.map((item) => formatParsedItemLabel(item)).join(' and ')}`);
        mutated = true;
      }
      continue;
    }

    if (operation.action === 'add_food' && operation.items.length) {
      const operationLookupMessage = buildOperationLookupMessage(operation, args.message);
      const addedItems = operation.should_lookup_nutrition
        ? await resolveAssistantItems(operation.items, args.state.mealType, args.resolveItemNutrition, operationLookupMessage)
        : [];

      if (addedItems.length) {
        // Only beside a change to another row: a plain "add" turn keeps every row.
        const revising = args.operations.some((other) => other.action === 'update_item_name' || other.action === 'update_item_quantity');
        // "a chicken burrito bowl" then "with brown rice, black beans, chicken and guac": the parts of the
        // logged dish, not more food beside it. Log the parts in its place instead of counting it twice.
        const dishIndex = dishWhosePartsAreListed(addedItems, nextItems, untouched, args.message);
        if (dishIndex >= 0) {
          untouched.delete(nextItems[dishIndex]!);
          summaryParts.push(`split ${nextItems[dishIndex]!.food_name} into ${addedItems.map((item) => item.food_name).join(', ')}`);
          nextItems.splice(dishIndex, 1, ...addedItems);
          resolvedItems = addedItems;
          mutated = true;
          continue;
        }
        for (const added of addedItems) {
          const restated = revising ? restatedRowIndex(added, nextItems, untouched, args.message) : -1;
          if (restated >= 0) {
            untouched.delete(nextItems[restated]!);
            nextItems.splice(restated, 1, added);
          } else {
            nextItems.push(added);
          }
        }
        resolvedItems = addedItems;
        summaryParts.push(`added ${addedItems.map((item) => item.food_name).join(' and ')}`);
        mutated = true;
      }
    }
  }

  return {
    nextItems,
    removedTargets,
    summaryParts,
    resolvedItems,
    shouldSaveMeal,
    mutated,
  };
}

/** Foods the parser added that are not the item whose amount the message sets, when the message names more than an amount. */
function newFoodsBesideAmount(decision: MealAssistantModelOutput, target: ParsedFoodItem, current: ParsedFoodItem[], message: string): MealAssistantItem[] {
  if (!/\b(?:with|and|plus|also)\b|[,+&]/i.test(message)) return [];
  const foodWords = (text: string) => normalizeText(text).split(' ').filter((word) => word.length >= 3).map((word) => word.replace(/(?:es|s)$/, ''));
  const known = new Set(current.flatMap((item) => foodWords(`${item.food_name} ${item.userTextSpan ?? ''}`)));
  const said = new Set(foodWords(message));
  return decision.items.filter((item) => item.action !== 'remove' && item.action !== 'update'
    && normalizeText(item.name) !== normalizeText(target.food_name)
    && foodWords(item.name).some((word) => !known.has(word) && said.has(word)));
}

function normalizeAssistantDecision(decision: MealAssistantModelOutput, input: MealAssistantRunInput): MealAssistantModelOutput {
  const state = input.state;
  const hasActiveMeal = state.currentMealItems.length > 0 && !state.saved;
  const rawNormalizedMessage = stripEmotionalPreface(input.message).toLowerCase();
  const normalizedMessage = stripCorrectionLeadIn(stripEmotionalPreface(input.message)).toLowerCase();
  const correctedServing = parseCorrectedServing(input.message);
  const fallbackAction = inferActionFromIntent(decision.intent);
  let nextDecision: MealAssistantModelOutput = {
    ...decision,
    action: decision.action ?? fallbackAction,
    target_item: decision.target_item ?? null,
    target_item_id: decision.target_item_id ?? null,
    target_item_index: decision.target_item_index ?? null,
  };

  const normalizedOperations = normalizeDecisionOperations(nextDecision);
  if ((decision.operations?.length ?? 0) > 0 || normalizedOperations.length > 1) {
    nextDecision.operations = normalizedOperations;
    if (normalizedOperations.length > 1 && normalizedOperations.some((operation) => isMutatingOperationAction(operation.action) || operation.should_save_meal)) {
      nextDecision.intent = 'correction';
      nextDecision.action = normalizedOperations[0]?.action ?? nextDecision.action;
      nextDecision.should_save_meal = normalizedOperations.some((operation) => operation.should_save_meal);
      nextDecision.should_lookup_nutrition = normalizedOperations.some((operation) => operation.should_lookup_nutrition);
      nextDecision.should_mutate_pending_meal = normalizedOperations.some((operation) => isMutatingOperationAction(operation.action));
    }
  }

  if (nextDecision.action === 'unclear') {
    nextDecision.action = fallbackAction;
  }

  // "Premier protein" after "protein shake" names the product. It isn't a new amount of the old one.
  const namesProduct = decision.intent === 'correction' && decision.items.length === 1 && Boolean(decision.items[0]!.brand)
    && !/\d/.test(input.message) && detectBrands(input.message).length > 0
    && !state.currentMealItems.some((item) => detectBrands(item.food_name).some((brand) => detectBrands(input.message).some((said) => said.canonical === brand.canonical)));
  if (hasActiveMeal && correctedServing && !namesProduct && !namesFoodNotInMeal(correctedServing.targetText, state.currentMealItems) && (correctionCueRegex.test(rawNormalizedMessage) || correctionCueRegex.test(normalizedMessage) || quantityOnlyRegex.test(normalizedMessage) || directQuantityRegex.test(normalizedMessage))) {
    const targetIndex = resolveDecisionTargetIndex(nextDecision, state, input.message);
    const targetItem = targetIndex >= 0 ? state.currentMealItems[targetIndex] : state.currentMealItems.at(-1) ?? null;

    // "1 cup cooked, with a sliced banana": the amount answers the last food, and the rest of the
    // message adds a new one. Keep the parser's new foods next to the amount change instead of dropping them.
    const addedFoods = targetItem ? newFoodsBesideAmount(decision, targetItem, state.currentMealItems, input.message) : [];
    if (targetItem && addedFoods.length) {
      const index = targetIndex >= 0 ? targetIndex : state.currentMealItems.length - 1;
      const update = {
        action: 'update_item_quantity' as const,
        target_item: targetItem.food_name,
        target_item_id: buildActiveItemId(targetItem, index),
        target_item_index: index,
        items: [{ name: targetItem.food_name, brand: null, quantity: correctedServing.quantity, unit: correctedServing.unit ?? targetItem.unit ?? null, modifiers: [], action: 'update' as const }],
        should_lookup_nutrition: false,
      };
      return {
        ...nextDecision,
        intent: 'correction',
        action: 'update_item_quantity',
        contains_food_to_log: true,
        contains_quantity_update: true,
        should_mutate_pending_meal: true,
        should_lookup_nutrition: true,
        should_ask_clarification: false,
        clarification_question: null,
        target_item: targetItem.food_name,
        target_item_index: index,
        items: [...update.items, ...addedFoods],
        operations: [update, { action: 'add_food', target_item: null, items: addedFoods, should_lookup_nutrition: true }],
      };
    }
    if (targetItem) {
      nextDecision = {
        ...nextDecision,
        action: 'update_item_quantity',
        intent: 'quantity_change',
        target_item: targetItem.food_name,
        target_item_id: buildActiveItemId(targetItem, targetIndex >= 0 ? targetIndex : state.currentMealItems.length - 1),
        target_item_index: targetIndex >= 0 ? targetIndex : state.currentMealItems.length - 1,
        contains_food_to_log: false,
        contains_quantity_update: true,
        should_mutate_pending_meal: true,
        should_lookup_nutrition: false,
        should_ask_clarification: false,
        clarification_question: null,
        items: [
          {
            name: targetItem.food_name,
            brand: null,
            quantity: correctedServing.quantity,
            unit: correctedServing.unit ?? targetItem.unit ?? null,
            modifiers: [],
            action: 'update',
          },
        ],
        corrections: [{ target: targetItem.food_name, change: input.message }],
      };
    }
  }

  if (nextDecision.action === 'update_item_quantity') {
    return {
      ...nextDecision,
      intent: 'quantity_change',
      action: 'update_item_quantity',
      contains_food_to_log: false,
      contains_quantity_update: true,
      should_mutate_pending_meal: true,
      should_lookup_nutrition: false,
      should_ask_clarification: false,
      clarification_question: null,
    };
  }

  if (nextDecision.action === 'remove_item' && hasActiveMeal) {
    return {
      ...nextDecision,
      intent: 'correction',
      action: 'remove_item',
      contains_food_to_log: false,
      should_mutate_pending_meal: true,
      should_lookup_nutrition: false,
      should_ask_clarification: false,
      clarification_question: null,
    };
  }

  if (nextDecision.action === 'recommend_food') {
    return {
      ...nextDecision,
      intent: 'recommendation_request',
      items: [],
      contains_food_to_log: false,
      contains_quantity_update: false,
      should_mutate_pending_meal: false,
      should_lookup_nutrition: false,
      should_ask_clarification: false,
      clarification_question: null,
    };
  }

  if (nextDecision.action === 'answer_question') {
    return {
      ...nextDecision,
      items: [],
      contains_food_to_log: false,
      contains_quantity_update: false,
      should_mutate_pending_meal: false,
      should_lookup_nutrition: false,
      should_ask_clarification: false,
      clarification_question: null,
    };
  }

  if (nextDecision.action === 'complaint_repair') {
    return {
      ...nextDecision,
      intent: 'complaint_repair',
      items: [],
      operations: [],
      contains_food_to_log: false,
      contains_quantity_update: false,
      should_mutate_pending_meal: false,
      should_lookup_nutrition: false,
      should_ask_clarification: false,
      clarification_question: null,
    };
  }

  if (nextDecision.action === 'casual_reply') {
    return {
      ...nextDecision,
      intent: nextDecision.intent === 'greeting' ? 'greeting' : 'casual_message',
      items: [],
      contains_food_to_log: false,
      contains_quantity_update: false,
      should_mutate_pending_meal: false,
      should_lookup_nutrition: false,
      should_ask_clarification: false,
      clarification_question: null,
    };
  }

  if (nextDecision.action === 'save_meal' && isSaveReviewQuestion(input.message)) {
    return {
      ...nextDecision,
      intent: 'meal_review',
      action: 'answer_question',
      items: [],
      contains_food_to_log: false,
      contains_quantity_update: false,
      should_mutate_pending_meal: false,
      should_lookup_nutrition: false,
      should_save_meal: false,
      should_ask_clarification: false,
      clarification_question: null,
    };
  }

  if (nextDecision.action === 'save_meal') {
    return {
      ...nextDecision,
      intent: 'save_meal',
      items: [],
      contains_food_to_log: false,
      contains_quantity_update: false,
      should_mutate_pending_meal: false,
      should_lookup_nutrition: false,
      should_save_meal: true,
      should_ask_clarification: false,
      clarification_question: null,
    };
  }

  if (nextDecision.action === 'add_food') {
    // The model said this goes with the meal on the card ("cooked in 1 tbsp butter"), so the card stays.
    const addsToCard = hasActiveMeal && decision.intent === 'add_to_current_meal' && parserFoundFood(decision.items) && !/^\s*(?:sorry|oops|actually)\b/i.test(input.message) && !/^\s*(?:replace|change|switch|swap)\b/i.test(input.message);
    const nextIntent = addsToCard || shouldAppendToCurrentMeal(input.message, state) ? 'add_to_current_meal' : nextDecision.intent === 'repeat_meal' ? 'repeat_meal' : 'new_food_item';
    return {
      ...nextDecision,
      intent: nextIntent,
      contains_food_to_log: nextDecision.items.length > 0,
      contains_quantity_update: false,
      should_mutate_pending_meal: nextDecision.items.length > 0,
      should_lookup_nutrition: nextDecision.items.length > 0,
    };
  }

  return nextDecision;
}
function isNonMutatingIntent(intent: MealAssistantModelOutput['intent']) {
  return (
    intent === 'recommendation_request' ||
    intent === 'nutrition_guidance' ||
    intent === 'nutrition_question' ||
    intent === 'macro_question' ||
    intent === 'goal_question' ||
    intent === 'comparison_question' ||
    intent === 'meal_feedback' ||
    intent === 'complaint_repair' ||
    intent === 'meal_review' ||
    intent === 'casual_message' ||
    intent === 'greeting' ||
    intent === 'unknown'
  );
}

// The AI parser read the message as food and sized every item. Regex dialogue detectors misfire on
// plain food phrases ("can of tuna in water" reads as "can I..."), so they must not override it.
function parserFoundFood(items: MealAssistantItem[]) {
  return items.length > 0 && items.every((item) => Boolean(item.estimate));
}

function shouldLookupNutritionForDecision(decision: MealAssistantModelOutput, message: string) {
  if (!decision.should_lookup_nutrition) {
    return false;
  }

  if (decision.contains_food_to_log === false || decision.should_mutate_pending_meal === false) {
    return false;
  }

  if (isNonMutatingIntent(decision.intent) || (isNonFoodDialogueMessage(message) && !parserFoundFood(decision.items))) {
    return false;
  }

  return decision.items.length > 0;
}

function looksLikeRawConversationalFoodText(foodText: string, message: string) {
  const normalizedFood = normalizeFoodText(foodText);
  const normalizedMessage = normalizeFoodText(message);

  if (!normalizedFood) {
    return true;
  }

  if (isNonFoodDialogueMessage(message)) {
    return true;
  }

  if (normalizedFood === normalizedMessage && discourseFoodBlockerRegex.test(message)) {
    return true;
  }

  if (correctionCueRegex.test(normalizedFood) || /^(?:what|how|why|when|where|who|should|would|can|do|did)\b/.test(normalizedFood)) {
    return true;
  }

  const tokenCount = normalizedFood.split(/\s+/).filter(Boolean).length;
  return tokenCount > 8 && discourseFoodBlockerRegex.test(normalizedFood);
}

function isUnsafeLookupItem(item: MealAssistantItem, message: string) {
  const foodText = buildHumanFoodNameFromAssistantItem(item);
  return looksLikeRawConversationalFoodText(foodText, message);
}
function buildPizzaSliceEstimate(item: MealAssistantItem): ParsedFoodItem {
  const quantity = Number.isFinite(item.quantity) && item.quantity > 0 ? item.quantity : 1;
  const perSlice = {
    calories: 285,
    protein: 12,
    carbs: 36,
    fat: 10,
    fiber: 2,
    sugar: 3,
    sodium: 640,
  };

  return {
    food_name: 'slices of pizza',
    quantity,
    unit: quantity === 1 ? 'slice' : 'slices',
    calories: Math.round(perSlice.calories * quantity),
    protein: Math.round(perSlice.protein * quantity),
    carbs: Math.round(perSlice.carbs * quantity),
    fat: Math.round(perSlice.fat * quantity),
    fiber: Math.round(perSlice.fiber * quantity),
    sugar: Math.round(perSlice.sugar * quantity),
    sodium: Math.round(perSlice.sodium * quantity),
    notes: 'Generic pizza estimate based on standard cheese/pepperoni-style slices; exact calories can vary by size, crust, and toppings.',
    is_trusted: false,
    source_type: 'AI_ESTIMATE',
    source_name: 'MacroMesh generic pizza estimate',
    confidence_label: 'Estimated',
    matched_query: buildItemLookupText(item),
    original_user_text: buildItemLookupText(item),
    provider_used: null,
    used_ai_fallback: true,
    catalog_food_id: null,
  };
}

function buildCottageCheeseServingEstimate(item: MealAssistantItem, lookupText: string): ParsedFoodItem {
  const unit = normalizeQuantityUnit(item.unit) ?? 'cup';
  const quantity = item.quantity > 0 ? item.quantity : unit === 'g' ? 113 : 0.5;
  const multiplier = unit === 'g' ? quantity / 113 : unit === 'cup' ? quantity / 0.5 : quantity;

  return makeGenericEstimate(
    {
      key: 'cottage cheese',
      label: 'Cottage cheese',
      quantity,
      unit,
      calories: 90 * multiplier,
      protein: 13 * multiplier,
      carbs: 4 * multiplier,
      fat: 5 * multiplier,
      sugar: 3 * multiplier,
      sodium: 350 * multiplier,
      sourceName: 'Cottage cheese common serving estimate',
      sourceType: 'GENERIC_REFERENCE',
      notes: 'Kept the cottage cheese identity instead of accepting an unrelated provider match.',
    },
    lookupText,
  );
}


function buildCandyServingEstimate(item: MealAssistantItem, lookupText: string): ParsedFoodItem | null {
  const normalized = normalizeFoodText(lookupText);
  const quantity = item.quantity > 0 ? item.quantity : 1;

  if (/\bsnickers\b/.test(normalized) && !/\b(?:protein|fun size|king size|mini|almond|ice cream)\b/.test(normalized)) {
    return makeGenericEstimate(
      {
        key: 'snickers bar',
        label: 'Snickers Bar',
        quantity,
        unit: quantity === 1 ? 'bar' : 'bars',
        calories: 250 * quantity,
        protein: 4 * quantity,
        carbs: 33 * quantity,
        fat: 12 * quantity,
        fiber: 1 * quantity,
        sugar: 28 * quantity,
        sodium: 120 * quantity,
        sourceName: 'Snickers standard bar nutrition reference',
        sourceType: 'GENERIC_REFERENCE',
        matchType: 'exact_branded',
        notes: 'Kept the natural bar serving instead of a gram-based provider serving.',
      },
      lookupText,
    );
  }

  if (/\bskittles\b/.test(normalized)) {
    return makeGenericEstimate(
      {
        key: 'skittles pack',
        label: 'Skittles Pack',
        quantity,
        unit: quantity === 1 ? 'pack' : 'packs',
        calories: 251 * quantity,
        protein: 0 * quantity,
        carbs: 56 * quantity,
        fat: 2.5 * quantity,
        fiber: 0 * quantity,
        sugar: 47 * quantity,
        sodium: 15 * quantity,
        sourceName: 'Skittles single-pack nutrition reference',
        sourceType: 'GENERIC_REFERENCE',
        matchType: 'exact_branded',
        notes: 'Used a natural single-pack serving for the candy pack.',
      },
      lookupText,
    );
  }

  return null;
}

// A model may reorder a name ("Blueberries, Raw") and miss the provider.
// Keep the exact original food and weight as evidence, never the model's
// guessed grams or a neighboring item's amount.
function statedWeightReference(message: string, item: MealAssistantItem) {
  const lookup = removeInternalGuardrailModifiers(item);
  if (item.brand || lookup.modifiers.some(value => !/^(fresh|raw)$/i.test(value))) return null;
  const requested = readWeight(item.quantity + ' ' + item.unit);
  if (!requested) return null;
  const key = (s: string) => s.toLowerCase().trim().replace(/,?\s+(fresh|raw)$/, '').replace(/^(fresh|raw) /, '');
  const parts = message.split(/\s+(?:plus|alongside|and|with)\s+|[+;\n]/i);
  const matches = parts.filter(span => {
    const part = weighedFood(span);
    return part && key(part.name) === key(item.name) && Math.abs(part.grams - requested.grams) < 0.01;
  });
  if (matches.length !== 1) return null;
  const rows = weighedFoods(matches[0]);
  const row = rows?.length === 1 ? rows[0] : null;
  return row?.source_type === 'GENERIC_REFERENCE' && row.source_name?.startsWith('USDA FoodData Central SR Legacy ')
    && row.confidence_label === 'Estimated' && !resolvedItemsViolateGuardrails(item, [row]) ? row : null;
}

function repairResolvedNutritionItem(item: MealAssistantItem, resolvedItem: ParsedFoodItem): ParsedFoodItem {
  const lookupText = buildItemLookupText(item);
  const lookupNormalized = normalizeFoodText(lookupText);
  const isPizzaSlices = pizzaNameRegex.test(lookupText) && (pizzaSliceUnitRegex.test(lookupText) || item.quantity >= 2);

  if (isPizzaSlices) {
    const resolvedCalories = Number(resolvedItem.calories || 0);
    const caloriesLookTooLow = item.quantity >= 2 && resolvedCalories < item.quantity * 180;
    const genericName = genericResolvedFoodRegex.test(resolvedItem.food_name.trim());

    if (genericName || caloriesLookTooLow) {
      return buildPizzaSliceEstimate(item);
    }
  }

  const candyEstimate = buildCandyServingEstimate(item, lookupText);
  if (candyEstimate && (/\b(?:snickers|skittles)\b/.test(lookupNormalized) || /\b(?:100\s*g|gram|grams)\b/i.test(`${resolvedItem.quantity} ${resolvedItem.unit}`))) {
    return candyEstimate;
  }

  if (/\bcottage cheese\b/.test(lookupNormalized) && !/\bcottage cheese\b/i.test(resolvedItem.food_name.trim())) {
    return buildCottageCheeseServingEstimate(item, lookupText);
  }

  if (
    /\beggs?\b/.test(lookupNormalized)
    && !/\begg whites?\b/.test(lookupNormalized)
    && /\beggs?\b/i.test(resolvedItem.food_name.trim())
    && !/\bwhite\b/i.test(resolvedItem.food_name.trim())
  ) {
    const quantity = item.quantity || resolvedItem.quantity;
    const scaledItem = quantity !== resolvedItem.quantity && normalizeQuantityUnit(item.unit) === normalizeQuantityUnit(resolvedItem.unit)
      ? (scaleParsedItems([resolvedItem], quantity)[0] ?? resolvedItem)
      : resolvedItem;
    return {
      ...scaledItem,
      food_name: /\bscrambled\b/.test(lookupNormalized)
        ? 'Scrambled eggs'
        : /\bboiled eggs?\b/.test(lookupNormalized)
          ? 'Boiled eggs'
          : quantity > 1 ? scaledItem.food_name.replace(/\begg\b/i, 'eggs') : scaledItem.food_name,
      quantity,
      unit: /^counts?$/i.test(item.unit?.trim() ?? '')
        ? scaledItem.unit
        : item.unit?.trim() || scaledItem.unit || (item.quantity === 1 ? 'egg' : 'eggs'),
      matched_query: scaledItem.matched_query ?? lookupText,
      original_user_text: scaledItem.original_user_text ?? lookupText,
    };
  }

  if (/\btoast\b/.test(lookupNormalized) && /\bbread\b/i.test(resolvedItem.food_name.trim())) {
    return {
      ...resolvedItem,
      food_name: /\btoast\b/i.test(item.name) ? titleCaseFoodLabel(item.name) : 'Toast',
      quantity: item.quantity || resolvedItem.quantity,
      unit: item.unit?.trim() || (item.quantity === 1 ? 'slice' : 'slices'),
      matched_query: resolvedItem.matched_query ?? lookupText,
      original_user_text: resolvedItem.original_user_text ?? lookupText,
      source_type: resolvedItem.source_type === 'OFFICIAL_RESTAURANT' ? 'AI_ESTIMATE' : resolvedItem.source_type,
      source_name: resolvedItem.source_name ?? 'Toast common serving estimate',
      confidence_label: resolvedItem.confidence_label ?? 'Estimated',
      is_trusted: resolvedItem.source_type === 'OFFICIAL_RESTAURANT' ? false : resolvedItem.is_trusted,
      used_ai_fallback: resolvedItem.source_type === 'OFFICIAL_RESTAURANT' ? true : resolvedItem.used_ai_fallback,
    };
  }

  if (genericResolvedFoodRegex.test(resolvedItem.food_name.trim())) {
    const humanName = buildHumanFoodNameFromAssistantItem(item);
    if (humanName) {
      return {
        ...resolvedItem,
        food_name: humanName,
        quantity: item.quantity || resolvedItem.quantity,
        unit: item.unit?.trim() || resolvedItem.unit,
        matched_query: resolvedItem.matched_query ?? lookupText,
        original_user_text: resolvedItem.original_user_text ?? lookupText,
      };
    }
  }

  if (item.quantity > 1 && /^rice cake$/i.test(resolvedItem.food_name.trim())) {
    return {
      ...resolvedItem,
      food_name: 'rice cakes',
      quantity: item.quantity || resolvedItem.quantity,
      unit: item.unit?.trim() || resolvedItem.unit,
      matched_query: resolvedItem.matched_query ?? lookupText,
      original_user_text: resolvedItem.original_user_text ?? lookupText,
    };
  }

  const userFacingUnit = normalizeQuantityUnit(item.unit);
  const resolvedUnit = normalizeQuantityUnit(resolvedItem.unit);
  const hasUserFacingServing = item.quantity > 0 && Boolean(userFacingUnit);

  // The model may call two burgers "2 items". Preserve a matching count
  // already scaled by the official catalog. Never infer a pack or weight.
  if (/^items?$/.test(userFacingUnit ?? '') && item.quantity > 0 && resolvedItem.quantity === item.quantity
      && resolvedItem.source_type === 'OFFICIAL_RESTAURANT' && resolvedItem.catalog_food_id
      && isCountableServingUnit(resolvedUnit) && !item.modifiers?.length) {
    const row = findCatalogFoodById(resolvedItem.catalog_food_id);
    if (row?.active && row.servingQuantity === 1 && row.canonicalName === resolvedItem.food_name
        && normalizeQuantityUnit(row.servingUnit) === resolvedUnit
        && Math.abs(row.calories * item.quantity - resolvedItem.calories) < 0.01) return resolvedItem;
  }

  if (hasUserFacingServing && (resolvedItem.quantity !== item.quantity || resolvedUnit !== userFacingUnit)) {
    const shouldUseGrilledChickenName = /\bgrilled chicken\b/.test(lookupNormalized) && /\bchicken breast\b/i.test(resolvedItem.food_name.trim());
    const displayUnit = userFacingUnit ?? resolvedItem.unit;
    const providerAlreadyScaled = resolvedItem.quantity === item.quantity
      && resolvedUnit === userFacingUnit;
    const providerBasis = resolvedItem.nutrition_basis;
    const baseItem = providerBasis
      ? {
          ...resolvedItem,
          quantity: providerBasis.provider_quantity,
          unit: providerBasis.provider_unit,
          ...providerBasis.base_nutrition,
        }
      : resolvedItem;
    const quantityScaledItem = providerAlreadyScaled
      ? resolvedItem
      : scaleNutritionItemOnce(baseItem, {
          requestedQuantity: item.quantity,
          requestedUnit: userFacingUnit,
          providerServingQuantity: providerBasis?.provider_quantity ?? resolvedItem.quantity,
          providerServingUnit: providerBasis?.provider_unit ?? resolvedItem.unit,
          providerServingWeightGrams: providerBasis?.provider_weight_grams ?? resolvedItem.normalizedGrams,
        });

    // "1 medium" banana is the one banana USDA counted.
    if (!quantityScaledItem && resolvedItem.quantity === item.quantity && /^(?:medium|regular|whole|each|items?|pieces?)$/i.test(userFacingUnit ?? '')
        && resolvedItem.providerCandidateId?.startsWith('usda:') && /\bUSDA portion: 1 (?!slice|piece|cup|tbsp|tablespoon|teaspoon|oz|ounce|fl)/.test(resolvedItem.notes ?? '')) {
      return { ...resolvedItem, matched_query: resolvedItem.matched_query ?? lookupText, original_user_text: resolvedItem.original_user_text ?? lookupText };
    }

    // A defaulted amount is not the person's, so the source's own serving stands.
    if (!quantityScaledItem && amountIsDefault(item)) {
      return { ...resolvedItem, matched_query: resolvedItem.matched_query ?? lookupText, original_user_text: resolvedItem.original_user_text ?? lookupText };
    }
    if (!quantityScaledItem) {
      return {
        ...resolvedItem,
        is_trusted: false,
        confidence_label: 'Needs Review',
        review_status: 'required',
        matched_query: resolvedItem.matched_query ?? lookupText,
        original_user_text: resolvedItem.original_user_text ?? lookupText,
        notes: [
          resolvedItem.notes,
          `The requested ${formatDisplayQuantity(item.quantity)} ${formatUnitForQuantity(displayUnit, item.quantity)} could not be converted safely from the provider serving (${formatDisplayQuantity(resolvedItem.quantity)} ${formatUnitForQuantity(resolvedItem.unit, resolvedItem.quantity)}).`,
        ].filter(Boolean).join(' '),
      };
    }

    return repairSuspiciousExplicitGramItem(lookupText, {
      ...quantityScaledItem,
      food_name: shouldUseGrilledChickenName ? 'Grilled chicken breast' : quantityScaledItem.food_name,
      quantity: item.quantity,
      unit: displayUnit,
      matched_query: quantityScaledItem.matched_query ?? lookupText,
      original_user_text: quantityScaledItem.original_user_text ?? lookupText,
      notes: [
        quantityScaledItem.notes,
        `Serving display kept as ${formatDisplayQuantity(item.quantity)} ${formatUnitForQuantity(displayUnit, item.quantity)} from the user message.`,
      ].filter(Boolean).join(' '),
    });
  }

  return repairSuspiciousExplicitGramItem(lookupText, resolvedItem);
}

function scaleNumberSafely(value: number | null | undefined, divisor: number, precision = 1) {
  const numeric = Number(value || 0);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return 0;
  }

  const factor = 10 ** precision;
  return Math.round((numeric / divisor) * factor) / factor;
}

function repairSuspiciousExplicitGramItem(message: string, item: ParsedFoodItem): ParsedFoodItem {
  const gramMatch = normalizeFoodText(message).match(/\b(\d+(?:\.\d+)?)\s*(?:g|gram|grams)\b/);
  const gramQuantity = gramMatch ? Number(gramMatch[1]) : normalizeQuantityUnit(item.unit) === 'g' ? Number(item.quantity || 0) : 0;
  if (!Number.isFinite(gramQuantity) || gramQuantity < 20 || normalizeQuantityUnit(item.unit) !== 'g') {
    return item;
  }

  const calories = Number(item.calories || 0);
  // Nothing edible tops about 9 kcal per gram, so only more than that means the grams were multiplied twice.
  // A big total alone is not a sign: "1 kg of butter" really is about 7,200 kcal, and used to be cut to 7.
  const caloriesAreImplausiblyScaled = calories > gramQuantity * 15;
  if (!caloriesAreImplausiblyScaled) {
    return item;
  }

  const divisor = Math.max(1, gramQuantity);
  return {
    ...item,
    calories: Math.round(calories / divisor),
    protein: scaleNumberSafely(item.protein, divisor),
    carbs: scaleNumberSafely(item.carbs, divisor),
    fat: scaleNumberSafely(item.fat, divisor),
    fiber: scaleNumberSafely(item.fiber, divisor),
    sugar: scaleNumberSafely(item.sugar, divisor),
    sodium: Math.round(Number(item.sodium || 0) / divisor),
    is_trusted: false,
    confidence_label: item.confidence_label === 'Verified' ? 'Needs Review' : item.confidence_label ?? 'Needs Review',
    source_type: item.source_type === 'OFFICIAL_RESTAURANT' ? 'AI_ESTIMATE' : item.source_type,
    used_ai_fallback: item.used_ai_fallback || item.source_type === 'AI_ESTIMATE',
    notes: [
      item.notes,
      'Corrected suspicious gram-serving scaling; review the serving before saving.',
    ].filter(Boolean).join(' '),
  };
}

function formatDisplayQuantity(quantity: number) {
  if (Number.isInteger(quantity)) {
    return quantity.toString();
  }

  return Number(quantity.toFixed(2)).toString();
}

function formatUnitForQuantity(unit: string, quantity: number) {
  const normalized = unit.trim().toLowerCase();
  if (!normalized) {
    return '';
  }

  if (normalized === 'g' || normalized === 'gram' || normalized === 'grams') {
    return 'g';
  }

  if (normalized === 'slice' || normalized === 'slices') {
    return quantity === 1 ? 'slice' : 'slices';
  }

  if (normalized === 'piece' || normalized === 'pieces') {
    return quantity === 1 ? 'piece' : 'pieces';
  }

  if (/[^s]s$/.test(normalized) && quantity === 1) {
    return normalized.slice(0, -1);
  }

  if (/(?:ss|ch|sh|x)$/.test(normalized) && quantity !== 1) {
    return `${normalized}es`;
  }

  if (!normalized.endsWith('s') && quantity !== 1 && !/^(?:(?:fl )?oz|tbsp|tsp|ml|l|kg|lb)$/.test(normalized)) {
    return `${normalized}s`;
  }

  return normalized;
}

function formatParsedItemLabel(item: ParsedFoodItem) {
  const quantity = formatDisplayQuantity(item.quantity);
  const unit = item.unit?.trim() ?? '';
  const normalizedUnit = formatUnitForQuantity(unit, item.quantity);
  const normalizedFoodName = normalizeText(item.food_name);

  if (!normalizedUnit || ['serving', 'servings', 'meal', 'meals', 'count', 'counts'].includes(normalizedUnit)) {
    return `${quantity} ${item.food_name}`;
  }

  if (normalizedUnit === 'g') {
    return `${quantity}g ${item.food_name}`;
  }

  if (normalizedFoodName.includes(normalizeText(normalizedUnit)) || normalizedFoodName.includes(normalizeText(unit))) {
    return `${quantity} ${nameForAmount(item.food_name, item.quantity, unit)}`;
  }

  if (['slice', 'slices', 'piece', 'pieces'].includes(normalizedUnit)) {
    return `${quantity} ${normalizedUnit} of ${item.food_name}`;
  }

  return `${quantity} ${normalizedUnit} ${item.food_name}`;
}

function estimateGramsPerUnit(item: ParsedFoodItem, normalizedUnit: string | null) {
  const name = normalizeText(item.food_name);

  if (!normalizedUnit) {
    return null;
  }

  if (normalizedUnit === 'g') {
    return 1;
  }

  if (normalizedUnit === 'oz') {
    return 28.3495;
  }

  if (normalizedUnit === 'tbsp') {
    if (/\bpeanut butter\b/.test(name) || /\bnut butter\b/.test(name)) {
      return 16;
    }

    if (/\bbutter\b/.test(name) || /\boil\b/.test(name)) {
      return 14;
    }

    return 15;
  }

  if (normalizedUnit === 'tsp') {
    return 5;
  }

  if (normalizedUnit === 'cup') {
    if (/\bchicken\b/.test(name)) {
      return 140;
    }

    if (/\bcottage cheese\b/.test(name)) {
      return 226;
    }

    if (/\b(?:rice|beans)\b/.test(name)) {
      return 160;
    }

    if (/\b(?:oatmeal|greek yogurt|yogurt)\b/.test(name)) {
      return 240;
    }

    if (/\bblueberr/.test(name)) {
      return 148;
    }

    return 240;
  }

  if (normalizedUnit === 'egg') {
    return 50;
  }

  if (normalizedUnit === 'slice') {
    if (/\b(?:toast|bread)\b/.test(name)) {
      return 28;
    }

    if (/\bpizza\b/.test(name)) {
      return 107;
    }
  }

  if (normalizedUnit === 'cake' && /\brice cake/.test(name)) {
    return 9;
  }

  if (normalizedUnit === 'can') {
    return 260;
  }

  if (normalizedUnit === 'bottle') {
    return 414;
  }

  return null;
}

function inferNormalizedGrams(item: ParsedFoodItem) {
  // A USDA household portion carries the food's density. A generic cup is not its weight.
  if (item.source_type === 'GENERIC_REFERENCE' && item.sourceId && item.normalizedGrams && item.normalizedGrams > 0
      && item.source_name?.startsWith('USDA FoodData Central')
      && (item.userQuantity == null || item.userQuantity === item.quantity)) return item.normalizedGrams;
  const normalizedUnit = normalizeQuantityUnit(item.unit);
  // SR menu records carry a product-specific weight per piece. A generic
  // slice estimate would contradict the nutrition calculated from that record.
  if (item.source_type === 'GENERIC_REFERENCE' && item.source_name?.startsWith('USDA FoodData Central SR Legacy ')
      && /^(slice|piece|bottle|can)$/.test(normalizedUnit ?? '') && item.normalizedGrams && item.normalizedGrams > 0) {
    return item.normalizedGrams;
  }
  // A label states what its own can or bar weighs; the general guess below can't know.
  const label = item.catalog_food_id ? findCatalogFoodById(item.catalog_food_id) : null;
  if (label && 'servingGrams' in label && label.servingGrams && item.unit === label.servingUnit) {
    return Number((item.quantity * label.servingGrams / label.servingQuantity).toFixed(1));
  }
  const gramsPerUnit = estimateGramsPerUnit(item, normalizedUnit);

  if (gramsPerUnit !== null) {
    return Number((item.quantity * gramsPerUnit).toFixed(1));
  }

  if (typeof item.normalizedGrams === 'number' && item.normalizedGrams > 0) {
    return Number(item.normalizedGrams.toFixed(1));
  }

  if (typeof item.normalizedOunces === 'number' && item.normalizedOunces > 0) {
    return Number((item.normalizedOunces * 28.3495).toFixed(1));
  }

  return null;
}

function inferSourceId(item: ParsedFoodItem) {
  return item.sourceId
    ?? item.catalog_food_id
    ?? item.provider_used
    ?? item.source_name
    ?? item.matched_query
    ?? null;
}

function inferItemConfidence(item: ParsedFoodItem) {
  if (typeof item.confidence === 'number' && item.confidence >= 0 && item.confidence <= 1) {
    return item.confidence;
  }

  if (item.source_type === 'OFFICIAL_RESTAURANT') {
    return 0.97;
  }

  if (item.source_type === 'GENERIC_REFERENCE' || item.is_trusted) {
    return 0.9;
  }

  if (item.source_type === 'AI_ESTIMATE' || item.used_ai_fallback) {
    return 0.72;
  }

  return 0.82;
}

function buildUserTextSpan(item: ParsedFoodItem) {
  const normalizedUnit = normalizeQuantityUnit(item.unit) ?? item.unit;
  const unitLabel = normalizedUnit ? formatUnitForQuantity(normalizedUnit, item.quantity) : item.unit;

  return [formatDisplayQuantity(item.quantity), unitLabel, item.food_name].filter(Boolean).join(' ');
}

function inferNaturalServingUnit(item: ParsedFoodItem) {
  const identityText = normalizeFoodText([
    item.food_name,
    item.matched_query,
    item.original_user_text,
  ].filter(Boolean).join(' '));

  if (/\bfootlong\b/.test(identityText)) return 'footlong';
  if (/\b(?:6\s*inch|six\s*inch)\b/.test(identityText)) return '6-inch sub';
  if (/\b(?:burger|cheeseburger|baconator|mcdouble|big mac|whopper)\b/.test(identityText)) return 'burger';
  if (/\b(?:mcgriddle|mcchicken|sandwich|sub)\b/.test(identityText)) return 'sandwich';
  if (/\b(?:bowl|salad)\b/.test(identityText)) return 'bowl';
  if (/\b(?:tacos?|crunchwrap)\b/.test(identityText)) return 'taco';
  if (/\b(?:burrito|wrap)\b/.test(identityText)) return 'burrito';
  if (/\b(?:diet coke|coke zero|soda|drink|beverage)\b/.test(identityText)) return 'can';

  return null;
}

function withServingMetadata(item: ParsedFoodItem): ParsedFoodItem {
  const normalizedUnit = normalizeQuantityUnit(item.unit) ?? item.unit ?? inferNaturalServingUnit(item);
  const userUnit = normalizedUnit || item.unit?.trim();
  const normalizedGrams = inferNormalizedGrams(item);
  const normalizedOunces = normalizedGrams !== null
    ? Number((normalizedGrams / 28.3495).toFixed(2))
    : typeof item.normalizedOunces === 'number'
      ? Number(item.normalizedOunces.toFixed(2))
      : null;

  return {
    ...item,
    unit: normalizedUnit,
    userQuantity: item.quantity,
    userUnit,
    userTextSpan: buildUserTextSpan(item),
    normalizedGrams,
    normalizedOunces,
    sourceId: inferSourceId(item),
    confidence: inferItemConfidence(item),
  };
}

function withServingMetadataForItems(items: ParsedFoodItem[]) {
  return items.map((item) => withServingMetadata(item));
}

function resolvePizzaClarificationEstimate(message: string, state: MealAssistantState): ParsedFoodItem[] {
  const pendingQuestion = `${state.pendingClarification ?? ''} ${state.lastAssistantQuestion ?? ''}`;
  const normalizedPendingQuestion = normalizeFoodText(pendingQuestion);
  if (!/\bpizza\b/.test(normalizedPendingQuestion)) {
    return [];
  }

  const normalized = normalizeFoodText(message);
  const isLittleCaesars = /\blittle caesars?\b/.test(normalizedPendingQuestion);

  if (
    /^(?:a |the )?(?:whole|entire) (?:little caesars |cheese |pepperoni )?(?:pizza|pie)$/.test(normalized) ||
    /\b(?:whole|entire) (?:little caesars |cheese |pepperoni )?(?:pizza|pie)\b/.test(normalized)
  ) {
    return [
      makeGenericEstimate(
        {
          key: 'whole pizza',
          label: isLittleCaesars ? 'Little Caesars pizza' : 'Pizza',
          quantity: 1,
          unit: 'pizza',
          ...recipeEstimate('whole pizza', 1),
          sourceName: isLittleCaesars ? 'Little Caesars-style fallback estimate' : 'Generic whole pizza fallback estimate',
        },
        `${isLittleCaesars ? 'whole Little Caesars pizza' : 'whole pizza'}`,
      ),
    ];
  }

  const countMatch = normalized.match(/^(?:about |around )?(\d+(?:\.\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten)(?: slices?| pieces?)?$/);
  if (!countMatch) {
    return [];
  }

  const quantity = parseCount(countMatch[1] ?? '1');

  return [
    makeGenericEstimate(
      {
        key: 'pizza',
        label: isLittleCaesars ? 'Little Caesars pizza' : 'Pizza',
        quantity,
        unit: quantity === 1 ? 'slice' : 'slices',
        ...recipeEstimate('pizza', quantity),
        sourceName: isLittleCaesars ? 'Little Caesars-style fallback estimate' : 'Generic pizza slice fallback estimate',
      },
      `${quantity} ${quantity === 1 ? 'slice' : 'slices'} of ${isLittleCaesars ? 'Little Caesars ' : ''}pizza`,
    ),
  ];
}

function itemTextForCoverage(items: ParsedFoodItem[]) {
  return normalizeText(items.map((item) => [item.food_name, item.matched_query, item.notes].filter(Boolean).join(' ')).join(' '));
}

function coverageTokenAppears(haystack: string, token: string) {
  if (haystack.includes(token)) {
    return true;
  }

  const singularCandidates = token.length > 3
    ? [
        token.endsWith('ies') ? `${token.slice(0, -3)}y` : null,
        token.endsWith('es') ? token.slice(0, -2) : null,
        token.endsWith('s') ? token.slice(0, -1) : null,
      ].filter((candidate): candidate is string => Boolean(candidate))
    : [];

  return singularCandidates.some((candidate) => haystack.includes(candidate));
}

function itemCoversTerm(items: ParsedFoodItem[], term: string) {
  const haystack = itemTextForCoverage(items);
  return normalizeText(term)
    .split(' ')
    .every((token) => coverageTokenAppears(haystack, token));
}

function shouldTryOnlineHydration(item: ParsedFoodItem) {
  return (
    item.source_type === 'AI_ESTIMATE' &&
    !/\b(?:pizza|little caesars|chipotle bowl|wendy|coke zero|diet coke|rice cakes?|blueberries|greek yogurt|peanut butter|asparagus|chives|butter|jam|hash browns?|turkey sausage|fairlife|core power|guac(?:amole)?|chips with guac|chips with guacamole)\b/i.test(`${item.food_name} ${item.source_name ?? ''}`)
  );
}

function isNoisyHydrationMatch(originalItem: ParsedFoodItem, resolvedItem: ParsedFoodItem) {
  const original = normalizeFoodText(`${originalItem.food_name} ${originalItem.original_user_text ?? ''}`);
  const resolved = normalizeFoodText(`${resolvedItem.food_name} ${resolvedItem.matched_query ?? ''} ${resolvedItem.notes ?? ''}`);
  const addedQualifierTerms = ['oats', 'granola', 'strawberry', 'strawberries', 'banana', 'chocolate', 'honey', 'fruit', 'vegetable', 'vegetables'];

  if (!original || !resolved) {
    return false;
  }

  return addedQualifierTerms.some((term) => resolved.includes(term) && !original.includes(term));
}

function buildKnownEstimateLookupText(item: ParsedFoodItem) {
  const quantity = formatDisplayQuantity(item.quantity);
  const unit = item.unit?.trim() ?? '';

  if (unit && !/^(?:serving|servings|meal|meals|count|counts)$/i.test(unit)) {
    return `${quantity} ${unit} ${item.food_name}`.replace(/\s+/g, ' ').trim();
  }

  return `${quantity} ${item.food_name}`.replace(/\s+/g, ' ').trim();
}

// Item lookups are independent network calls (USDA, branded providers, the food-search resolver).
// Run a few at once instead of one after another; results keep input order.
const ITEM_LOOKUP_CONCURRENCY = 4;
const SECOND_SEARCH_DELAY_MS = 300;

async function mapInOrderWithConcurrency<T, R>(items: readonly T[], limit: number, run: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await run(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
  return results;
}

// The table may replace a built-in item only when its words stand as their own food in what the
// person typed. "1 cup rice" rebuilt from "a cup of cauliflower rice" is not in the message, and
// "rice" after "cauliflower" names a different food.
const OWN_FOOD_BEFORE = /^(?:and|with|plus|or|of|a|an|the|some|had|ate|i|just|also|then|for|\d[\d.\/]*|cups?|oz|ounces?|g|grams?|tbsp|tsp|slices?|pieces?|bowls?|glass(?:es)?|cans?|bottles?|large|medium|small)$/;
const OWN_FOOD_AFTER = /^(?:and|with|plus|or|then|for|today|tonight|this)$/;
function saidAsOwnFood(said: string, message: string) {
  const norm = (text: string) => ` ${text.toLowerCase().replace(/[^a-z0-9.%/\s]/g, ' ').replace(/\s+/g, ' ').trim()} `;
  const phrase = norm(said);
  const text = norm(message);
  if (phrase.trim() === '') return false;
  let at = text.indexOf(phrase);
  while (at >= 0) {
    const before = text.slice(0, at).trim().split(' ').pop() ?? '';
    const after = text.slice(at + phrase.length).trim().split(' ')[0] ?? '';
    if ((!before || OWN_FOOD_BEFORE.test(before)) && (!after || OWN_FOOD_AFTER.test(after))) return true;
    at = text.indexOf(phrase, at + 1);
  }
  return false;
}

/**
 * The lookup only sees the guess ("1 chicken"), so its record can hide what the guess had left out:
 * grilled chicken breast for "chicken tamal", any protein bar for "a Krevlin protein bar", whole milk
 * for "1% milk". Every word of the food has to be in the record, in the amount already read.
 */
function answersWhatWasSaid(record: ParsedFoodItem, guess: ParsedFoodItem, message?: string) {
  if (record.quantity !== guess.quantity || normalizeText(record.unit ?? '') !== normalizeText(guess.unit ?? '')) return false;
  const guessed = usdaFoodWords(guess.food_name);
  const part = message && splitFoods(message, pairJoiner).find(text => usdaFoodWords(text).some(word => guessed.includes(word)));
  // "A coke" is not a Coke Zero.
  if (dietVersion.test(record.food_name) && !dietVersion.test(`${guess.food_name} ${part ?? message ?? ''}`)) return false;
  if (!part) return true;
  const named = usdaFoodWords(record.food_name);
  const said = usdaFoodWords(readAmount(part.toLowerCase().trim()).name).filter(word => !isEverydayWord(word) && !/^(?:\d+|g|gram|oz|ounce|lb|cup|tbsp|tsp|tablespoon|teaspoon|ml|serving|slice|piece|can|bottle)$/.test(word));
  // "Almond milk" said nothing about being unsweetened.
  const added = named.filter(word => /^(?:unsweetened|sweetened|fried|breaded|flavored|chocolate|vanilla|strawberry)$/.test(word) && !said.includes(word));
  return !added.length && (part.match(/\d+%/g) ?? []).every(share => record.food_name.includes(share)) && said.every(word => answersToName(record.food_name, word) || named.includes(word));
}

async function hydrateKnownEstimatesWithProviders(items: ParsedFoodItem[], mealType: MealAssistantState['mealType'], message?: string) {
  return mapInOrderWithConcurrency(items, ITEM_LOOKUP_CONCURRENCY, async (item) => {
    // USDA data beats a built-in number: when the bundled table knows this exact food, use it.
    // Only the person's own words count: a built-in item's amount may be a default, so the
    // amount is read from what they said, and only when those words name this same food.
    const said = item.original_user_text?.trim() ?? '';
    if (said && message && saidAsOwnFood(said, message) && !item.brand && (item.source_type === 'AI_ESTIMATE' || (item.source_type === 'GENERIC_REFERENCE' && !/usda/i.test(item.source_name ?? '')))) {
      const table = usdaTableItemFor(said, said, said);
      if (table) return normalizeParsedMealResponse({ needs_clarification: false, clarifying_question: null, meal_type: mealType, confidence_score: 0.86, items: [table] }).items[0]!;
    }
    if (!shouldTryOnlineHydration(item)) {
      return item;
    }

    const resolved = await resolveNutritionEstimate({
      text: buildKnownEstimateLookupText(item),
      mealType,
    });
    const resolvedItem = resolved?.items[0] ?? null;

    if (resolvedItem && itemCoversTerm([resolvedItem], item.food_name) && !isNoisyHydrationMatch(item, resolvedItem) && answersWhatWasSaid(resolvedItem, item, message)) {
      return resolvedItem;
    }

    return item;
  });
}

function isSourceBackedRestaurantItem(item: ParsedFoodItem) {
  return item.source_type === 'OFFICIAL_RESTAURANT'
    || /official nutrition/i.test(item.source_name ?? '');
}

function officialItemsMatchRestaurantCue(items: ParsedFoodItem[], cue: (typeof restaurantIdentityCues)[number]) {
  const officialItems = items.filter(isSourceBackedRestaurantItem);
  return officialItems.length > 0 && officialItems.every((item) => {
    const itemText = normalizeFoodText(`${item.food_name} ${item.source_name ?? ''} ${item.notes ?? ''} ${item.matched_query ?? ''}`);
    return cue.item.test(itemText);
  });
}

function hasHighPriorityBrandedCatalogMatch(items: ParsedFoodItem[]) {
  return items.some((item) => item.match_type === 'exact_branded' || item.match_type === 'fuzzy_branded');
}

function messageHasProtectedRestaurantCatalogCue(message: string) {
  return /\bmc\s*donald'?s?|\bmcdonalds?\b/i.test(message) && /\bfr(?:y|ies)\b/i.test(message);
}

function messageNeedsForcedTrustedCatalogMatch(message: string) {
  return messageHasProtectedRestaurantCatalogCue(message)
    || (/\bdavid\b/i.test(message) && /\branch\b/i.test(message) && /\b(?:flavou?r|sunflower|seeds?)\b/i.test(message))
    || (/\bquest\b/i.test(message) && /\bcookies?\b/i.test(message))
    || /\bskittles?\b/i.test(message);
}

function shouldUseDirectCorrectionReplacement(foodText: string, state: MealAssistantState) {
  return messageNeedsForcedTrustedCatalogMatch(foodText)
    || (/\brice cakes?\b/i.test(foodText) && state.currentMealItems.some((item) => /\brice cakes?\b/i.test(item.food_name)));
}

function knownItemsAlreadyHaveReliableBrandMatch(items: ParsedFoodItem[]) {
  return items.some((item) => item.match_type === 'exact_branded' || item.match_type === 'fuzzy_branded');
}

function parseExplicitServingMention(message: string) {
  const normalized = normalizeQuantityNotation(normalizeLeadingDecimalText(normalizeKnownFoodTypos(message.toLowerCase())));
  const match = normalized.match(/\b(\d+(?:\.\d+)?|\.\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s*(g|grams?|oz|ounces?|cups?|tbsp|tablespoons?|tsp|teaspoons?|servings?|bars?|bottles?|cans?|burgers?|eggs?)\b/i);
  if (!match) return null;
  return {
    quantity: parseCount(match[1] ?? '1'),
    unit: normalizeQuantityUnit(match[2]),
  };
}

const genericProductIdentityTokens = new Set([
  'a', 'an', 'one', 'two', 'three', 'four', 'five', 'six', 'of', 'the', 'with', 'and',
  'same', 'usual', 'repeat', 'again', 'okay', 'well', 'nice', 'it', 'was', 'whole', 'flavor', 'actually', 'had', 'have', 'just', 'please',
  'protein', 'bar', 'bars', 'bag', 'bags', 'serving', 'servings', 'bottle', 'bottles',
  'can', 'cans', 'pack', 'package', 'oz', 'ounce', 'ounces', 'g', 'gram', 'grams',
]);

function trustedItemsPreserveProductIdentity(message: string, brandHint: string | null, items: ParsedFoodItem[]) {
  const identity = getProductIdentityCoverage(message, brandHint, items);
  return identity.descriptorTokens.length === 0 || identity.matchedTokens.length === identity.descriptorTokens.length;
}

function getProductIdentityCoverage(message: string, brandHint: string | null, items: ParsedFoodItem[]) {
  const normalizeIdentityText = (text: string) => normalizeFoodText(text).replace(/\s+s\b/g, 's');
  const brandTokens = new Set(normalizeIdentityText(brandHint ?? '').split(' ').filter(Boolean));
  const normalizedProductText = normalizeFoodQuery(message).searchText || normalizeFoodText(message);
  const descriptorTokens = normalizeIdentityText(normalizedProductText)
    .split(' ')
    .filter((token) => token.length > 2)
    .filter((token) => !genericProductIdentityTokens.has(token) && !brandTokens.has(token));
  const trustedHaystack = normalizeIdentityText(items.map((item) => [item.food_name, item.source_name, item.notes].filter(Boolean).join(' ')).join(' '));
  return {
    descriptorTokens,
    matchedTokens: descriptorTokens.filter((token) => trustedHaystack.includes(token)),
  };
}

function downgradePartialProductMatch(items: ParsedFoodItem[], missingTokens: string[]) {
  if (!missingTokens.length) return items;

  return items.map((item) => ({
    ...item,
    is_trusted: false,
    confidence_label: 'Needs Review' as const,
    match_type: item.match_type === 'exact_branded' ? 'fuzzy_branded' as const : item.match_type,
    notes: [
      item.notes,
      `The source matched the brand/product family, but did not confirm: ${missingTokens.join(', ')}. Review the exact package or flavor before saving.`,
    ].filter(Boolean).join(' '),
  }));
}

function getSafeTrustedPackagedResponse(message: string, mealType: MealAssistantState['mealType']) {
  const brandHint = normalizeFoodQuery(message).brandHint;
  if (!brandHint || isRestaurantBrandHint(brandHint) || !messageHasPackagedBrandCue(message)) {
    return null;
  }

  const trustedResponse = getTrustedCatalogEstimate(message, mealType);
  if (!trustedResponse?.items.length || !hasHighPriorityBrandedCatalogMatch(trustedResponse.items)) {
    return null;
  }

  const identity = getProductIdentityCoverage(message, brandHint, trustedResponse.items);
  if (identity.descriptorTokens.length === identity.matchedTokens.length) {
    return trustedResponse;
  }

  if (identity.matchedTokens.length > 0) {
    return {
      ...trustedResponse,
      items: downgradePartialProductMatch(
        trustedResponse.items,
        identity.descriptorTokens.filter((token) => !identity.matchedTokens.includes(token)),
      ),
    };
  }

  return null;
}

function isRestaurantBrandHint(brandHint: string | null) {
  return Boolean(brandHint && /^(?:arby's|burger king|cava|chick-fil-a|chipotle|dunkin|mcdonald's|panda express|panera|starbucks|subway|taco bell|texas roadhouse|wendy's|white castle)$/i.test(brandHint));
}

function shouldPreferTrustedRestaurantFallback(message: string) {
  const normalized = normalizeFoodText(message);
  if (/\bchipotle\b/.test(normalized)) return false;
  if (/\bmcdonalds?\b|\bmc donald\b/.test(normalized) && /\bfr(?:y|ies)\b/.test(normalized)) return false;
  return true;
}

const trustedFallbackCoverageStopWords = new Set([
  'and',
  'around',
  'classic',
  'from',
  'later',
  'large',
  'medium',
  'order',
  'serving',
  'small',
  'the',
  'with',
]);

function getFoodCoverageTokens(item: ParsedFoodItem) {
  return normalizeFoodText(item.food_name)
    .split(' ')
    .filter((token) => token.length > 2 && !trustedFallbackCoverageStopWords.has(token));
}

function trustedItemsCoverKnownItem(knownItem: ParsedFoodItem, trustedHaystack: string) {
  const tokens = getFoodCoverageTokens(knownItem);
  return tokens.length > 0 && tokens.every((token) => trustedHaystack.includes(token));
}

function trustedFallbackWouldDropKnownFood(knownItems: ParsedFoodItem[], trustedItems: ParsedFoodItem[]) {
  if (!knownItems.length || !trustedItems.length || knownItems.length <= trustedItems.length) {
    return false;
  }

  const trustedHaystack = normalizeFoodText(trustedItems.map((item) => item.food_name).join(' '));
  return knownItems.some((knownItem) => !trustedItemsCoverKnownItem(knownItem, trustedHaystack));
}

// A chain row must name the item said, and a common-food row can't be a word inside another food's name.
function detectKnownFoodEstimatesWithTrustedRestaurantFallback(message: string, mealType: MealAssistantState['mealType']) {
  return keepNamedFallbackFoods(detectKnownOrTrustedFoods(message, mealType), message);
}

function detectKnownOrTrustedFoods(message: string, mealType: MealAssistantState['mealType']) {
  const knownItems = detectKnownFoodEstimates(message);
  const trustedItems = getTrustedCatalogEstimate(message, mealType)?.items ?? [];
  const restaurantCue = detectRestaurantCue(message);
  const hasRestaurantCue = Boolean(restaurantCue);
  const trustedItemsMatchRestaurantCue = restaurantCue ? officialItemsMatchRestaurantCue(trustedItems, restaurantCue) : true;
  const brandHint = normalizeFoodQuery(message).brandHint;
  const trustedItemsPreserveBrand = !brandHint || trustedItems.some((item) => normalizeFoodText(`${item.food_name} ${item.source_name ?? ''} ${item.notes ?? ''}`).includes(normalizeFoodText(brandHint)));
  const trustedItemsPreserveProduct = trustedItemsPreserveProductIdentity(message, brandHint, trustedItems);
  const hasPackagedBrandIdentity = messageHasPackagedBrandCue(message) && Boolean(brandHint) && !isRestaurantBrandHint(brandHint);

  if (messageNeedsForcedTrustedCatalogMatch(message) && hasHighPriorityBrandedCatalogMatch(trustedItems) && trustedItemsPreserveBrand) {
    return trustedItems;
  }

  if (
    knownItems.length <= 1
    && hasPackagedBrandIdentity
    && !knownItemsAlreadyHaveReliableBrandMatch(knownItems)
    && hasHighPriorityBrandedCatalogMatch(trustedItems)
    && trustedItemsPreserveBrand
    && trustedItemsPreserveProduct
  ) {
    return trustedItems;
  }

  if (hasPackagedBrandIdentity && !trustedItemsPreserveProduct) {
    const trustedIdentity = getProductIdentityCoverage(message, brandHint, trustedItems);
    const knownIdentity = getProductIdentityCoverage(message, brandHint, knownItems);
    if (knownIdentity.matchedTokens.length === knownIdentity.descriptorTokens.length) {
      return knownItems;
    }

    if (trustedItemsPreserveBrand && trustedIdentity.matchedTokens.length > 0) {
      return downgradePartialProductMatch(
        trustedItems,
        trustedIdentity.descriptorTokens.filter((token) => !trustedIdentity.matchedTokens.includes(token)),
      );
    }

    return [];
  }

  // A Chipotle order built from all its listed parts beats a catalog match on one of those parts.
  if (knownItems.some((item) => isChipotleBuildName(item.food_name))) {
    return knownItems;
  }

  // A menu estimate can carry a size or side missing from the default catalog row.
  if (restaurantCue && knownItems.some(item => item.provider_used === 'menu-estimate' &&
      restaurantCue.item.test(normalizeFoodText(item.food_name + ' ' + item.matched_query))) &&
      (knownItems.length > trustedItems.length || knownItems.some(item => /\b(small|medium|large|tall|grande|venti)\b/i.test(item.unit)))) {
    return knownItems;
  }
  if (hasRestaurantCue && knownItems.some((item) => item.source_type === 'OFFICIAL_RESTAURANT')) {
    if (!restaurantCue || officialItemsMatchRestaurantCue(knownItems, restaurantCue)) {
      return knownItems;
    }

    return trustedItemsMatchRestaurantCue ? trustedItems : [];
  }

  if (
    hasRestaurantCue
    && shouldPreferTrustedRestaurantFallback(message)
    && trustedItems.some(isSourceBackedRestaurantItem)
    && trustedItemsMatchRestaurantCue
    && !trustedFallbackWouldDropKnownFood(knownItems, trustedItems)
  ) {
    return trustedItems;
  }

  if (!knownItems.length || !hasRestaurantCue) {
    return knownItems;
  }

  return trustedItems.some(isSourceBackedRestaurantItem) && trustedItemsMatchRestaurantCue ? trustedItems : knownItems;
}

function shouldAskPizzaPortion(message: string, items: MealAssistantItem[]) {
  const normalized = normalizeFoodText(message);
  if (!/\bpizza\b/.test(normalized)) {
    return false;
  }
  if (/\b\d+(?:\.\d+)?\s+(?:slices?|pieces?)\b/.test(normalized)) {
    return false;
  }
  if (/\b(one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:slices?|pieces?)\b/.test(normalized)) {
    return false;
  }
  if (/\b(?:whole|entire)\s+(?:little caesars\s+|cheese\s+|pepperoni\s+)?(?:pizza|pie)\b/.test(normalized)) {
    return false;
  }
  // "ate half", "a quarter of", "1/2 a large" already say the portion.
  if (/\b(?:half|quarter|third|1\/2|1\/4|1\/3|2\/3|3\/4)\b/.test(normalized)) {
    return false;
  }
  // The AI parser already sized the portion.
  if (items.length && items.every((item) => Boolean(item.estimate))) {
    return false;
  }
  return items.length <= 1;
}

function buildPizzaPortionQuestion(message: string) {
  const normalized = normalizeFoodText(message);
  if (/\blittle caesars?\b/.test(normalized)) {
    return 'For Little Caesars, was that one slice, a few slices, or a whole pizza?';
  }
  return 'How much pizza should I log, one slice, a few slices, or a whole pizza?';
}

function cleanOriginalFoodName(message: string) {
  return cleanMealReferenceText(stripEmotionalPreface(message)).replace(/^(?:log|add|track)\s+/i, '').replace(/\s+/g, ' ').trim() || 'Estimated food';
}

function isBadGenericResolvedItem(item: ParsedFoodItem) {
  return genericFallbackNameRegex.test(item.food_name) || (item.source_type === 'AI_ESTIMATE' && item.calories === 520 && item.protein === 30 && item.carbs === 45 && item.fat === 20);
}

function hardenResolvedItems(args: { message: string; resolvedItems: ParsedFoodItem[]; parserItemsAreComplete?: boolean }) {
  const { message, resolvedItems } = args;
  // When the AI parser split the message and estimated every item, its item list is the source of truth.
  // Regex detectors over the raw message only add duplicates then ("Coke" next to "Coca-Cola Soda",
  // "Oatmeal" for an oat milk latte), so skip them.
  if (args.parserItemsAreComplete && resolvedItems.length) {
    const cleaned = resolvedItems.map((item) => repairSuspiciousExplicitGramItem(message, item));
    return suppressNearDuplicateResolvedItems(dedupeParsedItems(applyUserModifiersToResolvedItems(message, foldDishFillings(cleaned, message))), message);
  }
  const chipotleEstimate = detectChipotleBowlEstimate(message);
  const knownEstimates = detectKnownFoodEstimates(message);
  if (chipotleEstimate && (resolvedItems.length !== 1 || !/\bchipotle\b/i.test(resolvedItems[0]?.food_name ?? ''))) {
    // The bowl replaces the resolved parts, but a side ordered on its own stays.
    const nextItems = [chipotleEstimate, ...resolvedItems.filter((item) => !/\bchipotle\b.*\bbowl\b|\bbowl\b.*\bchipotle\b/i.test(item.food_name) && isSeparateChipotleSide(item, message))];
    for (const estimate of knownEstimates) {
      if (/\bchipotle\b/i.test(estimate.food_name) && /\bbowl\b/i.test(estimate.food_name)) {
        continue;
      }

      if (!itemCoversTerm(nextItems, estimate.food_name)) {
        nextItems.push(estimate);
      }
    }
    return nextItems;
  }

  let nextItems = [...resolvedItems];

  if (nextItems.some(isBadGenericResolvedItem)) {
    nextItems = [];
  }

  if (knownEstimates.length && !messageHasRestaurantCue(message)) {
    nextItems = nextItems.filter(
      (item) =>
        item.source_type !== 'OFFICIAL_RESTAURANT' ||
        knownEstimates.some((estimate) => itemCoversTerm([item], estimate.food_name)),
    );
  }

  if (knownEstimates.some((estimate) => /\btoast\b/i.test(estimate.food_name))) {
    nextItems = nextItems.filter((item) => !/\bbread\b/i.test(item.food_name) || itemCoversTerm([item], 'toast'));
  }

  if (knownEstimates.some((estimate) => /\bpizza\b/i.test(estimate.food_name)) && !/\b(?:bread|breadsticks?|toast)\b/i.test(message)) {
    nextItems = nextItems.filter((item) => itemCoversTerm([item], 'pizza'));
  }

  if (knownEstimates.some((estimate) => /\bbaked potato\b/i.test(estimate.food_name))) {
    const hasSpecificBakedPotato = nextItems.some((item) => /\bpotato\b/i.test(item.food_name) && /\bbaked\b/i.test(item.food_name));
    if (hasSpecificBakedPotato) {
      nextItems = nextItems.filter((item) => (
        !/\b(?:potato|potatoes)\b/i.test(item.food_name) ||
        /\bbaked\b/i.test(item.food_name)
      ));
    }
  }

  for (const estimate of knownEstimates) {
    if (
      /\bchipotle\b/i.test(estimate.food_name)
      && /\bbowl\b/i.test(estimate.food_name)
      && nextItems.some((item) => /\bchipotle\b/i.test(item.food_name) && /\bbowl\b/i.test(item.food_name))
    ) {
      continue;
    }

    if (!itemCoversTerm(nextItems, estimate.food_name)) {
      nextItems.push(estimate);
    }
  }

  if (!nextItems.length && knownEstimates.length) {
    nextItems = knownEstimates;
  }

  if (nextItems.length === 1 && isBadGenericResolvedItem(nextItems[0])) {
    nextItems = [
      {
        ...nextItems[0],
        food_name: cleanOriginalFoodName(message),
        original_user_text: message,
        source_type: 'AI_ESTIMATE',
        source_name: 'MacroMesh guarded fallback',
        confidence_label: 'Estimated',
        is_trusted: false,
        used_ai_fallback: true,
      },
    ];
  }

  if (
    nextItems.length === 1
    && !hasHighPriorityBrandedCatalogMatch(nextItems)
    && /\bwith\b|\band\b|,/.test(message)
    && !continuationRegex.test(message.trim())
    && !itemCoversTerm(nextItems, cleanOriginalFoodName(message))
  ) {
    const only = nextItems[0];
    if (!/\b(?:chipotle|pizza|bowl|meal|with)\b/i.test(only.food_name)) {
      nextItems = [
        {
          ...only,
          food_name: cleanOriginalFoodName(message),
          original_user_text: message,
          source_type: only.source_type === 'OFFICIAL_RESTAURANT' ? only.source_type : 'AI_ESTIMATE',
          source_name: only.source_name ?? 'MacroMesh guarded fallback',
          confidence_label: only.confidence_label ?? 'Estimated',
        },
      ];
    }
  }

  nextItems = nextItems.map((item) => repairSuspiciousExplicitGramItem(message, item));
  nextItems = applyUserModifiersToResolvedItems(message, nextItems);

  return suppressNearDuplicateResolvedItems(dedupeParsedItems(nextItems), message);
}

function suppressNearDuplicateResolvedItems(items: ParsedFoodItem[], message: string) {
  const normalizedMessage = normalizeFoodText(message);
  let nextItems = dropCombinationCountedTwice(dropItemsInsideChipotleBuild([...items], message));

  if (/\bquest\b/.test(normalizedMessage) && /\bcookie\b/.test(normalizedMessage) && !/\bbars?\b/.test(normalizedMessage)) {
    const hasQuestCookie = nextItems.some((item) => /\bquest\b/i.test(item.food_name) && /\bcookie\b/i.test(item.food_name));
    if (hasQuestCookie) {
      nextItems = nextItems.filter((item) => !(/\bquest\b/i.test(item.food_name) && /\bbar\b/i.test(item.food_name)));
    }
  }

  if (/\bdavid\b/.test(normalizedMessage) && /\branch\b/.test(normalizedMessage) && /\bflavou?r\b/.test(normalizedMessage)) {
    const hasDavidSeeds = nextItems.some((item) => /\bdavid\b/i.test(item.food_name) && /\b(?:sunflower|seeds)\b/i.test(item.food_name));
    if (hasDavidSeeds) {
      nextItems = nextItems.filter((item) => !/^ranch$/i.test(item.food_name.trim()));
    }
  }

  if (/\bbaked (?:potato|potatoes)\b/.test(normalizedMessage)) {
    const hasSpecificBakedPotato = nextItems.some((item) => /\bpotato\b/i.test(item.food_name) && /\bbaked\b/i.test(item.food_name));
    if (hasSpecificBakedPotato) {
      nextItems = nextItems.filter((item) => (
        !/\b(?:potato|potatoes)\b/i.test(item.food_name) ||
        /\bbaked\b/i.test(item.food_name)
      ));
    }
  }

  const preparationAliasTerms = new Set([
    'baked', 'boiled', 'boneless', 'cooked', 'fried', 'grilled', 'plain',
    'prepared', 'raw', 'roasted', 'scrambled', 'skinless',
  ]);
  const identityKey = (item: ParsedFoodItem) => normalizeFoodText(item.food_name)
    .split(' ')
    .filter((token) => !preparationAliasTerms.has(token))
    .map((token) => (token.length > 4 && token.endsWith('s') ? token.slice(0, -1) : token))
    .join(' ');
  const occurrenceCount = (identity: string) => {
    if (!identity) return 0;
    const escaped = identity.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    return [...normalizedMessage.matchAll(new RegExp(`\\b${escaped}\\b`, 'g'))].length;
  };
  const candidateScore = (item: ParsedFoodItem) => {
    const normalizedName = normalizeFoodText(item.food_name);
    const preparationMatches = [...preparationAliasTerms]
      .filter((term) => normalizedMessage.includes(term) && normalizedName.includes(term)).length;
    const preparationConflicts = [...preparationAliasTerms]
      .filter((term) => !normalizedMessage.includes(term) && normalizedName.includes(term)).length;
    return (item.is_trusted ? 20 : 0)
      + (item.source_type !== 'AI_ESTIMATE' ? 12 : 0)
      + preparationMatches * 8
      - preparationConflicts * 5;
  };
  const deduplicated: ParsedFoodItem[] = [];
  const identityIndexes = new Map<string, number>();
  for (const candidate of nextItems) {
    const identity = identityKey(candidate);
    const existingIndex = identityIndexes.get(identity);
    if (existingIndex === undefined || occurrenceCount(identity) > 1) {
      identityIndexes.set(identity, deduplicated.length);
      deduplicated.push(candidate);
      continue;
    }

    const existing = deduplicated[existingIndex];
    if (existing && candidateScore(candidate) > candidateScore(existing)) {
      deduplicated[existingIndex] = candidate;
    }
  }
  nextItems = deduplicated;

  return nextItems;
}

function buildFoodAwareFallbackReply(message: string, items: ParsedFoodItem[]) {
  const cleaned = cleanOriginalFoodName(message);

  if (!items.length) {
    if (/\bpizza\b/i.test(message)) {
      return buildPizzaPortionQuestion(message);
    }
    return `I can log ${cleaned}, but I need a little more detail for a reliable estimate.`;
  }

  const totalCalories = Math.round(sumTotals(items).calories);
  const foodLabel = items.length === 1 ? formatParsedItemLabel(items[0]) : items.map((item) => item.food_name).join(' and ');
  const sourceLabel = getCombinedSourceLabel(items);
  return `${foodLabel}, about ${totalCalories} calories total. ${sourceLabel}.`;
}

function getCombinedSourceLabel(items: ParsedFoodItem[]) {
  const labels = Array.from(new Set(items.map((item) => getSourceLabel(item))));
  if (labels.length === 1) {
    return labels[0] ?? 'Estimated';
  }
  return `Mixed sources: ${labels.join(' and ')}`;
}

function getConfidenceScore(items: ParsedFoodItem[]) {
  if (!items.length) {
    return 0.82;
  }

  if (items.every((item) => item.source_type === 'OFFICIAL_RESTAURANT')) {
    return 0.98;
  }

  if (items.every((item) => item.is_trusted && item.source_type !== 'AI_ESTIMATE')) {
    return 0.95;
  }

  if (items.some((item) => item.source_type === 'AI_ESTIMATE')) {
    return items.some((item) => item.is_trusted) ? 0.84 : 0.72;
  }

  return 0.9;
}

function getSourceLabel(item: ParsedFoodItem) {
  if (isLearnedFoodItem(item)) {
    return 'Your saved version';
  }

  if (item.source_type === 'OFFICIAL_RESTAURANT') {
    return 'Restaurant verified';
  }

  const sourceName = item.source_name?.toLowerCase() ?? '';
  if (sourceName.includes('usda')) {
    return 'USDA match';
  }

  if (item.source_type === 'GENERIC_REFERENCE' && item.source_name && !sourceName.includes('generic')) {
    return 'Brand verified';
  }

  if (item.source_type === 'GENERIC_REFERENCE') {
    return 'Generic reference';
  }

  if (item.source_type === 'AI_ESTIMATE') {
    return 'Estimated';
  }

  return item.confidence_label ?? 'Estimated';
}

function scaleParsedItems(items: ParsedFoodItem[], nextQuantity: number) {
  if (!items.length) {
    return items;
  }

  const baseline = items[0]?.quantity && items[0].quantity > 0 ? items[0].quantity : 1;
  const factor = nextQuantity / baseline;

  return items.map((item) => ({
    ...item,
    quantity: item.quantity * factor,
    normalizedGrams: item.normalizedGrams == null ? item.normalizedGrams : item.normalizedGrams * factor,
    normalizedOunces: item.normalizedOunces == null ? item.normalizedOunces : item.normalizedOunces * factor,
    calories: Number((item.calories * factor).toFixed(1)),
    protein: Number((item.protein * factor).toFixed(1)),
    carbs: Number((item.carbs * factor).toFixed(1)),
    fat: Number((item.fat * factor).toFixed(1)),
    fiber: Number((item.fiber * factor).toFixed(1)),
    sugar: Number((item.sugar * factor).toFixed(1)),
    sodium: Number((item.sodium * factor).toFixed(1)),
    userQuantity: nextQuantity,
    userUnit: item.userUnit ?? item.unit,
  }));
}

function scaleSelectedItemToServing(item: ParsedFoodItem, nextQuantity: number, nextUnit: string | null) {
  const requestedUnit = normalizeNutritionServingUnit(nextUnit ?? item.unit);
  const currentUnit = normalizeNutritionServingUnit(item.unit);
  if (!requestedUnit) return null;

  const basis = item.nutrition_basis;
  if (basis) {
    const baseItem: ParsedFoodItem = {
      ...item,
      quantity: basis.provider_quantity,
      unit: basis.provider_unit,
      ...basis.base_nutrition,
      userQuantity: null,
      userUnit: null,
      nutrition_basis: null,
    };
    const scaled = scaleNutritionItemOnce(baseItem, {
      requestedQuantity: nextQuantity,
      requestedUnit,
      providerServingQuantity: basis.provider_quantity,
      providerServingUnit: basis.provider_unit,
      providerServingWeightGrams: basis.provider_weight_grams,
    });
    if (scaled) {
      return {
        ...scaled,
        food_name: item.food_name,
        source_type: item.source_type,
        source_name: item.source_name,
        confidence_label: item.confidence_label,
        match_type: item.match_type,
        matched_query: item.matched_query,
        original_user_text: item.original_user_text,
        provider_used: item.provider_used,
        used_ai_fallback: item.used_ai_fallback,
        catalog_food_id: item.catalog_food_id,
        providerCandidateId: item.providerCandidateId,
        sourceId: item.sourceId,
        confidence: item.confidence,
        is_trusted: item.is_trusted,
        requested_modifiers: item.requested_modifiers,
        modifier_resolution: item.modifier_resolution,
        review_status: item.review_status,
      } satisfies ParsedFoodItem;
    }
  }

  if (currentUnit === requestedUnit) {
    const scaled = scaleParsedItems([item], nextQuantity)[0] ?? null;
    return scaled ? { ...scaled, unit: requestedUnit } : null;
  }

  const currentWeightGrams = currentUnit === 'g'
    ? item.quantity
    : currentUnit === 'oz'
      ? item.quantity * 28.3495
      : null;
  const requestedWeightGrams = requestedUnit === 'g'
    ? nextQuantity
    : requestedUnit === 'oz'
      ? nextQuantity * 28.3495
      : null;
  if (!currentWeightGrams || !requestedWeightGrams || currentWeightGrams <= 0 || requestedWeightGrams <= 0) {
    return null;
  }

  const factor = requestedWeightGrams / currentWeightGrams;
  const scaleValue = (value: number) => Math.round(value * factor * 100) / 100;
  return {
    ...item,
    quantity: nextQuantity,
    unit: requestedUnit,
    calories: scaleValue(item.calories),
    protein: scaleValue(item.protein),
    carbs: scaleValue(item.carbs),
    fat: scaleValue(item.fat),
    fiber: scaleValue(item.fiber),
    sugar: scaleValue(item.sugar),
    sodium: scaleValue(item.sodium),
    userQuantity: nextQuantity,
    userUnit: requestedUnit,
    normalizedGrams: Math.round(requestedWeightGrams * 100) / 100,
    normalizedOunces: Math.round((requestedWeightGrams / 28.3495) * 100) / 100,
  } satisfies ParsedFoodItem;
}

function findIdentityServingEdit(message: string, items: ParsedFoodItem[]) {
  // "Also add ground beef" is not a serving edit to ground turkey.
  if (/^(?:also\s+)?add\s+/i.test(message.trim())) return null;
  const serving = parseExplicitServingMention(message);
  if (!serving || !items.length) return null;
  const messageText = normalizeFoodText(message);
  const ignoredTokens = new Set([
    'a', 'an', 'and', 'bar', 'bottle', 'burger', 'can', 'cup', 'egg', 'g', 'gram',
    'grams', 'of', 'one', 'ounce', 'ounces', 'oz', 'serving', 'the', 'two',
  ]);
  const messageTokens = new Set(messageText.split(' ').filter((token) => token.length > 1 && !ignoredTokens.has(token)));
  let bestIndex = -1;
  let bestOverlap = 0;

  items.forEach((candidate, index) => {
    const candidateTokens = normalizeFoodText(candidate.food_name)
      .split(' ')
      .filter((token) => token.length > 1 && !ignoredTokens.has(token));
    const overlap = candidateTokens.filter((token) => messageTokens.has(token)).length;
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      bestIndex = index;
    }
  });

  return bestIndex >= 0 && bestOverlap >= 2 ? { ...serving, targetIndex: bestIndex } : null;
}

function cloneParsedItems(items: ParsedFoodItem[]) {
  return items.map((item) => ({ ...item }));
}

function findItemIndex(items: ParsedFoodItem[], target: string) {
  const normalizedTarget = normalizeText(target);
  if (!normalizedTarget) {
    return items.length ? items.length - 1 : -1;
  }

  if (/^(?:it|that|this)$/.test(normalizedTarget)) {
    return items.length ? items.length - 1 : -1;
  }

  return items.findIndex((item) => normalizeText(item.food_name).includes(normalizedTarget) || normalizedTarget.includes(normalizeText(item.food_name)));
}

function hashText(value: string) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0;
  }
  return Math.abs(hash);
}

function choosePhrase(seed: string, variants: string[]) {
  return variants[hashText(seed) % variants.length] ?? variants[0] ?? '';
}

function cleanMealReferenceText(text: string | null | undefined) {
  const cleaned = (text ?? '')
    .trim()
    .replace(/^i\s+(?:had|ate|drank)\s+/i, '')
    .replace(/^for\s+(?:breakfast|lunch|dinner|a snack),?\s*/i, '')
    .replace(/^my\s+/i, '')
    .replace(/\s+/g, ' ')
    .replace(/[.?!]+$/, '');

  return cleaned;
}

function buildMemoryReference(candidate: Pick<MemoryEntry, 'items' | 'title' | 'rawText'>) {
  const fallback = candidate.items.length === 1 ? candidate.items[0]?.food_name ?? candidate.title : candidate.title;
  return shorten(cleanMealReferenceText(candidate.rawText) || cleanMealReferenceText(candidate.title) || fallback || 'that meal');
}

function getRecentMealOccurredAt(meal: MealAssistantContext['recentMeals'][number]) {
  return meal.date ?? meal.createdAt ?? null;
}

function isQuestionLikeText(text: string) {
  return /^(?:how|what|why|when|where|who|am|is|are|can|should|would|did|do|wait|protein left|calories left|cals left|cal left|tonight idea|dinner idea)\b/i.test(text.trim());
}

function splitMixedIntentMessage(message: string): MixedIntentSplit {
  const trimmed = message.trim();
  const lines = trimmed
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length > 1) {
    const firstQuestionIndex = lines.findIndex(isQuestionLikeText);
    const foodLines = firstQuestionIndex >= 0 ? lines.slice(0, firstQuestionIndex) : lines;
    const followUpLines = firstQuestionIndex >= 0 ? lines.slice(firstQuestionIndex) : [];
    const foodMessage = foodLines.join(' and ');
    const followUpMessage = followUpLines.join(' ');
    const leadTokens = tokenizeText(foodMessage);

    if (foodMessage && leadTokens.length && foodLines.every((line) => !isQuestionLikeText(line))) {
      if (!hasStrongFoodSignal(foodMessage) && followUpMessage && isNonFoodDialogueMessage(followUpMessage)) {
        return {
          foodMessage: null,
          followUpMessage: null,
        };
      }

      return {
        foodMessage,
        followUpMessage,
      };
    }
  }

  const match = trimmed.match(/^(.*?)(?:,?\s+(?:and\s+)?(?:also\s+)?)((?:how much|how many|what about|how about|what should|what's|what is|am i|did i|is that|would that|can i|protein left|calories left|cals left|cal left|tonight idea|dinner idea)\b.*)$/i);

  if (!match) {
    return { foodMessage: null, followUpMessage: null };
  }

  const foodMessage = match[1]?.trim() ?? '';
  const followUpMessage = match[2]?.trim() ?? '';

  const leadTokens = tokenizeText(foodMessage);
  if (!leadTokens.length || leadTokens.every((token) => ['how', 'what', 'why', 'when', 'where', 'who', 'am', 'is', 'are', 'can', 'should', 'would', 'did', 'do', 'wait'].includes(token))) {
    return { foodMessage: null, followUpMessage: null };
  }

  if (!foodMessage || !followUpMessage) {
    return { foodMessage: null, followUpMessage: null };
  }

  if (!hasStrongFoodSignal(foodMessage) && isNonFoodDialogueMessage(followUpMessage)) {
    return { foodMessage: null, followUpMessage: null };
  }

  return {
    foodMessage,
    followUpMessage,
  };
}

function isGenericReply(reply: string) {
  return /^(?:got it|okay|alright|makes sense|tell me what you ate|what did you have|send the meal whenever you’re ready|saved\.?)/i.test(reply.trim());
}

function getReplyOpening(reply: string) {
  return normalizeText(reply).split(' ').slice(0, 2).join(' ');
}

function isWeakStandaloneReply(reply: string) {
  return /^(?:got it|okay|ok|alright|makes sense|sounds good|sure|yep|yes)[.!]*$/i.test(reply.trim());
}

function startsWithWeakAcknowledgment(reply: string) {
  return /^(?:got it|okay|ok|alright|makes sense|sounds good|sure|yep)[,!. ]/i.test(reply.trim());
}

function buildContextualContinuityReply(state: MealAssistantState) {
  const lastItem = state.currentMealItems.at(-1);

  if (lastItem) {
    const names = state.currentMealItems.map((item) => shorten(item.food_name, 48));
    return `I have ${names.length > 3 ? `${names.length} foods` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]} in this meal. Send another item, a correction, or save it when you’re ready.`;
  }

  if (state.pendingClarification) {
    return `I just need one detail: ${state.pendingClarification}`;
  }

  return 'Tell me what you ate and I’ll break it down.';
}

function polishRepeatedOpening(reply: string, state: MealAssistantState) {
  if (!state.lastAssistantReply) {
    return reply;
  }

  const previousOpening = getReplyOpening(state.lastAssistantReply);
  const nextOpening = getReplyOpening(reply);

  if (!previousOpening || previousOpening !== nextOpening) {
    return reply;
  }

  if (isWeakStandaloneReply(reply)) {
    return buildContextualContinuityReply(state);
  }

  if (startsWithWeakAcknowledgment(reply)) {
    return reply.replace(/^(?:got it|okay|ok|alright|makes sense|sounds good|sure|yep)[,!. ]+/i, '');
  }

  const withoutIveGot = reply.replace(/^I(?:'|’)ve got\s+/i, '');
  if (withoutIveGot !== reply) {
    return `Logged ${withoutIveGot}`;
  }

  const withoutLooksLike = reply.replace(/^That looks like\s+/i, '');
  if (withoutLooksLike !== reply) {
    return `Logged ${withoutLooksLike}`;
  }

  const withoutAlrightIveGot = reply.replace(/^Alright,\s*I(?:'|’)ve got\s+/i, '');
  if (withoutAlrightIveGot !== reply) {
    return `Logged ${withoutAlrightIveGot}`;
  }

  return reply;
}

function buildCurrentMealMacroReply(message: string, state: MealAssistantState) {
  if (!state.currentMealItems.length) {
    return null;
  }

  const totals = sumTotals(state.currentMealItems);
  const normalized = message.trim().toLowerCase();

  if (carbsQuestionRegex.test(normalized) && (followUpMacroRegex.test(normalized) || /\bhow much|what(?:'s| is)|carbs?\?/i.test(normalized))) {
    return `That meal is sitting around ${Math.round(totals.carbs)}g carbs.`;
  }

  if (fatQuestionRegex.test(normalized) && (followUpMacroRegex.test(normalized) || /\bhow much|what(?:'s| is)|fat\?/i.test(normalized))) {
    return `That meal is around ${Math.round(totals.fat)}g fat.`;
  }

  if (proteinQuestionRegex.test(normalized) && followUpMacroRegex.test(normalized)) {
    return `That meal is around ${Math.round(totals.protein)}g protein.`;
  }

  if (caloriesQuestionRegex.test(normalized) && followUpMacroRegex.test(normalized)) {
    return `That meal is about ${Math.round(totals.calories)} calories.`;
  }

  return null;
}

function getRecommendationPreferenceTokens(context: MealAssistantContext) {
  return tokenizeText(context.nutritionPreferences ?? '').filter((token) => token.length > 2);
}

function inferRecommendationMealType(message: string, state: MealAssistantState): MealAssistantState['mealType'] | null {
  const normalized = stripEmotionalPreface(message).toLowerCase();
  const explicit = extractMealTypeHint(message);

  if (explicit) {
    return explicit;
  }

  if (dinnerSuggestionRegex.test(normalized)) {
    return 'dinner';
  }

  if (snackSuggestionRegex.test(normalized) || snackRoomRegex.test(normalized) || healthyTreatRegex.test(normalized) || sweetHealthyRegex.test(normalized)) {
    return 'snack';
  }

  if (/\b(?:sweet|dessert|treat)\b/.test(normalized)) {
    return 'snack';
  }

  if (/\bbreakfast\b/.test(normalized)) {
    return 'breakfast';
  }

  if (/\blunch\b/.test(normalized)) {
    return 'lunch';
  }

  if (isRecommendationFollowUpMessage(message, state) && state.previousUserMessage) {
    return inferRecommendationMealType(state.previousUserMessage, {
      ...state,
      previousUserMessage: null,
    });
  }

  return null;
}

function buildRecommendationProfile(input: MealAssistantRunInput, context: MealAssistantContext): RecommendationProfile | null {
  const normalized = stripEmotionalPreface(input.message).toLowerCase();
  const remainingCalories = getRemainingCalories(context);
  const remainingProtein = getRemainingProtein(context);
  const preferenceText = `${context.nutritionPreferences ?? ''} ${input.userPreferences ?? ''}`.toLowerCase();

  if (!isRecommendationRequestMessage(normalized) && !isRecommendationFollowUpMessage(input.message, input.state)) {
    return null;
  }

  const mealType = inferRecommendationMealType(input.message, input.state);
  const wantsSweet = sweetHealthyRegex.test(normalized) || /\b(?:sweet|dessert|treat)\b/.test(normalized);
  const wantsHighProtein = /\b(?:protein|high protein)\b/.test(normalized) || /\bhigh protein\b/.test(preferenceText);
  const wantsLight = lighterVersionRegex.test(normalized) || /\b(?:light|lighter|lean|lower calorie|low calorie)\b/.test(normalized);
  const wantsRestaurant = /\brestaurant\b/.test(normalized);
  const wantsQuick = /\b(?:quick|easy|fast|grab and go|on the go)\b/.test(normalized);
  const wantsHealthy = /\b(?:healthy|healthier|balanced|clean)\b/.test(normalized) || /\bhigh protein\b/.test(preferenceText);
  const wantsLowerCarb = /\b(?:lower carb|low carb|less carbs?|fewer carbs?)\b/.test(normalized) || /\blow carb\b/.test(preferenceText);
  const prefersCurrentRecommendationThread = isRecommendationFollowUpMessage(input.message, input.state);
  const maxCalories = remainingCalories !== null && remainingCalories > 0
    ? Math.max(180, Math.min(remainingCalories, mealType === 'dinner' ? 900 : mealType === 'breakfast' ? 550 : 400))
    : mealType === 'dinner'
      ? 900
      : mealType === 'breakfast'
        ? 550
        : 400;
  const minProtein = wantsHighProtein || (remainingProtein !== null && remainingProtein >= 35)
    ? mealType === 'breakfast'
      ? 24
      : mealType === 'snack'
        ? 16
        : 30
    : mealType === 'snack'
      ? 10
      : 18;

  return {
    mealType,
    wantsSweet,
    wantsHighProtein,
    wantsLight,
    wantsRestaurant,
    wantsQuick,
    wantsHealthy,
    wantsLowerCarb,
    prefersCurrentRecommendationThread,
    maxCalories,
    minProtein,
  };
}

function getHabitSignals(context: MealAssistantContext) {
  const recurringFoods = (context.assistantMemory?.recurringFoods ?? []).map((entry) => normalizeText(entry.name));
  const commonBrands = (context.assistantMemory?.commonBrands ?? []).map((entry) => normalizeText(entry.name));
  const commonRestaurants = (context.assistantMemory?.commonRestaurants ?? []).map((entry) => normalizeText(entry.name));
  const preferenceTokens = getRecommendationPreferenceTokens(context);

  return {
    recurringFoods,
    commonBrands,
    commonRestaurants,
    preferenceTokens,
  };
}

function countTokenMatches(haystack: string, tokens: string[]) {
  return tokens.filter((token) => haystack.includes(token)).length;
}

function buildRecentDuplicationPenalty(label: string, context: MealAssistantContext) {
  const normalizedLabel = normalizeText(label);
  const recent = (context.recentMeals ?? [])
    .slice(0, 4)
    .map((meal) => normalizeText([meal.title, meal.rawText ?? '', ...meal.items.map((item) => item.food_name)].join(' ')));

  return recent.reduce((penalty, mealText, index) => {
    if (!mealText || !normalizedLabel) {
      return penalty;
    }

    if (mealText.includes(normalizedLabel) || normalizedLabel.includes(mealText)) {
      return penalty + (index === 0 ? 7 : 4);
    }

    return penalty;
  }, 0);
}

function isFastFoodLikeRecommendation(label: string) {
  return /burger|mcdouble|big mac|fries|fry|pizza|nuggets?|taco bell|wendy|mcdonald|little caesars/i.test(label);
}

function matchesCurrentMealRecommendation(label: string, state: MealAssistantState) {
  const normalizedLabel = normalizeText(label);
  const normalizedMealText = normalizeText(state.currentMealText ?? '');

  if (!normalizedLabel) {
    return false;
  }

  if (normalizedMealText && (normalizedLabel.includes(normalizedMealText) || normalizedMealText.includes(normalizedLabel))) {
    return true;
  }

  return state.currentMealItems.some((item) => {
    const normalizedItem = normalizeText(item.food_name);
    return normalizedItem && (normalizedLabel.includes(normalizedItem) || normalizedItem.includes(normalizedLabel));
  });
}

function scoreRecommendationLabel(args: {
  label: string;
  mealType: MealAssistantState['mealType'];
  calories: number;
  protein: number;
  carbs: number;
  tags: string[];
  context: MealAssistantContext;
  profile: RecommendationProfile;
  sourceBonus?: number;
}) {
  const { label, mealType, calories, protein, carbs, tags, context, profile, sourceBonus = 0 } = args;
  const normalizedLabel = normalizeText(label);
  const signals = getHabitSignals(context);

  let score = sourceBonus;

  if (profile.mealType) {
    score += mealType === profile.mealType ? 10 : -3;
  }

  score += Math.min(protein, 45) * (profile.wantsHighProtein ? 0.9 : 0.35);

  if (profile.maxCalories !== null) {
    score += calories <= profile.maxCalories ? 5 : -((calories - profile.maxCalories) / 35);
  }

  if (profile.wantsSweet) {
    score += tags.includes('sweet') ? 6 : -4;
  }

  if (profile.wantsLight) {
    score += calories <= 350 ? 5 : calories <= 500 ? 2 : -4;
  }

  if (profile.wantsRestaurant) {
    score += tags.includes('restaurant') ? 6 : -2;
  }

  if (!profile.wantsRestaurant && isFastFoodLikeRecommendation(label)) {
    score -= profile.mealType === 'dinner' || profile.wantsHealthy ? 10 : 6;
  }

  if (profile.wantsQuick) {
    score += tags.includes('quick') ? 4 : 0;
  }

  if (profile.wantsHealthy) {
    score += tags.includes('healthy') || tags.includes('balanced') ? 4 : 0;
  }

  if (profile.wantsLowerCarb) {
    score += carbs <= 30 ? 4 : carbs <= 40 ? 1 : -3;
  }

  if (protein < profile.minProtein) {
    score -= (profile.minProtein - protein) * 0.8;
  }

  score += countTokenMatches(normalizedLabel, signals.recurringFoods) * 2.5;
  score += countTokenMatches(normalizedLabel, signals.commonBrands) * 2;
  score += countTokenMatches(normalizedLabel, signals.commonRestaurants) * 2;
  score += countTokenMatches(normalizedLabel, signals.preferenceTokens) * 1.4;
  score -= buildRecentDuplicationPenalty(label, context);

  return score;
}

function findPersonalizedRecommendationCandidate(input: MealAssistantRunInput, context: MealAssistantContext, profile: RecommendationProfile) {
  const allowCurrentMealEcho = /\b(?:same|usual|again|repeat|my usual)\b/i.test(input.message);
  const entries = getMemoryEntries(context).filter((entry) => entry.items.length > 0);

  const ranked = entries
    .map((entry) => {
      const totals = sumTotals(entry.items);
      const label = buildMemoryReference(entry);
      return {
        entry,
        label,
        totals,
        score: scoreRecommendationLabel({
          label,
          mealType: entry.mealType,
          calories: totals.calories,
          protein: totals.protein,
          carbs: totals.carbs,
          tags: [
            /shake|yogurt|berries|fruit|pudding|bar/i.test(label) ? 'sweet' : '',
            /chipotle|mcdonald|taco bell|starbucks|wendy|panera|subway/i.test(label) ? 'restaurant' : '',
            /shake|yogurt|wrap|sandwich|cottage cheese/i.test(label) ? 'quick' : '',
            totals.protein >= 20 ? 'high_protein' : '',
            totals.calories <= 350 ? 'light' : '',
            'balanced',
          ].filter(Boolean),
          context,
          profile,
          sourceBonus: entry.source === 'favorite' ? 4 : entry.source === 'memory' ? 2 : 0,
        }),
      };
    })
    .filter((entry) => allowCurrentMealEcho || !matchesCurrentMealRecommendation(entry.label, input.state))
    .filter((entry) => entry.totals.protein >= Math.max(8, profile.minProtein - 8))
    .sort((a, b) => b.score - a.score);

  const best = ranked[0];
  return best && best.score >= 12 ? best : null;
}

function findFallbackRecommendationOptions(context: MealAssistantContext, profile: RecommendationProfile) {
  return fallbackRecommendationOptions
    .map((option) => ({
      ...option,
      score: scoreRecommendationLabel({
        label: option.label,
        mealType: option.mealType,
        calories: option.calories,
        protein: option.protein,
        carbs: option.carbs,
        tags: option.tags,
        context,
        profile,
      }),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
}

function buildRecommendationLead(context: MealAssistantContext, profile: RecommendationProfile) {
  const remainingCalories = getRemainingCalories(context);
  const remainingProtein = getRemainingProtein(context);

  if (remainingCalories !== null && remainingProtein !== null && (profile.mealType === 'dinner' || profile.wantsHighProtein)) {
    return `You’ve got about ${remainingCalories} calories and ${remainingProtein}g protein left, so `;
  }

  if (remainingProtein !== null && profile.wantsHighProtein) {
    return `Protein-wise, `;
  }

  if (remainingCalories !== null && (profile.mealType === 'snack' || profile.wantsLight)) {
    return `You’ve got about ${remainingCalories} calories left, so `;
  }

  return '';
}

function avoidRepeatedRecommendationLead(lead: string, state: MealAssistantState, profile: RecommendationProfile) {
  if (!lead || !state.lastAssistantReply) {
    return lead;
  }

  const previousOpening = getReplyOpening(state.lastAssistantReply);
  const nextOpening = getReplyOpening(lead.trim());

  if (!previousOpening || previousOpening !== nextOpening) {
    return lead;
  }

  if (profile.mealType === 'dinner') {
    return 'For tonight, ';
  }

  if (profile.wantsSweet || profile.mealType === 'snack') {
    return 'Snack-wise, ';
  }

  if (profile.wantsHighProtein) {
    return 'Protein-wise, ';
  }

  return '';
}

function buildRecommendationReply(input: MealAssistantRunInput, context: MealAssistantContext) {
  const normalized = input.message.trim().toLowerCase();
  const profile = buildRecommendationProfile(input, context);

  if (!profile) {
    return null;
  }

  if (lighterVersionRegex.test(normalized) && input.state.currentMealItems.length) {
    const mealLabel = input.state.currentMealItems.at(-1)?.food_name ?? 'that meal';
    return `For a lighter version of ${mealLabel}, I’d lean grilled instead of fried, skip heavy extras like cheese or mayo, and keep the side simpler.`;
  }

  const lead = avoidRepeatedRecommendationLead(buildRecommendationLead(context, profile), input.state, profile);
  const personalized = findPersonalizedRecommendationCandidate(input, context, profile);

  if (personalized) {
    const usualPrefix = personalized.entry.source === 'favorite' || personalized.entry.source === 'memory' ? 'your usual ' : '';

    if (profile.wantsSweet) {
      return `${lead}${usualPrefix}${personalized.label} would be a good sweet option here.`;
    }

    if (profile.mealType === 'dinner') {
      return `${lead}${usualPrefix}${personalized.label} would fit pretty well tonight.`;
    }

    if (profile.mealType === 'breakfast') {
      return `${lead}${usualPrefix}${personalized.label} would be a strong breakfast move.`;
    }

    return `${lead}${usualPrefix}${personalized.label} would fit well here.`;
  }

  const fallback = findFallbackRecommendationOptions(context, profile);
  const [first, second] = fallback;

  if (!first) {
    return null;
  }

  if (profile.wantsSweet) {
    return second
      ? `${lead}${first.label} or ${second.label} would both work and keep it on the lighter side.`
      : `${lead}${first.label} would be a good sweet option.`;
  }

  if (profile.mealType === 'dinner') {
    return second
      ? `${lead}${first.label} or ${second.label} would both fit pretty well tonight.`
      : `${lead}${first.label} would fit pretty well tonight.`;
  }

  if (profile.mealType === 'breakfast') {
    return second
      ? `${lead}${first.label} or ${second.label} would both be strong breakfast options.`
      : `${lead}${first.label} would be a strong breakfast option.`;
  }

  return second
    ? `${lead}${first.label} or ${second.label} would both work well.`
    : `${lead}${first.label} would work well.`;
}

function buildComparisonReply(input: MealAssistantRunInput) {
  const normalized = input.message.trim().toLowerCase();

  if (!comparisonRegex.test(normalized)) {
    return null;
  }

  if (/grilled/.test(normalized) && /fried/.test(normalized)) {
    return 'Usually grilled is the lighter move because it tends to cut calories and fat while keeping protein similar.';
  }

  if (/rice/.test(normalized) && /fries|fry/.test(normalized)) {
    return 'Rice is usually the steadier option, while fries are heavier on calories and fat.';
  }

  return 'Usually the better call is the option with more protein and less fried or heavy add-ons.';
}

function updateConversationState(
  nextState: MealAssistantState,
  args: { intent: MealAssistantModelOutput['intent']; message: string; activeQuestion?: string | null },
) {
  let activeTopic: MealAssistantState['activeTopic'] = nextState.activeTopic ?? null;
  let activeMode: MealAssistantState['activeMode'] = nextState.activeMode ?? null;

  if (args.intent === 'new_food_item' || args.intent === 'add_to_current_meal' || args.intent === 'repeat_meal') {
    activeTopic = 'meal';
    activeMode = nextState.currentMealItems.length > 1 ? 'meal_building' : 'logging_mode';
  } else if (args.intent === 'correction' || args.intent === 'quantity_change' || args.intent === 'remove_item' || args.intent === 'edit_command' || args.intent === 'delete_command') {
    activeTopic = 'meal';
    activeMode = 'correction_mode';
  } else if (args.intent === 'nutrition_guidance' || args.intent === 'nutrition_question' || args.intent === 'macro_question' || args.intent === 'goal_question' || args.intent === 'comparison_question') {
    activeTopic = 'nutrition';
    activeMode = args.intent === 'macro_question' ? 'macro_discussion' : 'nutrition_coaching';
  } else if (args.intent === 'recommendation_request') {
    activeTopic = 'recommendation';
    activeMode = 'recommendation_mode';
  } else if (args.intent === 'complaint_repair') {
    activeTopic = nextState.currentMealItems.length ? 'meal' : 'review';
    activeMode = nextState.currentMealItems.length ? 'correction_mode' : 'review_save';
  } else if (args.intent === 'clarification_meta_question' || args.intent === 'clarification_answer') {
    activeTopic = 'clarification';
    activeMode = 'logging_mode';
  } else if (args.intent === 'save_meal' || args.intent === 'meal_review' || args.intent === 'meal_feedback') {
    activeTopic = 'review';
    activeMode = 'review_save';
  } else if (args.intent === 'casual_message' || args.intent === 'greeting') {
    activeTopic = offTopicRegex.test(args.message) ? 'off_topic' : 'casual';
    activeMode = 'casual_conversation';
  } else if (nextState.pendingClarification) {
    activeTopic = 'clarification';
    activeMode = 'logging_mode';
  }

  return {
    ...nextState,
    activeTopic,
    activeMode,
    activeQuestion: args.activeQuestion ?? nextState.activeQuestion ?? null,
    previousIntent: args.intent,
    previousUserMessage: args.message,
  };
}

function validateAssistantReply(args: {
  message: string;
  assistantReply: string;
  intent: MealAssistantModelOutput['intent'];
  state: MealAssistantState;
  context: MealAssistantContext;
}) {
  const macroReply = buildCurrentMealMacroReply(args.message, args.state);
  const nutritionReply = buildNutritionGuidanceReply({ message: args.message, state: args.state, context: args.context }, args.context);
  const recommendationReply = buildRecommendationReply({ message: args.message, state: args.state, context: args.context }, args.context);
  const comparisonReply = buildComparisonReply({ message: args.message, state: args.state, context: args.context });

  if ((args.intent === 'macro_question' || followUpMacroRegex.test(args.message)) && macroReply) {
    return macroReply;
  }

  if ((args.intent === 'macro_question' || args.intent === 'nutrition_guidance' || args.intent === 'nutrition_question' || followUpMacroRegex.test(args.message)) && nutritionReply) {
    return nutritionReply;
  }

  if ((args.intent === 'recommendation_request' || isRecommendationRequestMessage(args.message)) && recommendationReply) {
    return recommendationReply;
  }

  if ((args.intent === 'comparison_question' || comparisonRegex.test(args.message)) && comparisonReply) {
    return comparisonReply;
  }

  if ((args.intent === 'casual_message' || args.intent === 'greeting') && isGenericReply(args.assistantReply)) {
    return buildFallbackReply(args.message, args.state, args.context);
  }

  return args.assistantReply;
}

function postProcessAssistantReply(reply: string, state: MealAssistantState, message?: string) {
  let nextReply = sanitizeAssistantText(reply)
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\s+([?.!,])/g, '$1');

  if (!nextReply || isWeakStandaloneReply(nextReply)) {
    if (message && /\bpizza\b/i.test(message) && !state.currentMealItems.length) {
      nextReply = buildPizzaPortionQuestion(message);
    } else if (state.currentMealItems.length) {
      nextReply = buildFoodAwareFallbackReply(message ?? state.currentMealText ?? 'this meal', state.currentMealItems);
    } else {
      nextReply = message ? `Tell me the amount for ${cleanOriginalFoodName(message)}.` : 'Tell me what you ate.';
    }
  }

  if (
    !state.saved
    && state.pendingMeal?.status !== 'saved'
    && (hasActivePendingMeal(state) || state.currentMealItems.length > 0)
    && /\b(?:i(?:'|’)ve\s+logged|i\s+have\s+logged|logged|saved|all set)\b/i.test(nextReply)
  ) {
    const label = state.pendingMeal?.displayTitle ?? buildMealTextFromItems(state.currentMealItems);
    nextReply = `I found ${shorten(label || cleanOriginalFoodName(message ?? 'this meal'), 120)}. Review it below before saving.`;
  }

  nextReply = polishRepeatedOpening(nextReply, state);

  if (!/[.!?]$/.test(nextReply)) {
    nextReply = `${nextReply}.`;
  }

  if (nextReply.length > 260) {
    nextReply = `${nextReply.slice(0, 257).trimEnd()}…`;
  }

  if (state.lastAssistantReply && normalizeText(state.lastAssistantReply) === normalizeText(nextReply)) {
    if (/^already saved\b/i.test(nextReply)) {
      return sanitizeAssistantText(nextReply);
    }

    if (/^saved\b/i.test(nextReply)) {
      nextReply = 'Saved. Ready for the next one?';
    } else {
      nextReply = buildContextualContinuityReply(state);
    }
  }

  return sanitizeAssistantText(nextReply);
}

function getMemoryEntries(context: MealAssistantContext) {
  const favoriteEntries: MemoryEntry[] = (context.favoriteMeals ?? []).map((meal) => ({
    ...meal,
    source: 'favorite',
  }));
  const recentEntries: MemoryEntry[] = (context.recentMeals ?? []).map((meal) => ({
    ...meal,
    source: 'recent',
  }));
  const localMemoryEntries: MemoryEntry[] = (context.assistantMemory?.recurringMeals ?? []).map((meal) => ({
    ...meal,
    source: 'memory',
    sourceReusableMealId: meal.source === 'favorite' ? meal.id : null,
  }));

  return [...favoriteEntries, ...recentEntries, ...localMemoryEntries];
}

function tokenizeMealIdentity(items: ParsedFoodItem[]) {
  return Array.from(
    new Set(
      items
        .flatMap((item) => normalizeText(item.food_name).split(' '))
        .filter((token) => token && token.length > 2 && !['with', 'and', 'the', 'meal', 'food'].includes(token)),
    ),
  );
}

function scoreMealSimilarity(items: ParsedFoodItem[], entry: MealAssistantMemoryMeal) {
  const targetTokens = tokenizeMealIdentity(items);
  const candidateTokens = tokenizeMealIdentity(entry.items);

  if (!targetTokens.length || !candidateTokens.length) {
    return 0;
  }

  const overlap = targetTokens.filter((token) => candidateTokens.includes(token)).length;
  if (!overlap) {
    return 0;
  }

  return overlap / Math.max(targetTokens.length, candidateTokens.length);
}

function findSimilarMealPattern(items: ParsedFoodItem[], entries: MealAssistantMemoryMeal[]) {
  const ranked = entries
    .map((entry) => ({
      entry,
      score: scoreMealSimilarity(items, entry),
    }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score);

  const best = ranked[0];
  return best && best.score >= 0.5 ? best : null;
}

function buildWeeklySummaryReply(context: MealAssistantContext) {
  const recentWeek = (context.recentMeals ?? []).filter((meal) => {
    const occurredAt = parseIsoTime(getRecentMealOccurredAt(meal));
    return occurredAt !== null && Date.now() - occurredAt <= 7 * 86400000;
  });

  if (!recentWeek.length) {
    return 'This week is still pretty open. Give me a couple meals and I can start calling out the pattern without turning it into a dashboard.';
  }

  const proteinForwardCount = recentWeek.filter((meal) => sumTotals(meal.items).protein >= 25).length;
  const repeatedMealCounts = recentWeek.reduce<Record<string, { title: string; count: number }>>((acc, meal) => {
    const key = normalizeText(meal.rawText ?? meal.title);
    acc[key] = {
      title: meal.rawText ?? meal.title,
      count: (acc[key]?.count ?? 0) + 1,
    };
    return acc;
  }, {});

  const repeatedMeal = Object.values(repeatedMealCounts).sort((left, right) => right.count - left.count)[0] ?? null;
  const mealTypeCounts = recentWeek.reduce<Record<string, number>>((acc, meal) => {
    acc[meal.mealType] = (acc[meal.mealType] ?? 0) + 1;
    return acc;
  }, {});
  const topMealType = Object.entries(mealTypeCounts).sort((left, right) => right[1] - left[1])[0]?.[0] ?? null;

  const intro = recentWeek.length >= 5
    ? `This week looks pretty steady so far with ${recentWeek.length} logged meals.`
    : `This week is starting to take shape with ${recentWeek.length} logged meals.`;

  if (repeatedMeal && repeatedMeal.count >= 2) {
    return `${intro} ${repeatedMeal.title} keeps showing up as one of your go-tos.`;
  }

  if (proteinForwardCount >= Math.ceil(recentWeek.length / 2)) {
    return `${intro} You’ve been leaning pretty protein-forward more often than not.`;
  }

  if (topMealType) {
    return `${intro} ${topMealType.charAt(0).toUpperCase()}${topMealType.slice(1)} has been your most consistent check-in.`;
  }

  return intro;
}

function getMealPatternSample(context: MealAssistantContext, mealType: MealAssistantState['mealType']) {
  const recentSample = (context.recentMeals ?? [])
    .filter((meal) => meal.mealType === mealType && meal.items.length > 0)
    .slice(0, 6)
    .map((meal) => sumTotals(meal.items));

  if (recentSample.length >= 3) {
    return recentSample;
  }

  const memorySample = (context.assistantMemory?.recurringMeals ?? [])
    .filter((meal) => meal.mealType === mealType && meal.items.length > 0)
    .slice(0, 6)
    .map((meal) => sumTotals(meal.items));

  return [...recentSample, ...memorySample].slice(0, 6);
}

function averageMealTotals(sample: ReturnType<typeof sumTotals>[]) {
  if (!sample.length) {
    return null;
  }

  const combined = sample.reduce(
    (acc, totals) => ({
      calories: acc.calories + totals.calories,
      protein: acc.protein + totals.protein,
      carbs: acc.carbs + totals.carbs,
      fat: acc.fat + totals.fat,
      fiber: acc.fiber + totals.fiber,
      sugar: acc.sugar + totals.sugar,
      sodium: acc.sodium + totals.sodium,
    }),
    { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0 },
  );

  return {
    calories: combined.calories / sample.length,
    protein: combined.protein / sample.length,
    carbs: combined.carbs / sample.length,
    fat: combined.fat / sample.length,
  };
}

function buildMealPatternInsight(response: MealAssistantResponse, context: MealAssistantContext) {
  const mealType = response.next_state.mealType;
  const sample = getMealPatternSample(context, mealType);

  if (sample.length < 3) {
    return null;
  }

  const average = averageMealTotals(sample);
  if (!average) {
    return null;
  }

  const { calories, protein, carbs } = response.meal.totals;
  const mealLabel = mealType === 'snack' ? 'snack' : mealType;

  // "A little" is only true for a modest gap; a meal several times the usual size gets no comment.
  if (calories > average.calories * 2.5) {
    return null;
  }

  if (carbs >= average.carbs + 12 && carbs >= average.carbs * 1.15) {
    return `That’s a little higher carb than your normal ${mealLabel}.`;
  }

  if (protein >= average.protein + 12 && protein >= average.protein * 1.2) {
    return `That’s more protein than your usual ${mealLabel}.`;
  }

  if (calories <= average.calories - 180 && calories <= average.calories * 0.75) {
    return `That’s lighter than your usual ${mealLabel}.`;
  }

  return null;
}

function buildConversationRecoveryReply(input: MealAssistantRunInput, context: MealAssistantContext) {
  const normalized = input.message.trim().toLowerCase();
  const hasActiveMeal = input.state.currentMealItems.length > 0;
  const hasDailyContext = [context.todayProtein, context.todayCalories, context.remainingProtein, context.remainingCalories, context.remainingCarbs, context.remainingFat].some(
    (value) => value !== null && value !== undefined,
  );

  if (isLikelyNonsenseInput(input.message)) {
    if (hasActiveMeal) {
      return 'I did not catch that as a meal change, so I kept the current meal the same. Send the food or correction again and I will adjust it.';
    }

    return 'I did not catch a food there. Send the meal naturally when you are ready.';
  }

  if (input.state.pendingClarification && isClarificationMetaQuestion(input.message)) {
    return buildClarificationMetaReply(input.state);
  }

  if (hasActiveMeal && /^(?:does\s+that\s+)?look(?:s)?\s+(?:good|right|ok|okay)\??$/i.test(normalized)) {
    return 'It looks ready to save if this is right. Say "save it" to log it, or send a correction and I will adjust it.';
  }

  if (/\bmedical advice\b|\bdoctor\b|\bdietitian\b|\bhealth professional\b/i.test(normalized)) {
    return 'No, these are nutrition estimates for tracking, not medical advice. For medical or diet decisions, check with a doctor or dietitian.';
  }

  if (/\b(?:what|which)\s+(?:detail|details|info|information)\b|\bwhat do you need\b|\bwhat detail do you need\b/i.test(normalized)) {
    if (input.state.pendingClarification) {
      return `I just need one detail to keep going: ${input.state.pendingClarification}`;
    }

    if (hasActiveMeal) {
      return 'For this meal, the useful details are amount, brand, or prep style. You can also just send a correction like "make it half a cup."';
    }

    return 'Usually amount, brand, or prep style helps most. You can still log it naturally and I will ask only if something truly matters.';
  }

  if (ambiguousFollowUpRegex.test(normalized) || (/\?$/.test(normalized) && /\b(?:it|that|this|those|them)\b/.test(normalized))) {
    if (!hasActiveMeal && (input.state.previousIntent || input.state.activeTopic)) {
      if (input.state.activeTopic === 'nutrition' || input.state.previousIntent === 'nutrition_guidance' || input.state.previousIntent === 'macro_question') {
        return 'We were talking about your day overall. If you mean the meal instead, send the meal or ask about this meal once it’s in front of me.';
      }

      return 'We were between the meal thread and the day-level view. If you mean the meal, send it again or ask about this meal. If you mean today, ask what you have left.';
    }

    if (!hasActiveMeal) {
      return null;
    }

    if (hasDailyContext) {
      return 'I think I lost track of whether we were editing the meal or talking about today overall. If you mean the meal, ask about this meal. If you mean today, ask what you have left.';
    }

    return 'I think I lost track of whether we were still editing the meal or starting a new question. Tell me the meal change or the macro question and I’ll stay on it.';
  }

  return null;
}

function isClarificationMetaQuestion(message: string) {
  return clarificationMetaQuestionRegex.test(message.trim().toLowerCase().replace(/[.!]+$/g, ''));
}

function buildClarificationMetaReply(state: MealAssistantState) {
  const pending = state.pendingClarification ?? state.lastAssistantQuestion ?? '';
  const contextText = `${state.currentMealText ?? ''} ${pending}`.toLowerCase();

  if (/\bomelette|omelet|hash\s*browns?|hashbrowns?\b/.test(contextText)) {
    return 'For the omelette, the main things are how many eggs, any cheese/meat/veggies, and roughly how much hashbrowns. A simple estimate like "2 eggs with cheese and a cup of hashbrowns" works.';
  }

  if (/\bcottage cheese\b/.test(contextText)) {
    return 'For cottage cheese, the most useful detail is the amount. Something like "half a cup," "1 cup," or "150 grams" is enough; brand or low-fat helps if you know it.';
  }

  if (/\bsandwich\b/.test(contextText)) {
    return 'For a sandwich, the useful details are bread, main filling, cheese or sauces, and rough size. Something like "turkey sandwich on wheat with cheese" works.';
  }

  if (/\bsalad\b/.test(contextText)) {
    return 'For a salad, the biggest helpers are protein, dressing amount, and calorie-dense toppings like cheese, nuts, or croutons. A rough bowl size is fine.';
  }

  if (/\bsmoothie\b/.test(contextText)) {
    return 'For a smoothie, the useful details are size and what went in it: fruit, milk or yogurt, protein powder, nut butter, or juice. A rough estimate is fine.';
  }

  if (/\bcereal\b/.test(contextText)) {
    return 'For cereal, the useful details are the cereal type, rough amount, and whether you had milk. Something like "Cinnamon Toast Crunch, about 2 bowls with whole milk" works.';
  }

  return `I just need enough detail to estimate it fairly: amount, main ingredients, and any calorie-heavy add-ons. ${pending}`;
}

// Ask before the parser runs only when nothing about the food is known yet ("a sandwich", "some chips").
// A named food ("pulled pork sandwich", "caesar salad", "small bag of popcorn") is logged as a reviewable estimate instead.
function buildInitialClarificationQuestion(message: string) {
  const normalized = normalizeFoodText(stripEmotionalPreface(message)).trim();
  const lead = '(?:i had |had |ate |i ate |drank |just had )?(?:a |an |one |some )?';
  const bare = (pattern: string) => new RegExp(`^${lead}(?:${pattern})$`).test(normalized);

  // A plain omelette with "some" hash browns says nothing about eggs or fillings; a named one (western, denver, cheese) does.
  if (/\bomelettes?\b|\bomelets?\b/.test(normalized)
    && /\bhash\s*browns?|hashbrowns?\b/.test(normalized)
    && !/\b\d+\s*(?:eggs?)\b/.test(normalized)
    && !/\b(?:western|denver|cheese|veggie|vegetable|ham|spinach|mushroom|bacon|sausage|greek|egg white)\b/.test(normalized)) {
    return 'For the omelette, how many eggs, any cheese/meat/veggies, and roughly how much hashbrowns?';
  }

  if (bare('(?:whole |entire )?bag')) {
    return 'What food was in the bag, and what size or ounces was the bag if you know it?';
  }
  if (bare('chips')) {
    return 'Which chips did you mean, and about how much did you have?';
  }
  if (bare('protein shake')) {
    return 'Which protein shake was it? Brand or bottle size is enough.';
  }
  if (bare('sandwich')) {
    return 'For the sandwich, what bread, meat or main filling, cheese/condiments, and rough size should I use?';
  }
  if (bare('smoothie')) {
    return 'For the smoothie, what ingredients went in it and roughly what size was it?';
  }
  if (bare('salad')) {
    return 'For the salad, what protein or toppings were in it, how much dressing, and about how big was it?';
  }
  if (bare('cereal')) {
    return 'For the cereal, what kind was it and about how much? Milk details help too if you had any.';
  }
  if (bare('bowl')) {
    return 'What kind of bowl?';
  }

  return null;
}

function buildInitialClarificationResponse(input: MealAssistantRunInput, question: string): MealAssistantResponse {
  const currentMealText = cleanOriginalFoodName(input.message);
  const clarificationDetails = buildClarificationDetails(input.message, question, input.state.pendingClarificationDetails);
  const nextState = updateConversationState({
    ...input.state,
    currentMealItems: [],
    currentMealText,
    confidenceScore: input.state.confidenceScore ?? 0.82,
    pendingClarification: question,
    pendingClarificationDetails: clarificationDetails,
    lastAssistantQuestion: question,
    saved: false,
  }, {
    intent: 'new_food_item',
    message: input.message,
    activeQuestion: question,
  });

  return {
    intent: 'new_food_item',
    action: 'unclear',
    operations: [],
    assistant_reply: question,
    contains_food_to_log: true,
    contains_quantity_update: false,
    target_item: null,
    target_item_id: null,
    target_item_index: null,
    should_mutate_pending_meal: false,
    assistant_reply_goal: 'Ask for the smallest useful food details before nutrition lookup.',
    items: [],
    corrections: [],
    should_lookup_nutrition: false,
    should_save_meal: false,
    should_ask_clarification: true,
    clarification_question: question,
    confidence: 'medium',
    meal: {
      items: [],
      totals: sumTotals([]),
      confidence_score: nextState.confidenceScore ?? 0.82,
    },
    next_state: {
      ...nextState,
      lastAssistantReply: question,
    },
  };
}

function getClarificationContextText(state: MealAssistantState) {
  return `${state.currentMealText ?? ''} ${state.pendingClarification ?? ''} ${state.lastAssistantQuestion ?? ''}`;
}

function buildOmeletteClarificationItems(message: string): ParsedFoodItem[] {
  const normalized = normalizeFoodText(message);
  if (!/\beggs?\b/.test(normalized) || !/\bhash\s*browns?|hashbrowns?\b/.test(normalized)) {
    return [];
  }

  const eggMatch = normalized.match(/\b(\d+(?:\.\d+)?)\s+eggs?\b/)
    ?? normalized.match(/\b(one|two|three|four|five|six)\s+eggs?\b/);
  const eggCount = eggMatch ? parseCount(eggMatch[1] ?? '2') : 2;
  const hasCheese = /\bcheese\b/.test(normalized);
  const hasMeat = /\b(?:ham|bacon|sausage|turkey|chorizo)\b/.test(normalized);
  const hasVeggies = /\b(?:peppers?|onions?|spinach|mushrooms?|tomatoes?|veggies?|vegetables?)\b/.test(normalized);
  const cupMatch = normalized.match(/\b(\d+(?:\.\d+)?)\s+cups?\s+(?:of\s+)?hash\s*browns?\b/)
    ?? normalized.match(/\b(a|one|two|three|half|a half)\s+cups?\s+(?:of\s+)?hash\s*browns?\b/);
  const hashBrownCups = cupMatch ? parseCount(cupMatch[1] ?? '1') : 1;
  const modifiers = [
    hasCheese ? 'cheese' : null,
    hasMeat ? 'meat' : null,
    hasVeggies ? 'veggies' : null,
  ].filter(Boolean).join(', ');
  const omeletteLabel = modifiers ? `${modifiers[0]?.toUpperCase()}${modifiers.slice(1)} omelette` : 'Omelette';
  const omeletteCalories = eggCount * 70 + (hasCheese ? 110 : 0) + (hasMeat ? 90 : 0) + (hasVeggies ? 20 : 0);
  const omeletteProtein = eggCount * 6 + (hasCheese ? 6 : 0) + (hasMeat ? 8 : 0) + (hasVeggies ? 1 : 0);
  const omeletteFat = eggCount * 5 + (hasCheese ? 8 : 0) + (hasMeat ? 6 : 0);

  return [
    makeGenericEstimate(
      {
        key: 'omelette',
        label: omeletteLabel,
        quantity: 1,
        unit: 'omelette',
        calories: omeletteCalories,
        protein: omeletteProtein,
        carbs: hasVeggies ? 3 : 1,
        fat: omeletteFat,
        sodium: 220 + (hasCheese ? 190 : 0) + (hasMeat ? 320 : 0),
        sourceName: 'Omelette common serving estimate',
        sourceType: 'GENERIC_REFERENCE',
      },
      message,
    ),
    makeGenericEstimate(
      {
        key: 'hash browns',
        label: 'Hash browns',
        quantity: hashBrownCups,
        unit: hashBrownCups === 1 ? 'cup' : 'cups',
        calories: 180 * hashBrownCups,
        protein: 2 * hashBrownCups,
        carbs: 24 * hashBrownCups,
        fat: 8 * hashBrownCups,
        fiber: 2 * hashBrownCups,
        sodium: 320 * hashBrownCups,
        sourceName: 'Hash browns common serving estimate',
        sourceType: 'GENERIC_REFERENCE',
      },
      message,
    ),
  ];
}

function buildSmoothieClarificationItems(message: string, state: MealAssistantState): ParsedFoodItem[] {
  if (!/\bsmoothie\b/i.test(getClarificationContextText(state))) {
    return [];
  }

  const normalized = normalizeFoodText(message);
  if (!/\b(?:banana|berries|blueberr(?:y|ies)|strawberr(?:y|ies)|peanut butter|milk|yogurt|protein(?: powder)?|whey|almond)\b/.test(normalized)) {
    return [];
  }

  // Named ingredients become one row each (USDA amounts), so a listed part is never also inside a
  // blended "Smoothie with ..." row, and parts like spinach or almond milk are counted as what they are.
  const split = splitHomemadeDish(
    { name: 'smoothie', brand: null, quantity: 1, unit: 'smoothie', modifiers: [], action: 'add' },
    `smoothie with ${message}`,
  );
  if (split) {
    return split.items.map((part) => {
      const estimate = part.estimate!;
      const label = part.name.charAt(0).toUpperCase() + part.name.slice(1);
      return makeGenericEstimate(
        {
          key: `smoothie ${part.name}`,
          label,
          quantity: part.quantity,
          unit: part.unit ?? 'serving',
          calories: estimate.calories,
          protein: estimate.protein,
          carbs: estimate.carbs,
          fat: estimate.fat,
          sourceName: 'Homemade smoothie ingredient estimate',
          sourceType: 'GENERIC_REFERENCE',
          notes: 'Part of your homemade smoothie.',
        },
        `${part.quantity} ${part.unit ?? ''} ${part.name}`.trim(),
      );
    });
  }

  const ounceMatch = normalized.match(/\b(\d+(?:\.\d+)?)\s*(?:oz|ounces?)\b/);
  const sizeOz = ounceMatch ? parseCount(ounceMatch[1] ?? '16') : 16;
  const hasBanana = /\bbananas?\b/.test(normalized);
  const hasBerries = /\b(?:berries|blueberr(?:y|ies)|strawberr(?:y|ies))\b/.test(normalized);
  const hasPeanutButter = /\bpeanut butter\b/.test(normalized);
  const hasProtein = /\b(?:protein(?: powder)?|whey)\b/.test(normalized);
  const hasMilk = /\bmilk\b/.test(normalized);
  const hasYogurt = /\byogurt\b/.test(normalized);
  const parts = [
    hasBanana ? 'banana' : null,
    hasBerries ? 'berries' : null,
    hasPeanutButter ? 'peanut butter' : null,
    hasProtein ? 'protein powder' : null,
    hasMilk ? 'milk' : null,
    hasYogurt ? 'yogurt' : null,
  ].filter(Boolean) as string[];

  const calories =
    (hasBanana ? 105 : 0) +
    (hasBerries ? 70 : 0) +
    (hasPeanutButter ? 95 : 0) +
    (hasProtein ? 120 : 0) +
    (hasMilk ? 100 : 0) +
    (hasYogurt ? 100 : 0) +
    Math.max(0, sizeOz - 16) * 4;
  const protein =
    (hasProtein ? 24 : 0) +
    (hasMilk ? 8 : 0) +
    (hasYogurt ? 10 : 0) +
    (hasPeanutButter ? 4 : 0) +
    (hasBanana ? 1 : 0) +
    (hasBerries ? 1 : 0);
  const carbs =
    (hasBanana ? 27 : 0) +
    (hasBerries ? 17 : 0) +
    (hasPeanutButter ? 3 : 0) +
    (hasMilk ? 12 : 0) +
    (hasYogurt ? 8 : 0) +
    (hasProtein ? 4 : 0);
  const fat =
    (hasPeanutButter ? 8 : 0) +
    (hasMilk ? 3 : 0) +
    (hasYogurt ? 2 : 0) +
    (hasProtein ? 2 : 0);

  const label = parts.length ? `Smoothie with ${joinSummaryParts(parts)}` : 'Smoothie';
  return [
    makeGenericEstimate(
      {
        key: 'smoothie',
        label,
        quantity: 1,
        unit: 'smoothie',
        calories: Math.max(180, calories),
        protein,
        carbs,
        fat,
        fiber: (hasBanana ? 3 : 0) + (hasBerries ? 4 : 0) + (hasPeanutButter ? 1 : 0),
        sugar: (hasBanana ? 14 : 0) + (hasBerries ? 10 : 0) + (hasMilk ? 12 : 0) + (hasYogurt ? 6 : 0),
        sodium: (hasProtein ? 180 : 0) + (hasMilk ? 120 : 0) + (hasYogurt ? 80 : 0),
        sourceName: 'Smoothie common serving estimate',
        sourceType: 'GENERIC_REFERENCE',
      },
      message,
    ),
  ];
}

function buildSaladClarificationItems(message: string, state: MealAssistantState): ParsedFoodItem[] {
  if (!/\bsalad\b/i.test(getClarificationContextText(state))) {
    return [];
  }

  const normalized = normalizeFoodText(message);
  if (!/\b(?:salad|chicken|caesar|croutons?|dressing|cheese|avocado|tuna|salmon|turkey)\b/.test(normalized)) {
    return [];
  }

  const hasChicken = /\bchicken\b/.test(normalized);
  const hasCaesar = /\bcaesar\b/.test(normalized);
  const hasCroutons = /\bcroutons?\b/.test(normalized);
  const hasCheese = /\bcheese|parmesan\b/.test(normalized);
  const hasAvocado = /\bavocado\b/.test(normalized);
  const isBig = /\b(?:big|large|huge)\b/.test(normalized);
  const calories =
    120 +
    (hasChicken ? 180 : 0) +
    (hasCaesar ? 170 : 0) +
    (hasCroutons ? 80 : 0) +
    (hasCheese ? 70 : 0) +
    (hasAvocado ? 120 : 0) +
    (isBig ? 80 : 0);
  const protein = (hasChicken ? 32 : 4) + (hasCheese ? 5 : 0);
  const label = [
    hasChicken ? 'Chicken' : null,
    hasCaesar ? 'Caesar' : null,
    'salad',
    hasCroutons ? 'with croutons' : null,
  ].filter(Boolean).join(' ');

  return [
    makeGenericEstimate(
      {
        key: 'salad',
        label,
        quantity: 1,
        unit: isBig ? 'large salad' : 'salad',
        calories,
        protein,
        carbs: 12 + (hasCroutons ? 14 : 0) + (hasAvocado ? 6 : 0),
        fat: 8 + (hasCaesar ? 16 : 0) + (hasCheese ? 6 : 0) + (hasAvocado ? 11 : 0),
        fiber: 4 + (hasAvocado ? 5 : 0),
        sodium: 360 + (hasCaesar ? 380 : 0) + (hasCroutons ? 120 : 0),
        sourceName: 'Salad common serving estimate',
        sourceType: 'GENERIC_REFERENCE',
      },
      message,
    ),
  ];
}

function buildSandwichClarificationItems(message: string, state: MealAssistantState): ParsedFoodItem[] {
  if (!/\bsandwich\b/i.test(getClarificationContextText(state))) {
    return [];
  }

  const normalized = normalizeFoodText(message);
  if (!/\b(?:sandwich|turkey|ham|chicken|tuna|wheat|white|sourdough|cheese|mayo|mustard)\b/.test(normalized)) {
    return [];
  }

  const proteinLabel = normalized.match(/\b(turkey|ham|chicken|tuna|egg)\b/)?.[1] ?? 'deli';
  const breadLabel = normalized.match(/\b(wheat|white|sourdough|rye)\b/)?.[1] ?? null;
  const hasCheese = /\bcheese\b/.test(normalized);
  const hasMayo = /\bmayo|mayonnaise\b/.test(normalized);
  const hasMustard = /\bmustard\b/.test(normalized);
  const calories =
    220 +
    (proteinLabel === 'turkey' ? 110 : proteinLabel === 'chicken' ? 150 : proteinLabel === 'tuna' ? 180 : 130) +
    (hasCheese ? 90 : 0) +
    (hasMayo ? 100 : 0);
  const protein = (proteinLabel === 'turkey' ? 24 : proteinLabel === 'chicken' ? 28 : proteinLabel === 'tuna' ? 25 : 18) + (hasCheese ? 6 : 0);
  const label = [
    `${proteinLabel[0]?.toUpperCase()}${proteinLabel.slice(1)} sandwich`,
    breadLabel ? `on ${breadLabel}` : null,
    hasCheese ? 'with cheese' : null,
    hasMayo ? 'and mayo' : hasMustard ? 'with mustard' : null,
  ].filter(Boolean).join(' ');

  return [
    makeGenericEstimate(
      {
        key: 'sandwich',
        label,
        quantity: 1,
        unit: 'sandwich',
        calories,
        protein,
        carbs: 38,
        fat: 8 + (hasCheese ? 7 : 0) + (hasMayo ? 11 : 0),
        fiber: breadLabel === 'wheat' ? 5 : 2,
        sugar: 5,
        sodium: 720 + (hasCheese ? 180 : 0) + (hasMayo ? 80 : 0),
        sourceName: 'Sandwich common serving estimate',
        sourceType: 'GENERIC_REFERENCE',
      },
      message,
    ),
  ];
}

function buildCerealClarificationItems(message: string, state: MealAssistantState): ParsedFoodItem[] {
  if (!/\bcereal\b/i.test(getClarificationContextText(state))) {
    return [];
  }

  const normalized = normalizeFoodText(message);
  if (!/\b(?:cereal|cinnamon toast crunch|cheerios|frosted flakes|raisin bran|granola|bowls?|cups?|milk)\b/.test(normalized)) {
    return [];
  }

  const quantityMatch = normalized.match(/\b(\d+(?:\.\d+)?|\.\d+|one|two|three|four|five|half|a half)\s+(?:bowls?|cups?)\b/);
  const quantity = quantityMatch ? parseCount(quantityMatch[1] ?? '1') : 1;
  const isCinnamonToastCrunch = /\bcinnamon toast crunch\b/.test(normalized) || /\bcinnamon\b/.test(normalized);
  const hasWholeMilk = /\bwhole milk\b/.test(normalized);
  const hasMilk = hasWholeMilk || /\bmilk\b/.test(normalized);
  const cerealCalories = isCinnamonToastCrunch ? 170 : 140;
  const cerealProtein = isCinnamonToastCrunch ? 2 : 4;
  const label = isCinnamonToastCrunch ? 'Cinnamon Toast Crunch cereal' : 'Cereal';
  const items = [
    makeGenericEstimate(
      {
        key: 'cereal',
        label,
        quantity,
        unit: quantity === 1 ? 'bowl' : 'bowls',
        calories: cerealCalories * quantity,
        protein: cerealProtein * quantity,
        carbs: (isCinnamonToastCrunch ? 33 : 28) * quantity,
        fat: (isCinnamonToastCrunch ? 4 : 2) * quantity,
        fiber: quantity * 2,
        sugar: (isCinnamonToastCrunch ? 12 : 6) * quantity,
        sodium: (isCinnamonToastCrunch ? 230 : 180) * quantity,
        sourceName: `${label} common serving estimate`,
        sourceType: 'GENERIC_REFERENCE',
      },
      message,
    ),
  ];

  if (hasMilk) {
    items.push(makeCerealMilkItem(message, quantity));
  }

  return items;
}

function buildStructuredClarificationAnswerItems(message: string, state: MealAssistantState): ParsedFoodItem[] {
  return [
    ...buildOmeletteClarificationItems(message),
    ...buildSmoothieClarificationItems(message, state),
    ...buildSaladClarificationItems(message, state),
    ...buildSandwichClarificationItems(message, state),
    ...buildCerealClarificationItems(message, state),
  ];
}

function buildCompanionInsight(args: { response: MealAssistantResponse; input: MealAssistantRunInput; context: MealAssistantContext }) {
  const { response, input, context } = args;
  const normalized = input.message.trim().toLowerCase();
  const remainingProtein = getRemainingProtein(context);
  const remainingCalories = getRemainingCalories(context);

  if (['recommendation_request', 'correction', 'quantity_change', 'remove_item', 'complaint_repair'].includes(response.intent)) {
    return null;
  }

  if (response.should_ask_clarification || response.next_state.saved || weeklySummaryRegex.test(normalized)) {
    return null;
  }

  if (!response.meal.items.length) {
    return null;
  }

  if (['new_food_item', 'add_to_current_meal', 'clarification_answer'].includes(response.intent)) {
    const patternInsight = buildMealPatternInsight(response, context);
    if (patternInsight) {
      return patternInsight;
    }
  }

  const yesterdayMatch = findSimilarMealPattern(
    response.meal.items,
    (context.recentMeals ?? []).filter((meal) => isYesterday(getRecentMealOccurredAt(meal), context.timeZone)),
  );

  if (yesterdayMatch && response.intent !== 'repeat_meal' && !repeatCueRegex.test(normalized)) {
    return `That’s pretty close to yesterday’s ${yesterdayMatch.entry.mealType}`;
  }

  const usualMatch = findSimilarMealPattern(
    response.meal.items,
    getMemoryEntries(context).filter((entry) => entry.source !== 'recent'),
  );

  if (usualMatch && response.intent === 'new_food_item' && !repeatCueRegex.test(normalized)) {
    return `That’s close to one of your usual ${usualMatch.entry.mealType} picks`;
  }

  if (remainingProtein !== null && remainingProtein >= 40 && response.meal.totals.protein < 20) {
    return 'Still light on protein for today, so a protein-heavy add-on would fit well later.';
  }

  if (response.next_state.mealType === 'dinner' && remainingCalories !== null && remainingCalories >= 200 && response.meal.totals.calories <= 750) {
    return 'You’ve still got room for a snack tonight';
  }

  return null;
}

function finalizeResponse(response: MealAssistantResponse, input: MealAssistantRunInput, context: MealAssistantContext) {
  const insight = buildCompanionInsight({ response, input, context });

  if (!insight || normalizeText(response.assistant_reply).includes(normalizeText(insight))) {
    return response;
  }

  const combinedReply = postProcessAssistantReply(
    `${response.assistant_reply.replace(/[.!?]+$/, '')}. ${insight}`,
    response.next_state,
    input.message,
  );

  return {
    ...response,
    assistant_reply: combinedReply,
    next_state: {
      ...response.next_state,
      lastAssistantReply: combinedReply,
    },
  };
}

function parseIsoTime(value: string | null | undefined) {
  if (!value) {
    return null;
  }

  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

/** A meal's `date` is already the person's calendar day at midnight UTC. Any other time is placed on their clock. */
function isYesterday(value: string | null | undefined, timeZone: string | null | undefined) {
  const timestamp = parseIsoTime(value);
  if (!value || timestamp === null) {
    return false;
  }

  const isCalendarDay = /^\d{4}-\d{2}-\d{2}(?:T00:00:00(?:\.000)?Z)?$/.test(value);
  const mealDay = isCalendarDay ? value.slice(0, 10) : calendarDayInTimeZone(new Date(timestamp), timeZone ?? null);
  const today = calendarDayInTimeZone(new Date(), timeZone ?? null);
  return Date.parse(today) - Date.parse(mealDay) === 86400000;
}

function extractMealTypeHint(message: string) {
  const match = message.match(mealTypeHintRegex)?.[1]?.toLowerCase();
  if (match === 'breakfast' || match === 'lunch' || match === 'dinner' || match === 'snack') {
    return match;
  }

  return null;
}

function buildMemoryTarget(message: string) {
  return message
    .toLowerCase()
    .replace(/^(?:and|also|plus|with)\s+/i, '')
    .replace(/\b(?:same as usual|my usual|the usual)\b/gi, ' ')
    .replace(/\b(?:same|usual|repeat|again|yesterday|last time|last meal|last|log|use|for|please|my|meal)\b/gi, ' ')
    .replace(mealTypeHintRegex, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildMemorySearchText(entry: MemoryEntry) {
  return normalizeText([
    entry.title,
    entry.rawText ?? '',
    ...entry.items.map((item) => item.food_name),
    ...entry.items.map((item) => item.source_name ?? ''),
  ].join(' '));
}

function getEntrySortTimestamp(entry: MemoryEntry) {
  return parseIsoTime(entry.lastUsedAt) ?? parseIsoTime(entry.createdAt) ?? 0;
}

function scoreMemoryEntry(entry: MemoryEntry, options: { targetText: string; mealTypeHint: string | null; preferFavorite: boolean; requireYesterday: boolean; timeZone?: string | null }) {
  if (!entry.items.length) {
    return Number.NEGATIVE_INFINITY;
  }

  if (options.requireYesterday && !isYesterday(entry.date ?? entry.createdAt, options.timeZone)) {
    return Number.NEGATIVE_INFINITY;
  }

  const searchText = buildMemorySearchText(entry);
  const targetTokens = tokenizeText(options.targetText);
  const phrase = normalizeText(options.targetText);
  const mealTypeMatches = options.mealTypeHint ? entry.mealType === options.mealTypeHint : false;

  let score = 0;

  if (options.preferFavorite && entry.source === 'favorite') {
    score += 6;
  }

  if (options.requireYesterday && isYesterday(entry.date ?? entry.createdAt, options.timeZone)) {
    score += 8;
  }

  if (mealTypeMatches) {
    score += 3;
  }

  if (targetTokens.length) {
    const overlap = targetTokens.filter((token) => searchText.includes(token)).length;
    if (!overlap) {
      return Number.NEGATIVE_INFINITY;
    }

    score += overlap * 2.5;

    if (phrase && (searchText.includes(phrase) || phrase.includes(searchText))) {
      score += 8;
    }
  } else {
    score += entry.source === 'recent' ? 1 : 0;
  }

  score += getEntrySortTimestamp(entry) / 1_000_000_000_000;
  return score;
}

function findMatchingMemoryMeal(input: MealAssistantRunInput, context: MealAssistantContext): MemoryMatch | null {
  const normalized = input.message.trim().toLowerCase();
  const entries = getMemoryEntries(context);

  if (!entries.length || !repeatCueRegex.test(normalized)) {
    return null;
  }

  const mealTypeHint = extractMealTypeHint(input.message) ?? null;
  const appendToCurrentMeal = input.state.currentMealItems.length > 0 && continuationRegex.test(normalized);
  const requireYesterday = repeatYesterdayRegex.test(normalized);
  const preferFavorite = usualRegex.test(normalized) || /\bmy usual\b/i.test(normalized);
  const targetText = buildMemoryTarget(input.message);

  const ranked = entries
    .map((entry) => ({
      entry,
      score: scoreMemoryEntry(entry, {
        targetText,
        mealTypeHint,
        preferFavorite,
        requireYesterday,
        timeZone: context.timeZone,
      }),
    }))
    .filter((entry) => Number.isFinite(entry.score))
    .sort((a, b) => b.score - a.score);

  const best = ranked[0];
  if (!best) {
    return null;
  }

  const minimumScore = targetText ? 3 : requireYesterday ? 6 : preferFavorite ? 4 : 2;
  if (best.score < minimumScore) {
    return null;
  }

  return {
    candidate: best.entry,
    mode: requireYesterday ? 'yesterday' : best.entry.source === 'favorite' || best.entry.source === 'memory' || preferFavorite ? 'usual' : 'recent',
    appendToCurrentMeal,
  };
}

function getCurrentMealRepeatItems(message: string, state: MealAssistantState) {
  const normalized = message.trim().toLowerCase();
  const savedItems = state.pendingMeal?.status === 'saved' && state.pendingMeal.items.length
    ? state.pendingMeal.items
    : state.currentMealItems;
  const hasSavedMeal = state.saved || state.pendingMeal?.status === 'saved';
  if (!hasSavedMeal || !savedItems.length || !repeatCueRegex.test(normalized) || repeatYesterdayRegex.test(normalized)) {
    return null;
  }

  const target = buildMemoryTarget(message);
  if (target) {
    const targetTokens = tokenizeText(target);
    const currentText = normalizeText([
      state.currentMealText ?? '',
      state.pendingMeal?.displayTitle ?? '',
      ...savedItems.map((item) => item.food_name),
      ...savedItems.map((item) => item.source_name ?? ''),
    ].join(' '));

    if (targetTokens.length && !targetTokens.some((token) => currentText.includes(token))) {
      return null;
    }
  }

  return cloneParsedItems(savedItems);
}

function buildMemoryLoadReply(match: MemoryMatch, message: string) {
  const reference = buildMemoryReference(match.candidate);
  const seed = `${message}:${match.candidate.id}:${match.mode}:${match.appendToCurrentMeal ? 'append' : 'replace'}`;

  if (match.appendToCurrentMeal) {
    if (match.mode === 'usual') {
      return choosePhrase(seed, [`Added your usual ${reference}`, `Added that usual ${reference}`]);
    }

    if (match.mode === 'yesterday') {
      return choosePhrase(seed, [`Added yesterday's ${reference}`, `Pulled in yesterday's ${reference}`]);
    }

    return choosePhrase(seed, [`Added ${reference} again`, `Brought ${reference} back in`]);
  }

  if (match.mode === 'usual') {
    return choosePhrase(seed, [`Using your usual ${reference}`, `I've got your usual ${reference}`]);
  }

  if (match.mode === 'yesterday') {
    return choosePhrase(seed, [`I pulled in yesterday's ${reference}`, `Using yesterday's ${reference}`]);
  }

  return choosePhrase(seed, [`I loaded ${reference} again`, `Pulled back ${reference}`]);
}

function findYesterdayMemoryEntry(context: MealAssistantContext, mealTypeHint?: string | null) {
  const recentEntries = (context.recentMeals ?? [])
    .filter((entry) => entry.items.length > 0 && isYesterday(getRecentMealOccurredAt(entry), context.timeZone))
    .filter((entry) => !mealTypeHint || entry.mealType === mealTypeHint)
    .sort((left, right) => (parseIsoTime(getRecentMealOccurredAt(right)) ?? 0) - (parseIsoTime(getRecentMealOccurredAt(left)) ?? 0));

  return recentEntries[0] ?? null;
}

function findRepeatMealEntry(context: MealAssistantContext, mealTypeHint?: string | null) {
  const yesterdayEntry = findYesterdayMemoryEntry(context, mealTypeHint);
  if (yesterdayEntry) {
    return yesterdayEntry;
  }

  const recentEntries = (context.recentMeals ?? [])
    .filter((entry) => entry.items.length > 0)
    .filter((entry) => !mealTypeHint || entry.mealType === mealTypeHint)
    .sort((left, right) => (parseIsoTime(getRecentMealOccurredAt(right)) ?? 0) - (parseIsoTime(getRecentMealOccurredAt(left)) ?? 0));

  return recentEntries[0] ?? null;
}

function buildCasualReply(message: string, state: MealAssistantState) {
  const normalized = stripEmotionalPreface(message).toLowerCase();
  const hasActiveMeal = state.currentMealItems.length > 0;

  if (hasFoodAfterConversationalLeadIn(message)) {
    return null;
  }

  if (/how(?:'|’)??s your day|how are you/.test(normalized)) {
    return hasActiveMeal
      ? choosePhrase(normalized, [
          'Doing good, I’m still with this meal if you want to keep going.',
          'I’m good, and I still have this meal in front of me if you want to keep building it.',
          'Doing alright. I can keep working on this meal, or you can send the next food.',
        ])
      : choosePhrase(normalized, [
          'Doing good. What did you eat?',
          'I’m good, ready when you are. What’d you have?',
          'I’m here and ready. What did you eat?',
        ]);
  }

  if (nothingYetRegex.test(normalized)) {
    return hasActiveMeal
      ? 'No problem, I still have this meal here if you want to adjust it later.'
      : 'No worries. Send the first meal whenever you are ready.';
  }

  if (/\b(?:barely ate|barely eaten|didn'?t eat much|haven'?t eaten much)\b/i.test(normalized)) {
    return hasActiveMeal
      ? 'No worries, I still have this meal here. Send anything else you remember and I will add it.'
      : 'No worries. Send whatever you did have, even if it was just a small thing.';
  }

  if (alreadySentFoodRegex.test(normalized)) {
    return hasActiveMeal
      ? 'You did - I have the meal here now. Tell me what to change or save it when it looks right.'
      : 'You did. I missed that turn, so send the food one more time and I will log it instead of treating this as a meal.';
  }

  if (negatedSaveRegex.test(normalized)) {
    if (!hasActiveMeal) {
      return 'No problem - there is no active meal to finish yet.';
    }

    return /\blog\b/i.test(normalized)
      ? 'Got it - I will keep this meal open and wait for your next change.'
      : 'No problem - I will leave this meal open so you can keep editing it.';
  }

  if (isSaveReviewQuestion(normalized)) {
    return hasActiveMeal
      ? 'If the meal looks right, you can save it. I still have it open for edits.'
      : 'There is not a meal ready yet. Send what you ate first, then I can save it.';
  }

  if (negativeFeedbackRegex.test(normalized)) {
    return hasActiveMeal
      ? `You're right to flag it. I currently have ${buildMealTextFromItems(state.currentMealItems)}. What should I change?`
      : 'You are right to flag it. Send the food again in your own words and I will keep the logging simple.';
  }

  if (confusionComplaintRegex.test(normalized)) {
    return hasActiveMeal
      ? 'You are right to flag it. I still have the meal open, so tell me what should change and I will fix the item instead of starting over.'
      : 'You are right to flag it. Send the food again in your own words and I will keep the logging simple.';
  }

  if (jokeRequestRegex.test(normalized)) {
    return hasActiveMeal
      ? choosePhrase(normalized, [
          'I’m better at calories than stand-up, but I’m still holding this meal if you want to keep going.',
          'Best joke I’ve got is that sauces count less than people think. I’ve still got this meal if you want to keep going.',
          'My jokes are mid, but the meal is still here. Want to keep going?',
        ])
      : choosePhrase(normalized, [
          'I’m better at logging than stand-up, so give me a meal and I’ll do my best work.',
          'My nutrition jokes are pretty average, but I can absolutely log your food. What’d you have?',
          'I’ll spare you the bad joke and help with the meal instead. What did you eat?',
        ]);
  }

  if (laughRegex.test(normalized)) {
    return hasActiveMeal
      ? choosePhrase(normalized, ['😂 fair, what else went with it?', '😂 alright, what else did you eat?', '😂 got you, anything else in this meal?'])
      : choosePhrase(normalized, ['😂 alright, what did you have?', '😂 fair, what’d you eat?', '😂 okay, send the meal whenever you want.']);
  }

  if (appreciationRegex.test(normalized)) {
    return hasActiveMeal
      ? choosePhrase(normalized, ['Anytime. Want to add anything else to this meal?', 'Of course. Want to keep building this one?', 'Yep, I’ve got you. Anything else for this meal?'])
      : choosePhrase(normalized, ['Anytime. Send the meal whenever you’re ready.', 'Of course. What did you have?', 'Yep, anytime. What are we logging?']);
  }

  if (frustrationRegex.test(normalized) && !/\b(?:no|actually|i meant|instead|make that|update that to|it was|that was)\b/i.test(normalized)) {
    return hasActiveMeal
      ? choosePhrase(normalized, ['No worries, I can fix it. Tell me what needs to change.', 'All good, we can clean it up. What should I change?', 'No stress, I’ve got the meal. Tell me what to fix.'])
      : choosePhrase(normalized, ['No worries, start with what you had and I’ll keep it simple.', 'All good. Just send the meal naturally and I’ll handle it.', 'No stress. Tell me what you ate and we’ll sort it out.']);
  }

  if (greetingRegex.test(normalized)) {
    return hasActiveMeal ? 'Hey, I’m with you. Want to keep going on this meal?' : choosePhrase(normalized, ['Hey, what did you eat?', 'Hey, what are we logging?', 'I’m here. What’d you have?']);
  }

  if (casualRegex.test(normalized)) {
    return hasActiveMeal
      ? buildContextualContinuityReply(state)
      : choosePhrase(normalized, ['All good. What did you eat?', 'Yep, send the meal whenever you’re ready.']);
  }

  if (offTopicRegex.test(normalized) && !hasStrongFoodSignal(normalized)) {
    return hasActiveMeal
      ? choosePhrase(normalized, ['I’m still holding this meal if you want to keep going.', 'I can keep working on this meal, or you can send the next food.', 'I’ve still got this meal here if you want to keep building it.'])
      : choosePhrase(normalized, ['I’m here for the food side. What did you eat?', 'I can help most on the nutrition side. What’d you have?', 'I’m best at the food part. What are we logging?']);
  }

  return null;
}

function scaleMealAtIndex(items: ParsedFoodItem[], index: number, factor: number) {
  return items.map((item, i) => i === index ? scalePortion(item, factor) : item);
}

const portionWordRegex = /\b(?:plate|playe|plat|portion|serving|helping)s?\b/;
const newFoodCueRegex = /\b(?:also|plus|added|had a|had some|ate a|ate some|and a|and some|with|instead)\b/;

/**
 * "It was a pretty big plate" after logging a meal: the person is resizing what's logged, not adding a
 * food. Returns how much bigger, and which item they mean (null means the whole plate). Short messages
 * only, with no number and no new food in them, so "a big mac" or "also large fries" never land here.
 */
// "core power" then "the elite one", or "premier protein" then "the chocolate shake": the answer names
// a version of the branded item just logged, not a new food.
const variantRefinementPattern = /^(?:no,?\s+|oh,?\s+)?(?:(?:it was|it's|its|i meant|i had|i got|make it|actually)\s+)?the\s+([a-z0-9' &-]{2,40}?)(?:\s+(?:one|kind|version|flavor|flavour))?\s*[.!]?$/i;

export function findVariantRefinement(message: string, items: ParsedFoodItem[]): { query: string; brand: string; targetIndex: number; words: string[] } | null {
  const match = message.trim().match(variantRefinementPattern);
  if (!match || !items.length) return null;
  const targetIndex = items.length - 1;
  const target = items[targetIndex]!;
  const brands = detectBrands(target.food_name);
  if (!brands.length) return null;
  // The product line ("Core Power") rather than its parent company ("Fairlife").
  const brand = brands[brands.length - 1]!.canonical;
  const brandWords = new Set(normalizeBrandText(brand).trim().split(' '));
  const refinement = normalizeBrandText(match[1]!).trim().split(' ').filter((word) => word && !brandWords.has(word));
  // "the same one", "the usual", "the large one" are handled elsewhere (repeat, size changes).
  if (!refinement.length || refinement.every((word) => /^(?:same|usual|other|one|big|bigger|small|smaller|large|medium|regular|whole|rest|first|second|last|normal)$/.test(word))) return null;
  return { query: `${brand} ${refinement.join(' ')}`, brand, targetIndex, words: refinement };
}

function findPortionSizeUpCue(message: string, items: ParsedFoodItem[]): { factor: number; targetIndex: number | null } | null {
  const normalized = stripEmotionalPreface(message).toLowerCase().trim();
  if (!normalized || normalized.split(/\s+/).length > 10 || /\d/.test(normalized) || newFoodCueRegex.test(normalized)) return null;
  // "it wasn't a big plate" denies the size, so leave the meal alone.
  if (/\b(?:not|wasn'?t|isn'?t|weren'?t|never|no|nothing|hardly)\b|n't\b/.test(normalized)) return null;
  const strong = sizeUpRegex.test(normalized);
  const moderate = !strong && moderateSizeUpRegex.test(normalized);
  if (!strong && !moderate) return null;
  if (!portionWordRegex.test(normalized) && !mealDescriptorReferenceRegex.test(normalized)) return null;
  const words = new Set(normalizeText(normalized).split(' '));
  let targetIndex: number | null = null;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const nameTokens = normalizeText(items[index]?.food_name ?? '').split(' ').filter((token) => token.length >= 4);
    if (nameTokens.some((token) => words.has(token) || words.has(`${token}s`))) {
      targetIndex = index;
      break;
    }
  }
  return { factor: strong ? 1.5 : 1.3, targetIndex };
}

function scaleItemForPortionCue(item: ParsedFoodItem, factor: number): ParsedFoodItem {
  return {
    ...scalePortion(item, factor),
    notes: [item.notes, `Sized up about ${Math.round((factor - 1) * 100)}% for a bigger portion.`].filter(Boolean).join(' '),
  };
}

function findContextualItemIndex(message: string, items: ParsedFoodItem[]) {
  const normalizedMessage = normalizeText(message);

  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (!item) {
      continue;
    }

    if (normalizedMessage.includes(normalizeText(item.food_name))) {
      return index;
    }

    if (buildItemTargetHints(item).some((hint) => normalizedMessage.includes(hint))) {
      return index;
    }
  }

  return items.length ? items.length - 1 : -1;
}

function buildMealDescriptorReply(input: MealAssistantRunInput, context: MealAssistantContext): MealAssistantResponse | null {
  if (!input.state.currentMealItems.length) {
    return null;
  }

  const normalized = input.message.trim().toLowerCase();
  const targetIndex = findContextualItemIndex(input.message, input.state.currentMealItems);
  if (targetIndex < 0) {
    return null;
  }

  const currentItems = cloneParsedItems(input.state.currentMealItems);
  const targetItem = currentItems[targetIndex];
  if (!targetItem) {
    return null;
  }

  const strongSizeUp = sizeUpRegex.test(normalized);
  const moderateSizeUp = !strongSizeUp && moderateSizeUpRegex.test(normalized);
  const sizeUp = (strongSizeUp || moderateSizeUp)
    && (mealDescriptorReferenceRegex.test(normalized) || /\b(?:plate|playe|plat|portion|serving|helping)s?\b/.test(normalized));
  if (sizeUp || (sizeDownRegex.test(normalized) && mealDescriptorReferenceRegex.test(normalized))) {
    // A big plate is about a third more; huge or massive is about half again.
    const factor = !sizeUp ? 0.85 : strongSizeUp ? 1.5 : 1.3;
    const nextItems = scaleMealAtIndex(currentItems, targetIndex, factor);
    const nextState: MealAssistantState = {
      ...input.state,
      currentMealItems: nextItems,
      currentMealText: buildMealTextFromItems(nextItems),
      confidenceScore: getConfidenceScore(nextItems),
      saved: false,
      pendingClarification: null,
      lastAssistantQuestion: null,
    };

    const reply = sizeUp
      ? choosePhrase(`${normalized}:${targetItem.food_name}`, [
          `Got you, I’ll lean bigger on ${targetItem.food_name}.`,
          `Okay, I bumped ${targetItem.food_name} up a bit.`,
          `Makes sense, I’m treating ${targetItem.food_name} as a larger serving.`,
        ])
      : choosePhrase(`${normalized}:${targetItem.food_name}`, [
          `Got it, I’ll keep ${targetItem.food_name} a little lighter.`,
          `Okay, I trimmed ${targetItem.food_name} down a bit.`,
          `Makes sense, I’m leaning smaller on ${targetItem.food_name}.`,
        ]);

    return buildDirectResponse({
      intent: 'correction',
      assistantReply: reply,
      nextState,
      message: input.message,
    });
  }

  if (healthyCueRegex.test(normalized) && mealDescriptorReferenceRegex.test(normalized)) {
    const totals = sumTotals(currentItems);
    const proteinLeft = getRemainingProtein(context);
    const reply = totals.protein >= 25
      ? choosePhrase(`${normalized}:${totals.protein}`, [
          'Yeah, that looks pretty balanced overall, especially with the protein.',
          'Honestly, that looks fairly solid, especially on the protein side.',
        ])
      : proteinLeft !== null && proteinLeft > 0
        ? 'Yeah, that sounds pretty balanced. You could still use a little more protein later.'
        : 'Yeah, that sounds pretty balanced overall.';

    return buildDirectResponse({
      intent: 'casual_message',
      assistantReply: reply,
      nextState: {
        ...input.state,
        currentMealItems: currentItems,
        currentMealText: input.state.currentMealText ?? buildMealTextFromItems(currentItems),
        confidenceScore: input.state.confidenceScore ?? getConfidenceScore(currentItems),
      },
      message: input.message,
    });
  }

  return null;
}

function subtractNutrition(item: ParsedFoodItem, values: Partial<Pick<ParsedFoodItem, 'calories' | 'protein' | 'carbs' | 'fat' | 'fiber' | 'sugar' | 'sodium'>>) {
  return {
    ...item,
    calories: Number(Math.max(0, item.calories - (values.calories ?? 0)).toFixed(1)),
    protein: Number(Math.max(0, item.protein - (values.protein ?? 0)).toFixed(1)),
    carbs: Number(Math.max(0, item.carbs - (values.carbs ?? 0)).toFixed(1)),
    fat: Number(Math.max(0, item.fat - (values.fat ?? 0)).toFixed(1)),
    fiber: Number(Math.max(0, item.fiber - (values.fiber ?? 0)).toFixed(1)),
    sugar: Number(Math.max(0, item.sugar - (values.sugar ?? 0)).toFixed(1)),
    sodium: Number(Math.max(0, item.sodium - (values.sodium ?? 0)).toFixed(1)),
  };
}

function regularizeChipotleChicken(item: ParsedFoodItem) {
  const nextName = /\bdouble chicken\b/i.test(item.food_name)
    ? item.food_name.replace(/\bdouble chicken\b/gi, 'chicken')
    : item.food_name.replace(/\bextra chicken\b/gi, 'chicken');
  const adjusted = subtractNutrition(item, {
    calories: 180,
    protein: 32,
    fat: 7,
    sodium: 310,
  });

  return {
    ...adjusted,
    food_name: nextName === item.food_name ? item.food_name : nextName,
    notes: [item.notes, 'Adjusted from double chicken to regular chicken.'].filter(Boolean).join(' '),
    original_user_text: item.original_user_text ?? item.food_name,
  };
}

function doubleChipotleChicken(item: ParsedFoodItem) {
  if (/\bdouble chicken\b/i.test(item.food_name)) {
    return item;
  }

  const nextName = /\bchicken\b/i.test(item.food_name)
    ? item.food_name.replace(/\bchicken\b/i, 'double chicken')
    : `${item.food_name}, double chicken`;

  return {
    ...item,
    food_name: nextName,
    calories: Number((item.calories + 180).toFixed(1)),
    protein: Number((item.protein + 32).toFixed(1)),
    fat: Number((item.fat + 7).toFixed(1)),
    sodium: Number((item.sodium + 310).toFixed(1)),
    notes: [item.notes, 'Adjusted from regular chicken to double chicken.'].filter(Boolean).join(' '),
    original_user_text: item.original_user_text ?? item.food_name,
  };
}

function removeChipotleCheese(item: ParsedFoodItem) {
  const nextName = item.food_name
    .replace(/\s*,?\s*cheese\b/gi, '')
    .replace(/\bwith\s*,?\s*/i, 'with ')
    .replace(/\bwith\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  const adjusted = subtractNutrition(item, {
    calories: 110,
    protein: 6,
    carbs: 1,
    fat: 8,
    sodium: 190,
  });

  return {
    ...adjusted,
    food_name: nextName || item.food_name,
    notes: [item.notes, 'Removed cheese from the Chipotle bowl estimate.'].filter(Boolean).join(' '),
    original_user_text: item.original_user_text ?? item.food_name,
  };
}

function buildChipotleChipsGuacItem(message: string) {
  return makeGenericEstimate(
    {
      key: 'chipotle chips with guacamole',
      label: 'Chipotle chips with guacamole',
      quantity: 1,
      unit: 'order',
      ...recipeEstimate('chipotle chips with guacamole', 1),
      sourceName: 'Chipotle chips and guacamole estimate',
    },
    message,
  );
}

function extractAddCommandFoodText(message: string) {
  const normalized = getNormalizedMutationClause(message);
  const match =
    normalized.match(/^(?:i\s+also\s+had|and\s+i\s+had|also\s+add|throw\s+in|also\s+had|also\s+ate|also\s+drank)\s+(.+)$/i)
    ?? normalized.match(/^(?:also\s+)?add\s+(.+)$/i)
    ?? normalized.match(/^(?:and|plus|with)\s+(.+)$/i);
  const foodText = match
    ? cleanMealMutationFoodText(match[1] ?? '').replace(/\bguac\b/gi, 'guacamole')
    : null;

  if (!foodText || !hasStrongFoodSignal(foodText) || isNonFoodDialogueMessage(foodText)) {
    return null;
  }

  return foodText;
}

function parseReplacementCorrection(message: string) {
  const normalized = stripEmotionalPreface(message)
    .toLowerCase()
    .replace(/,/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const match =
    normalized.match(/^no\s+(.+?)\s+not\s+(.+)$/i)
    ?? normalized.match(/^i meant\s+(.+?)\s+not\s+(.+)$/i)
    ?? normalized.match(/^not\s+(.+?)\s+(?:it was|i meant|instead)\s+(.+)$/i);

  if (!match) {
    return null;
  }

  const replacement = cleanMealMutationFoodText(match[1] ?? '');
  const rejected = cleanMealMutationFoodText(match[2] ?? '');

  if (!replacement || !rejected || !hasStrongFoodSignal(replacement)) {
    return null;
  }

  return { replacement, rejected };
}


const correctionCuePrefix = /^(?:(?:oh|oops|sorry|no|nope|nah|wait|actually|well|i meant|it was|that was|they were|it's|its|it is|that's|thats)\s+)+(?:(?:the|a|an)\s+)?/i;

/** "actually it was brown rice" -> "brown rice", "no i meant the oat milk" -> "oat milk". */
function stripCorrectionCue(text: string) {
  return text.replace(correctionCuePrefix, '').trim();
}

function parseSwapReplacement(message: string) {
  const normalized = stripEmotionalPreface(message)
    .toLowerCase()
    .replace(/,/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const match =
    normalized.match(/^(?:swap|replace)\s+(?:the\s+)?(.+?)\s+(?:for|with|to)\s+(.+)$/i)
    ?? normalized.match(/^instead\s+of\s+(.+?)\s+(?:make it|use|do|add|log)?\s*(.+)$/i);

  if (!match) {
    return null;
  }

  const target = cleanMealMutationFoodText(match[1] ?? '').replace(/\bfries\b/gi, 'fry');
  const replacement = cleanMealMutationFoodText(match[2] ?? '').replace(/\bguac\b/gi, 'guacamole');

  if (!target || !replacement || !hasStrongFoodSignal(target) || !hasStrongFoodSignal(replacement)) {
    return null;
  }

  return { target, replacement };
}

function parseCorrectionFoodReplacement(message: string) {
  const normalized = stripEmotionalPreface(message)
    .toLowerCase()
    .replace(/,/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const hasCorrectionCue = /^(?:it was|that was|actually|i meant|no|nah|nvm|nevermind|never mind)\b/.test(normalized)
    || /\b(?:i meant|instead)$/i.test(normalized);
  if (!hasCorrectionCue) {
    return null;
  }

  const quantityPattern = '\\d+(?:\\.\\d+)?|\\.\\d+|a half|half|three quarters?|a quarter(?! pounder)|quarter(?! pounder)|a|an|one|two|three|four|five|six|seven|eight|nine|ten';
  const cleaned = normalized
    .replace(/\s+(?:i meant|instead)$/i, '')
    .replace(/^(?:okay|ok|well|yeah|yep|alright|so)\s+/i, '')
    .trim();
  const match = cleaned.match(new RegExp(`^(?:(?:it was|that was|actually|i meant|no|nah|nvm|nevermind|never mind)\\s+)*(?:actually\\s+)?(${quantityPattern})\\s+(.+)$`, 'i'));
  const cueOnlyMatch = cleaned.match(/^(?:(?:it was|that was|actually|i meant|no|nah|nvm|nevermind|never mind)\s+)+(?:the\s+)?(.+)$/i);

  if (!match && !cueOnlyMatch) {
    return null;
  }

  const rawFoodText = match ? (match[2] ?? '') : (cueOnlyMatch?.[1] ?? '');
  if (!match && /^i\s+(?:had|ate|drank)\b/i.test(rawFoodText)) {
    return null;
  }

  const quantity = match ? parseCount(match[1] ?? '1') : 1;
  const foodText = cleanMealMutationFoodText(rawFoodText);
  if (!foodText || !hasStrongFoodSignal(foodText)) {
    return null;
  }

  const unit = /\brice cakes?\b/i.test(foodText)
    ? quantity === 1 ? 'cake' : 'cakes'
    : normalizeQuantityUnit(parseLeadingServingFood(`${quantity} ${foodText}`)?.unit) ?? null;

  return {
    foodText,
    quantity,
    unit,
    // "oops i meant brown rice" says no amount: the amount already logged carries over.
    statedAmount: Boolean(match) && !/^(?:a|an)$/i.test(match?.[1] ?? ''),
  };
}

function itemGrams(item: ParsedFoodItem) {
  const grams = Number(item.normalizedGrams ?? 0);
  if (grams > 0) return grams;
  const basis = item.nutrition_basis;
  if (basis?.provider_weight_grams && basis.scale_factor > 0) return basis.provider_weight_grams * basis.scale_factor;
  const perUnit: Record<string, number> = { g: 1, gram: 1, grams: 1, oz: 28.35, ounce: 28.35, ounces: 28.35, lb: 453.6, lbs: 453.6, kg: 1000 };
  const unitGrams = perUnit[(item.unit ?? '').trim().toLowerCase()];
  return unitGrams && item.quantity > 0 ? unitGrams * item.quantity : null;
}

/**
 * A swap names a different food, not a different amount ("4 oz of chicken breast" then "sorry,
 * baked salmon" is 4 oz of salmon). When the person didn't say a new amount, the replacement is
 * rescaled to the weight already logged. A replacement that isn't the food they named ("brown
 * rice" -> puffed brown rice cereal) can't keep a Verified or Matched label.
 */
/** Whether the person said an amount for this food: digits, or words like "two tuna steaks" and "half a cup". */
function statesAmount(text: string) {
  // "Tomato soup, a whole can" had kept the one cup logged before it.
  return /\d/.test(text) || /\b(?:an?|the|one)\s+(?:(?:whole|full|entire|big|small|large)\s+)?(?:can|bowl|plate|bottle|bag|box|pack|package|packet|glass|mug|carton|container)\b/i.test(text) || deterministicParse(text).some((ir) => Boolean(ir.amount || ir.fraction || (ir.count && ir.count.value !== 1)));
}

function matchSwapAmount(items: ParsedFoodItem[], target: ParsedFoodItem, foodText: string, statedAmount: boolean): ParsedFoodItem[] {
  if (items.length !== 1) return items;
  let item = items[0]!;
  // "Large" after a medium fries is a new amount, so the old weight goes.
  if (/\b(?:small|medium|large|xl|extra large|king size|family size|party size|venti|grande|tall|footlong)\b/i.test(foodText)) return items;
  const verdict = checkIdentity({ query: foodText, recordName: item.food_name }).verdict;
  if (verdict === 'conflict' && (item.confidence_label === 'Verified' || item.confidence_label === 'Matched')) {
    item = {
      ...item,
      confidence_label: 'Needs Review',
      review_status: 'required',
      is_trusted: false,
      notes: [item.notes, `This may not be the ${foodText} you meant. Check it before saving.`].filter(Boolean).join(' '),
    };
  }
  const targetGrams = itemGrams(target);
  const itemGramsNow = itemGrams(item);
  // "a cup of strawberries" -> "blueberries": a cup is a cup, and each food has its own weight per cup.
  const sameMeasure = (item.unit ?? '').trim().toLowerCase() === (target.unit ?? '').trim().toLowerCase()
    && Math.abs(Number(item.quantity) - Number(target.quantity)) < 0.01
    && !/^(?:g|grams?|oz|ounces?|lbs?|kg)$/i.test((item.unit ?? '').trim());
  const targetTrusted = target.confidence_label === 'Verified' || target.confidence_label === 'Matched';
  // "Hot dog" -> "hot dog with bun" is the same food with more on it, so one of it weighs more than the plain one did.
  const newWords = usdaFoodWords(item.food_name);
  const oldWords = usdaFoodWords(target.food_name);
  const oneOfIt = usdaFoodWords(target.unit ?? '');
  const addedTo = oneOfIt.length > 0 && oneOfIt.every(word => oldWords.includes(word)) && oldWords.every(word => newWords.includes(word))
    && newWords.length > oldWords.length && Number(item.quantity) === Number(target.quantity)
    && Boolean(itemGramsNow && targetGrams && itemGramsNow > targetGrams);
  if (addedTo) return [item];
  if (!statedAmount && !sameMeasure && targetGrams && itemGramsNow && Math.abs(itemGramsNow - targetGrams) / targetGrams > 0.15) {
    const factor = targetGrams / itemGramsNow;
    const r1 = (value: number | null | undefined) => Math.round((value ?? 0) * factor * 10) / 10;
    item = {
      ...item,
      quantity: target.quantity,
      unit: target.unit,
      calories: Math.round(item.calories * factor),
      protein: r1(item.protein),
      carbs: r1(item.carbs),
      fat: r1(item.fat),
      fiber: r1(item.fiber),
      sugar: r1(item.sugar),
      sodium: Math.round((item.sodium ?? 0) * factor),
      normalizedGrams: Math.round(targetGrams),
      normalizedOunces: Math.round((targetGrams / 28.35) * 100) / 100,
      nutrition_basis: item.nutrition_basis ? { ...item.nutrition_basis, scale_factor: item.nutrition_basis.scale_factor * factor } : item.nutrition_basis,
      notes: [item.notes, `Kept the amount you logged (${formatDisplayQuantity(target.quantity)} ${target.unit}).`].filter(Boolean).join(' '),
      // The weight came from an estimate, so the rescaled amount is one too.
      ...(!targetTrusted && (item.confidence_label === 'Verified' || item.confidence_label === 'Matched') ? { confidence_label: 'Estimated' as const, is_trusted: false } : {}),
    };
  } else if (!statedAmount && targetGrams && !itemGramsNow && (item.confidence_label === 'Verified' || item.confidence_label === 'Matched')) {
    // The replacement came back in a unit we can't weigh ("1 cup" of salmon for 4 oz of chicken),
    // so its amount is a guess, not the one the person logged.
    item = {
      ...item,
      confidence_label: 'Estimated',
      is_trusted: false,
      notes: [item.notes, `Check the amount: you logged ${formatDisplayQuantity(target.quantity)} ${target.unit} before.`].filter(Boolean).join(' '),
    };
  }
  return [item];
}

async function resolveFoodTextForMealMutation(args: {
  foodText: string;
  state: MealAssistantState;
  resolveItemNutrition: NutritionResolver;
  action: MealAssistantItem['action'];
  quantity?: number;
  unit?: string | null;
}) {
  const candyItem = buildCandyServingEstimate(
    {
      name: args.foodText,
      brand: null,
      quantity: args.quantity ?? 1,
      unit: args.unit ?? null,
      modifiers: [],
      action: args.action,
    },
    args.foodText,
  );
  if (candyItem) {
    return [candyItem];
  }

  const hasTrustedSignal = /\b(?:chipotle|taco\s*bell|tacobell|mcdonald'?s?|mc\s*donalds?|chick\s*fil\s*a|starbucks|subway|wendy'?s|burger\s*king|burgerking|panda express|domino'?s?|dominos|pizza hut|raising canes?|canes|popeyes|panera|dunkin|kfc|five guys|jersey mikes?|quest|david|fairlife|core power|premier protein|quaker|daisy|oikos|chobani|kodiak|doritos|goldfish)\b/i.test(args.foodText);
  const trustedEstimate = hasTrustedSignal ? getTrustedCatalogEstimate(args.foodText, args.state.mealType) : null;
  if (trustedEstimate?.items.length) {
    return trustedEstimate.items;
  }

  const knownItems = /\bapple slices\b/i.test(args.foodText) ? [] : detectKnownFoodEstimates(args.foodText);
  if (knownItems.length) {
    return knownItems.map((item) => {
      const nextQuantity = args.quantity && args.quantity > 0 ? args.quantity : item.quantity;
      const scaled = scaleParsedItems([item], nextQuantity)[0] ?? item;
      return {
        ...scaled,
        unit: args.unit ?? scaled.unit,
      };
    });
  }

  return resolveAssistantItems(
    [
      {
        name: args.foodText,
        brand: null,
        quantity: args.quantity ?? 1,
        unit: args.unit ?? null,
        modifiers: [],
        action: args.action,
      },
    ],
    args.state.mealType,
    args.resolveItemNutrition,
    args.foodText,
  );
}

// "a protein bar" -> "it was quest cookies and cream" names the bar's brand and flavor, not a new
// kind of food: carry the target's kind word so the brand's bar is found instead of a free estimate.
function withTargetKind(foodText: string, target: ParsedFoodItem) {
  const kind = target.food_name.toLowerCase().match(/\b(bar|shake|chips|yogurt)s?$/)?.[1];
  if (!kind || new RegExp(`\\b${kind}s?\\b`, 'i').test(foodText)) return foodText;
  return `${foodText} ${kind}`;
}

function preserveFrySizeCorrectionLabel(items: ParsedFoodItem[], message: string, targetItem: ParsedFoodItem | null) {
  if (!targetItem || !/\bfr(?:y|ies)\b/i.test(targetItem.food_name) || !/\bmedium\b/i.test(message) || !/\blarge\b/i.test(message)) {
    return items;
  }

  return items.map((item) => /\bfr(?:y|ies)\b/i.test(item.food_name) ? { ...item, food_name: 'Medium Fry' } : item);
}

type SubwayServingLength = 'six-inch' | 'footlong';

function parseSubwayLengthCorrection(message: string): SubwayServingLength | null {
  const normalized = normalizeFoodText(stripEmotionalPreface(message));
  const hasCorrectionCue = /^(?:no|nah|actually|i meant|it was|that was|make it|make that|change it|change that|update it|update that)\b/.test(normalized);

  if (!hasCorrectionCue) {
    return null;
  }

  if (/\bfoot\s*long\b|\bfootlong\b/.test(normalized)) {
    return 'footlong';
  }

  if (/\b6\s*(?:inch|in)\b|\bsix\s*(?:inch|in)\b/.test(normalized)) {
    return 'six-inch';
  }

  return null;
}

function subwayServingLengthForItem(item: ParsedFoodItem): SubwayServingLength {
  const text = normalizeFoodText(`${item.food_name} ${item.unit}`);
  return /\bfoot\s*long\b|\bfootlong\b/.test(text) ? 'footlong' : 'six-inch';
}

function isSubwaySandwichItem(item: ParsedFoodItem) {
  const text = normalizeFoodText(`${item.food_name} ${item.source_name ?? ''} ${item.unit}`);
  return /\bsubway\b/.test(text) && /\b(?:sub|sandwich|meatball|bmt|club|turkey|footlong|inch)\b/.test(text);
}

function roundNutrition(value: number) {
  return Number(value.toFixed(1));
}

function renameSubwayServing(foodName: string, target: SubwayServingLength) {
  const label = target === 'footlong' ? 'Footlong' : '6-Inch';
  let nextName = foodName
    .replace(/\bfoot\s*long\b/gi, label)
    .replace(/\bfootlong\b/gi, label)
    .replace(/\b6\s*(?:inch|in)\b/gi, label)
    .replace(/\bsix\s*(?:inch|in)\b/gi, label);

  if (!new RegExp(`\\b${target === 'footlong' ? 'footlong' : '6 inch|6-inch'}\\b`, 'i').test(normalizeFoodText(nextName))) {
    nextName = /^subway,?\s+/i.test(nextName)
      ? nextName.replace(/^subway,?\s+/i, `SUBWAY, ${label} `)
      : `${label} ${nextName}`;
  }

  return nextName.replace(/\s+/g, ' ').trim();
}

function applySubwayLengthCorrection(items: ParsedFoodItem[], target: SubwayServingLength) {
  const targetIndex = items.findIndex(isSubwaySandwichItem);
  if (targetIndex < 0) {
    return null;
  }

  const currentItem = items[targetIndex];
  if (!currentItem) {
    return null;
  }

  const currentLength = subwayServingLengthForItem(currentItem);
  if (currentLength === target) {
    return items;
  }

  const currentMultiplier = currentLength === 'footlong' ? 2 : 1;
  const targetMultiplier = target === 'footlong' ? 2 : 1;
  const factor = targetMultiplier / currentMultiplier;
  const nextItem: ParsedFoodItem = {
    ...currentItem,
    food_name: renameSubwayServing(currentItem.food_name, target),
    quantity: 1,
    unit: target === 'footlong' ? 'footlong' : '6-inch sub',
    calories: roundNutrition(currentItem.calories * factor),
    protein: roundNutrition(currentItem.protein * factor),
    carbs: roundNutrition(currentItem.carbs * factor),
    fat: roundNutrition(currentItem.fat * factor),
    fiber: roundNutrition(currentItem.fiber * factor),
    sugar: roundNutrition(currentItem.sugar * factor),
    sodium: roundNutrition(currentItem.sodium * factor),
    notes: [currentItem.notes, `Adjusted serving from ${currentLength} to ${target}.`].filter(Boolean).join(' '),
  };

  return [
    ...items.slice(0, targetIndex),
    nextItem,
    ...items.slice(targetIndex + 1),
  ];
}

/**
 * "it was a premier protein" (brand reveal) or "it was fried" (cooking method) after an item is logged.
 * The item is looked up again as the named product or preparation. When no database record fits,
 * the old numbers can't stay Verified or Matched: the item is flagged for review (brand) or the
 * cooking fat is estimated on top (fried, breaded), labeled Estimated.
 */
async function buildFoodIdentityFollowUpReply(
  input: MealAssistantRunInput,
  currentItems: ParsedFoodItem[],
  resolveItemNutrition: NutritionResolver,
): Promise<MealAssistantResponse | null> {
  const index = currentItems.length - 1;
  const target = currentItems[index];
  if (!target) return null;
  // The person's own words for the item ("a chocolate protein shake") keep details the record name drops.
  const spoken = (target.userTextSpan ?? (currentItems.length === 1 ? target.original_user_text : null) ?? '').trim();
  const baseName = spoken && spoken.split(/\s+/).length <= 6 && !/\d/.test(spoken) ? spoken.replace(/^(?:a|an|the|some)\s+/i, '') : target.food_name;
  const reveal = parseBrandReveal(input.message, `${target.food_name} ${baseName}`);
  const prep = reveal ? null : parsePrepCorrection(input.message);
  if (!reveal && !prep) return null;

  const query = reveal
    ? `${reveal.brand} ${baseName.replace(new RegExp(`\\b(?:${reveal.brand.split(/\s+/).join('|')})\\b`, 'gi'), ' ').replace(/\s+/g, ' ').trim()}`.trim()
    : withPrep(baseName, prep!);
  let lookedUp: ParsedMealResponse | null = null;
  try {
    lookedUp = await resolveItemNutrition({
      item: { name: query, brand: reveal?.brand ?? null, quantity: target.quantity, unit: target.unit ?? null, modifiers: [], action: 'replace' },
      mealType: input.state.mealType,
    });
  } catch {
    lookedUp = null;
  }
  const record = lookedUp?.items.length === 1 && !lookedUp.needs_clarification ? lookedUp.items[0]! : null;
  const identity = record ? checkIdentity({ query, recordName: record.food_name }).verdict : null;
  const brandOk = !reveal || (record ? detectBrands(`${record.food_name} ${record.source_name ?? ''}`).some((entry) => entry.canonical === reveal.brand) : false);
  const prepOk = !prep || (record ? new RegExp(`\\b${prep.split(' ').pop()}`, 'i').test(record.food_name) || !fatAddingPrep.test(prep) : false);
  const usable = record && !hasImpossibleMacros(record) && (identity === 'exact' || identity === 'compatible') && brandOk && prepOk;

  let replacement: ParsedFoodItem;
  let reply: string;
  if (usable) {
    replacement = { ...record, userTextSpan: target.userTextSpan ?? record.userTextSpan, original_user_text: target.original_user_text ?? record.original_user_text };
    reply = `Got it, I switched that to ${record.food_name} (${Math.round(record.calories)} calories).${record.confidence_label === 'Needs Review' ? ' Check the flavor or size before saving.' : ''}`;
  } else if (prep && fatAddingPrep.test(prep)) {
    // No record for the fried version: keep the food and add typical frying fat and breading.
    const grams = itemGrams(target) || 120;
    const addedFat = Math.round(grams * 0.1 * 10) / 10;
    const addedCarbs = /\b(?:breaded|battered|chicken fried|crispy)\b/.test(prep) || /\b(?:chicken|fish|shrimp|pork)\b/i.test(target.food_name) ? Math.round(grams * 0.08 * 10) / 10 : 0;
    replacement = {
      ...target,
      food_name: withPrep(target.food_name, prep),
      calories: Math.round(target.calories + addedFat * 9 + addedCarbs * 4),
      fat: Math.round((target.fat + addedFat) * 10) / 10,
      carbs: Math.round((target.carbs + addedCarbs) * 10) / 10,
      confidence_label: 'Estimated',
      is_trusted: false,
      source_type: 'AI_ESTIMATE',
      match_type: 'generic_estimate',
      review_status: 'recommended',
      notes: [target.notes, `You said it was ${prep}: added about ${Math.round(addedFat)} g of frying fat${addedCarbs ? ' and breading' : ''}. Adjust if it was different.`].filter(Boolean).join(' '),
    };
    reply = `Got it, ${prep}. I added the frying fat${addedCarbs ? ' and breading' : ''}, so that's about ${Math.round(replacement.calories)} calories now (estimated).`;
  } else {
    replacement = {
      ...target,
      confidence_label: 'Needs Review',
      review_status: 'required',
      is_trusted: false,
      notes: [target.notes, `You said "${input.message.trim()}". Pick the exact ${reveal ? 'product' : 'version'} before saving.`].filter(Boolean).join(' '),
    };
    reply = reveal
      ? `I couldn't find that exact ${reveal.brand} product in the database. Tap "Not right?" on it to pick it before saving.`
      : `I couldn't find a ${prep} version in the database, so check the numbers before saving.`;
  }

  const nextItems = currentItems.map((item, position) => (position === index ? replacement : item));
  const baseState: MealAssistantState = {
    ...input.state,
    currentMealItems: nextItems,
    currentMealText: buildMealTextFromItems(nextItems),
    userCorrections: [...input.state.userCorrections, input.message],
    confidenceScore: getConfidenceScore(nextItems),
    pendingClarification: null,
    pendingClarificationDetails: null,
    lastAssistantQuestion: null,
    saved: false,
  };
  const nextState = createReadyPendingMeal({ state: baseState, items: nextItems, rawText: baseState.currentMealText, replace: true });
  return buildDirectResponse({ intent: 'correction', assistantReply: reply, nextState, message: input.message });
}

/** "make that 2", "i had 2 of those actually", "double it": only the count changes, on the same item. */
function buildCountOnlyCorrectionReply(input: MealAssistantRunInput, currentItems: ParsedFoodItem[]): MealAssistantResponse | null {
  const { state, message } = input;
  const question = 'Which food should I change?';
  const answering = state.activeQuestion === question && state.previousIntent === 'meal_review';
  const fraction = mealFraction(message);
  const namedEdit = parseNamedCountCorrection(message);
  const direct = fraction ? { factor: fraction } : namedEdit ? { count: namedEdit.count } : parsePortionCorrection(message);
  const correction = direct ?? (answering ? parsePortionCorrection(state.previousUserMessage ?? '') : null);
  if (!correction) return null;

  const named = namedEdit?.target ?? (direct && 'add' in direct ? direct.target : null);
  // "i only ate half" with several foods: ask which one rather than guess from the last addition.
  const unscopedFraction = Boolean(direct && 'factor' in direct && direct.factor < 1 && currentItems.length > 1);
  const previous = state.previousUserMessage ?? '';
  const added = previous.match(/^(?:(?:wait|actually|also|please)[, ]+)*add\s+(?:(?:a|an|one|two|three|four|five|six|\d+)\s+)?([^,;+]+)$/i)?.[1];
  const focus = added && !/\b(?:and|with|plus)\b/i.test(added) ? added : null;
  const remembered = state.countFocus;
  const sameRevision = direct && state.previousIntent === 'quantity_change' && remembered
    && state.pendingMeal?.id === remembered.mealId && state.pendingMeal.version === remembered.version
    && currentItems[remembered.index]?.food_name === remembered.name;
  const lastSelection = !remembered && state.previousIntent === 'quantity_change' && !parseCountOnlyCorrection(previous) ? previous : null;
  const target = (direct ? named ?? focus ?? lastSelection : message)?.trim().replace(/^the\s+/i, '');
  const words = normalizeText(target ?? '').split(' ').filter(word => word.length >= 3);
  const matches = currentItems.flatMap((item, index) => {
    if (!target) return [];
    const hints = buildItemTargetHints(item);
    const hits = words.filter(word => hints.some(hint => countCorrectionWordMatches(word, hint, Boolean(namedEdit?.explicit)))).length;
    // Allow an extra flavor word in a prior branded addition.
    return (namedEdit ? hits > 0 && hits === words.length
      : findNamedServingTargets(target, [item]).length || (hits && hits === words.length) || (direct && hits >= 2))
      ? [index] : [];
  });
  const ordinal = target?.match(/^(first|second|third|last)(?: one)?[.!]?$/i)?.[1].toLowerCase();
  const position = ordinal === 'last' ? currentItems.length - 1 : ['first', 'second', 'third'].indexOf(ordinal ?? '');
  const uniqueMatch = matches.length === 1 ? matches[0] : -1;
  const index = unscopedFraction ? -1 : named ? uniqueMatch : sameRevision && remembered ? remembered.index
    : direct && currentItems.length === 1 ? 0 : position >= 0 ? position : uniqueMatch;
  const loggedItem = currentItems[index];
  if (!loggedItem) {
    if (namedEdit?.explicit) {
      const question = 'Which item and amount should I change?';
      const reply = buildDirectResponse({
        intent: 'meal_review',
        assistantReply: `${question} I kept ${currentItems.map(item => item.food_name).join(', ')} as logged.`,
        nextState: state,
        message,
        activeQuestion: question,
      });
      return { ...reply, should_ask_clarification: true, clarification_question: question };
    }
    if (namedEdit || (named && !matches.length)) return null;
    if (!direct && /^(?:add|remove|save|discard|start|cancel|instead|actually|change|delete|no|never mind)\b/i.test(message)) return null;
    const reply = buildDirectResponse({
      intent: 'meal_review',
      assistantReply: question + ' ' + currentItems.map(item => item.food_name).join(', ') + '?',
      nextState: state,
      message: direct ? message : state.previousUserMessage!,
      activeQuestion: question,
    });
    return { ...reply, should_ask_clarification: true, clarification_question: reply.assistant_reply };
  }
  const lastUserText = [...(input.conversationHistory ?? [])].reverse().find((entry) => entry.role === 'user' && entry.text.trim() !== input.message.trim())?.text ?? null;
  const targetItem = currentItems.length > 1 || loggedItem.userTextSpan || loggedItem.original_user_text || !lastUserText ? loggedItem : { ...loggedItem, original_user_text: lastUserText };
  // With one food logged, the earlier messages are about it: "a 6 piece" then "two of those".
  const itemContext = currentItems.length === 1 ? [state.currentMealText, previous, lastUserText].filter(Boolean).join(' ') : '';
  const updated = namedEdit?.pack
    ? replaceCountedMenuSize(targetItem, namedEdit.count, message)
    : applyCountCorrection(targetItem, correction, itemContext);
  if (!updated && namedEdit?.pack) {
    const question = 'Which menu size did you have?';
    const reply = buildDirectResponse({
      intent: 'meal_review',
      assistantReply: `I kept ${loggedItem.food_name} at ${loggedItem.quantity}. I couldn't verify that ${namedEdit.count}-count size. ${question}`,
      nextState: state,
      message,
      activeQuestion: question,
    });
    return { ...reply, should_ask_clarification: true, clarification_question: question };
  }
  if (!updated) return null;
  const nextItems = currentItems.map((item, position) => (position === index ? updated : item));
  const nextState: MealAssistantState = {
    ...input.state,
    activeQuestion: null,
    currentMealItems: nextItems,
    userCorrections: [...input.state.userCorrections, direct ? message : [state.previousUserMessage, message].join(' ')],
    currentMealText: buildMealTextFromItems(nextItems),
    confidenceScore: getConfidenceScore(nextItems),
    saved: false,
    pendingClarification: null,
    lastAssistantQuestion: null,
  };
  const result = buildDirectResponse({
    intent: 'quantity_change',
    assistantReply: 'factor' in correction
      ? `${correction.factor === 2 ? 'Doubled' : correction.factor === 3 ? 'Tripled' : 'Updated'} that to ${formatParsedItemLabel(updated)}. About ${Math.round(sumTotals(nextItems).calories)} calories total.`
      : [
        `Updated that to ${formatParsedItemLabel(updated)}. About ${Math.round(sumTotals(nextItems).calories)} calories total.`,
        `Got it, ${formatParsedItemLabel(updated)} now. That's about ${Math.round(sumTotals(nextItems).calories)} calories.`,
        `Changed it to ${formatParsedItemLabel(updated)}, about ${Math.round(sumTotals(nextItems).calories)} calories total.`,
      ].find((reply) => !(input.state.lastAssistantReply ?? '').startsWith(reply.split(' ').slice(0, 2).join(' '))) ?? `Updated that to ${formatParsedItemLabel(updated)}.`,
    nextState,
    message: input.message,
  });
  const pending = result.next_state.pendingMeal;
  if (pending && currentItems.length > 1) {
    result.next_state.countFocus = { mealId: pending.id, version: pending.version, index, name: updated.food_name };
  }
  return result;
}

/** Fluid ounces per drink size word (Starbucks hot sizes; venti iced is 24, scaled conservatively). */
const drinkSizeOunces: Record<string, number> = { short: 8, tall: 12, grande: 16, venti: 20, trenta: 30 };

function resizeWithoutRecord(item: ParsedFoodItem, size: string, message: string): ParsedFoodItem | null {
  const current = Object.keys(drinkSizeOunces).find((word) => new RegExp(`\\b${word}\\b`, 'i').test(`${item.food_name} ${item.unit}`));
  const target = drinkSizeOunces[size];
  if (current && target && current !== size) {
    const factor = target / drinkSizeOunces[current]!;
    const r1 = (value: number | null | undefined) => Math.round((value ?? 0) * factor * 10) / 10;
    return {
      ...item,
      food_name: withSize(item.food_name, size),
      unit: new RegExp(`\\b${current}\\b`, 'i').test(item.unit) ? size : item.unit,
      // 16 fl oz becomes 20 fl oz; a count ("1 grande") stays a count.
      quantity: /^(?:fl ?oz|fluid ounces?|oz|ounces?|ml|g|grams?)$/i.test(item.unit.trim()) ? Math.round(item.quantity * factor * 100) / 100 : item.quantity,
      calories: Math.round(item.calories * factor),
      protein: r1(item.protein),
      carbs: r1(item.carbs),
      fat: r1(item.fat),
      fiber: r1(item.fiber),
      sugar: r1(item.sugar),
      sodium: Math.round((item.sodium ?? 0) * factor),
      normalizedGrams: typeof item.normalizedGrams === 'number' ? Math.round(item.normalizedGrams * factor) : item.normalizedGrams,
      nutrition_basis: item.nutrition_basis ? { ...item.nutrition_basis, scale_factor: item.nutrition_basis.scale_factor * factor } : item.nutrition_basis,
      confidence_label: 'Estimated',
      is_trusted: false,
      review_status: 'recommended',
      notes: [item.notes, `Scaled from ${current} (${drinkSizeOunces[current]} oz) to ${size} (${target} oz).`].filter(Boolean).join(' '),
    };
  }
  // Only a sized product ("McDonald's medium fries") is wrong at the old size. An unsized plate
  // ("it was large" about a dinner) is left to the portion handlers.
  if (!/\b(?:kids?|mini|small|medium|regular|large|extra large|xl|short|tall|grande|venti|trenta)\b/i.test(`${item.food_name} ${item.unit}`)) return null;
  return {
    ...item,
    confidence_label: 'Needs Review',
    review_status: 'required',
    is_trusted: false,
    notes: [item.notes, `You said "${message.trim()}". The ${withSize('', size).trim()} size wasn't found, so check these numbers before saving.`].filter(Boolean).join(' '),
  };
}

/** "large fries" then "it was a small actually": only the size changes, on the same item. */
async function buildSizeOnlyCorrectionReply(
  input: MealAssistantRunInput,
  currentItems: ParsedFoodItem[],
  targetIndex: number,
  resolveItemNutrition: NutritionResolver,
): Promise<MealAssistantResponse | null> {
  const correctedSize = parseSizeOnlyCorrection(input.message);
  const index = targetIndex >= 0 ? targetIndex : currentItems.length - 1;
  const targetItem = currentItems[index];
  if (!correctedSize || !targetItem) return null;
  const resizedText = withSize(targetItem.food_name, correctedSize);
  const sizeWord = withSize('', correctedSize).trim().split(' ')[0]!;
  const namesSize = (item: ParsedFoodItem) => new RegExp(`\\b${sizeWord}\\b`, 'i').test(`${item.food_name} ${item.unit}`);
  // A chain item resized through the same local menu rows the first message used ("McDonald's
  // medium fries" -> small fries), before any search that could name a generic record after the size.
  const menuRows = targetItem.source_type === 'OFFICIAL_RESTAURANT' || targetItem.provider_used === 'menu-estimate'
    ? detectKnownFoodEstimatesWithTrustedRestaurantFallback(resizedText, input.state.mealType)
    : [];
  const menuRow = menuRows.length === 1 && (menuRows[0]!.source_type === 'OFFICIAL_RESTAURANT' || menuRows[0]!.provider_used === 'menu-estimate') && namesSize(menuRows[0]!) ? menuRows[0]! : null;
  const macchiato = targetItem.confidence_label === 'Estimated' && /^(?:starbucks )?(?:(?:tall|grande|venti) )?caramel macchiato(?: (?:tall|grande|venti))?$/i.test(targetItem.food_name)
    && /^(tall|grande|venti)$/.test(sizeWord) && targetItem.quantity === 1
    ? measuredItem(sizeWord + ' caramel macchiato') : null;
  const replacementItems = macchiato ? [macchiato] : menuRow ? [menuRow] : await resolveFoodTextForMealMutation({
    foodText: resizedText,
    state: input.state,
    resolveItemNutrition,
    action: 'replace',
  });
  const replacement = replacementItems.length === 1 ? replacementItems[0]! : null;
  // Only a record that carries the new size; otherwise the usual correction path handles it.
  // The same calories at a different size is the old record renamed, not a record for the new size.
  // A guess for a coffee size ("Venti caramel macchiato", AI estimate) is not a record either: the
  // logged drink scaled by its ounces is the better estimate.
  // The record must be the same item at the new size: "Toasted Gingerbread Cream" is not "Vanilla Sweet Cream Cold Brew".
  const itemWords = (name: string) => name.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/['’]/g, '')
    .split(/[^a-z]+/).filter(word => word && !/^(?:short|tall|grande|venti|trenta|small|medium|large|kids?|regular|size|starbucks|mcdonalds|wendys|kfc|taco|bell|the|a|of|order|fl|oz)$/.test(word));
  const stem = (word: string) => word.replace(/ies$/, 'y').replace(/(?:es|s)$/, '');
  const sameItem = (record: ParsedFoodItem) => itemWords(targetItem.food_name).every(word => itemWords(record.food_name).some(each => stem(each) === stem(word)));
  const carriesSize = replacement && replacement.calories > 0 && namesSize(replacement) && sameItem(replacement)
    && Math.round(replacement.calories) !== Math.round(targetItem.calories)
    && !(replacement.used_ai_fallback && replacement.source_type === 'AI_ESTIMATE' && sizeWord in drinkSizeOunces);
  // No record for the new size. The logged size is no longer what the person had, so it can't stay
  // Verified or Matched: drink sizes scale by their ounces (Estimated), anything else is flagged.
  const resized = carriesSize ? replacement : resizeWithoutRecord(targetItem, correctedSize, input.message);
  if (!resized) return null;
  const nextItems = currentItems.map((item, position) => (position === index ? resized : item));
  const nextState: MealAssistantState = {
    ...input.state,
    currentMealItems: nextItems,
    userCorrections: [...input.state.userCorrections, input.message],
    currentMealText: buildMealTextFromItems(nextItems),
    confidenceScore: getConfidenceScore(nextItems),
    saved: false,
    pendingClarification: null,
    lastAssistantQuestion: null,
  };
  return buildDirectResponse({
    intent: 'correction',
    assistantReply: carriesSize
      ? `Got it, I changed that to ${formatParsedItemLabel(resized)}. About ${Math.round(sumTotals(nextItems).calories)} calories total.`
      : resized.confidence_label === 'Estimated'
        ? `Got it, ${withSize('', correctedSize).trim()}. I scaled it by size, so that's about ${Math.round(sumTotals(nextItems).calories)} calories total (estimated).`
        : `I couldn't find the ${withSize('', correctedSize).trim()} size in the database. Check the numbers on it before saving.`,
    nextState,
    message: input.message,
  });
}

function buildCountChangeResponse(message: string, state: MealAssistantState, items: ParsedFoodItem[], updated: ParsedFoodItem): MealAssistantResponse {
  return buildDirectResponse({
    intent: 'quantity_change',
    assistantReply: `Updated that to ${formatParsedItemLabel(updated)}. About ${Math.round(sumTotals(items).calories)} calories total.`,
    nextState: {
      ...state,
      activeQuestion: null,
      currentMealItems: items,
      userCorrections: [...state.userCorrections, message],
      currentMealText: buildMealTextFromItems(items),
      confidenceScore: getConfidenceScore(items),
      saved: false,
      pendingClarification: null,
      lastAssistantQuestion: null,
    },
    message,
  });
}

function buildRemovalReply(removal: Removal, message: string, state: MealAssistantState): MealAssistantResponse {
  if (removal.kind === 'reply') {
    return buildDirectResponse({ intent: 'correction', assistantReply: removal.reply, nextState: state, message });
  }
  const items = cloneParsedItems(state.currentMealItems);
  const reduced = removal.kind === 'reduce' ? scaleSelectedItemToServing(items[removal.index]!, removal.quantity, items[removal.index]!.unit ?? null) : null;
  if (removal.kind === 'reduce' && !reduced) {
    return buildDirectResponse({
      intent: 'correction',
      assistantReply: `I couldn't change the amount of ${items[removal.index]!.food_name}. Set it on the card instead.`,
      nextState: state,
      message,
    });
  }
  const nextItems = removal.kind === 'reduce'
    ? items.map((item, index) => (index === removal.index ? reduced! : item))
    : items.filter((_, index) => !removal.indexes.includes(index));
  const calories = Math.round(sumTotals(nextItems).calories);
  const removedNames = removal.kind === 'remove' ? removal.indexes.map((index) => items[index]!.food_name).join(' and ') : '';
  const assistantReply = reduced
    ? `Changed ${reduced.food_name} to ${formatDisplayQuantity(removal.kind === 'reduce' ? removal.quantity : 1)}. About ${calories} calories total.`
    : nextItems.length ? `Removed ${removedNames}. About ${calories} calories total.` : `Removed ${removedNames}. That was the last food.`;
  return buildDirectResponse({
    intent: reduced ? 'quantity_change' : 'remove_item',
    assistantReply,
    nextState: {
      ...state,
      currentMealItems: nextItems,
      userCorrections: [...state.userCorrections, message],
      currentMealText: nextItems.length ? buildMealTextFromItems(nextItems) : null,
      confidenceScore: nextItems.length ? getConfidenceScore(nextItems) : 0.82,
      saved: false,
      lastAssistantQuestion: null,
    },
    message,
  });
}

async function buildAdaptiveMealMutationReply(
  input: MealAssistantRunInput,
  resolveItemNutrition: NutritionResolver,
  saveMeal: SaveExecutor = defaultSaveMeal,
): Promise<MealAssistantResponse | null> {
  if (!input.state.currentMealItems.length || input.state.saved) {
    return null;
  }

  const normalized = stripEmotionalPreface(input.message).toLowerCase();
  const currentItems = cloneParsedItems(input.state.currentMealItems);

  if (/\b(?:remove|clear|delete)\s+(?:everything|all|the whole meal|this meal)\b/i.test(normalized)) {
    const nextState: MealAssistantState = {
      ...input.state,
      currentMealItems: [],
      userCorrections: [...input.state.userCorrections, input.message],
      currentMealText: null,
      confidenceScore: 0.82,
      saved: false,
      pendingClarification: null,
      lastAssistantQuestion: null,
    };

    return buildDirectResponse({
      intent: 'remove_item',
      assistantReply: 'Cleared the meal. We can start fresh whenever you are ready.',
      nextState,
      message: input.message,
    });
  }

  const targetIndex = findContextualItemIndex(input.message, currentItems);
  const targetItem = targetIndex >= 0 ? currentItems[targetIndex] : currentItems.at(-1) ?? null;

  if (!targetItem) {
    return null;
  }

  const subwayServingTarget = parseSubwayLengthCorrection(input.message);
  if (subwayServingTarget) {
    const nextItems = applySubwayLengthCorrection(currentItems, subwayServingTarget);
    if (nextItems) {
      const nextState: MealAssistantState = {
        ...input.state,
        currentMealItems: nextItems,
        userCorrections: [...input.state.userCorrections, input.message],
        currentMealText: buildMealTextFromItems(nextItems),
        confidenceScore: getConfidenceScore(nextItems),
        saved: false,
        pendingClarification: null,
        lastAssistantQuestion: null,
      };

      return buildDirectResponse({
        intent: 'correction',
        assistantReply: `Got it, I changed that to a ${subwayServingTarget}. About ${Math.round(sumTotals(nextItems).calories)} calories total.`,
        nextState,
        message: input.message,
      });
    }
  }

  const sizeCorrection = await buildSizeOnlyCorrectionReply(input, currentItems, targetIndex, resolveItemNutrition);
  if (sizeCorrection) return sizeCorrection;

  const swapReplacement = parseSwapReplacement(input.message);
  if (swapReplacement) {
    const swapTargetIndex = findOperationTargetIndexByHint(swapReplacement.target, currentItems);
    const swapTargetItem = currentItems[swapTargetIndex] ?? targetItem;
    const resolvedSwapIndex = swapTargetIndex >= 0 ? swapTargetIndex : targetIndex;
    const replacementItems = matchSwapAmount(await resolveFoodTextForMealMutation({
      foodText: swapReplacement.replacement,
      state: input.state,
      resolveItemNutrition,
      action: 'replace',
      quantity: swapTargetItem.quantity,
      unit: swapTargetItem.unit,
    }), swapTargetItem, swapReplacement.replacement, statesAmount(swapReplacement.replacement));

    if (replacementItems.length) {
      const nextItems = [
        ...currentItems.slice(0, resolvedSwapIndex),
        ...replacementItems,
        ...currentItems.slice(resolvedSwapIndex + 1),
      ];
      const nextState: MealAssistantState = {
        ...input.state,
        currentMealItems: nextItems,
        userCorrections: [...input.state.userCorrections, input.message],
        currentMealText: buildMealTextFromItems(nextItems),
        confidenceScore: getConfidenceScore(nextItems),
        saved: false,
        pendingClarification: null,
        lastAssistantQuestion: null,
      };
      const replacementLabel = replacementItems.map((item) => formatParsedItemLabel(item)).join(' and ');

      return buildDirectResponse({
        intent: 'correction',
        assistantReply: `Swapped ${swapTargetItem.food_name} for ${replacementLabel}. About ${Math.round(sumTotals(nextItems).calories)} calories total.`,
        nextState,
        message: input.message,
      });
    }
  }

  const additiveFoodText = /^(?:i\s+also\s+had|and\s+i\s+had|also\s+had|also\s+ate|also\s+drank|throw\s+in|plus)\b/i.test(normalized)
    ? extractAddCommandFoodText(input.message)
    : null;
  if (additiveFoodText) {
    const addedItems = await resolveFoodTextForMealMutation({
      foodText: additiveFoodText,
      state: input.state,
      resolveItemNutrition,
      action: 'add',
    });

    if (addedItems.length) {
      const nextItems = [...currentItems, ...addedItems];
      const nextState: MealAssistantState = {
        ...input.state,
        currentMealItems: nextItems,
        userCorrections: [...input.state.userCorrections, input.message],
        currentMealText: buildMealTextFromItems(nextItems),
        confidenceScore: getConfidenceScore(nextItems),
        saved: false,
        pendingClarification: null,
        lastAssistantQuestion: null,
      };

      return buildDirectResponse({
        intent: 'add_to_current_meal',
        assistantReply: `Added ${addedItems.map((item) => formatParsedItemLabel(item)).join(' and ')}. About ${Math.round(sumTotals(nextItems).calories)} calories total.`,
        nextState,
        message: input.message,
      });
    }
  }

  const heuristicOperations = extractHeuristicMutationOperations(input.message, input.state);
  const applied = heuristicOperations.length
    ? await applyDecisionOperations({
      operations: heuristicOperations,
      state: input.state,
      message: input.message,
      resolveItemNutrition,
    })
    : null;
  // "add tomato soup" with no source match changes nothing here; the regular path can still estimate it,
  // which beats replying "Updated." over an unchanged meal.
  if (applied && (applied.mutated || applied.shouldSaveMeal || heuristicOperations.some((operation) => operation.action !== 'add_food'))) {
    let nextState: MealAssistantState = {
      ...input.state,
      currentMealItems: applied.nextItems,
      userCorrections: [...input.state.userCorrections, input.message],
      currentMealText: buildMealTextFromItems(applied.nextItems),
      confidenceScore: getConfidenceScore(applied.nextItems),
      saved: false,
      pendingClarification: null,
      lastAssistantQuestion: null,
    };

    if (applied.shouldSaveMeal && applied.nextItems.length) {
      const saveAttempt = await attemptPendingMealSave({ state: nextState, items: applied.nextItems, saveMeal });
      nextState = saveAttempt.nextState;
      if (!saveAttempt.saved) {
        return buildDirectResponse({
          intent: 'save_meal',
          assistantReply: saveAttempt.assistantReply,
          nextState,
          message: input.message,
          shouldSaveMeal: false,
        });
      }
    }

    const responseIntent = heuristicOperations.every((operation) => operation.action === 'update_item_quantity')
      ? 'quantity_change'
      : 'correction';

    return buildDirectResponse({
      intent: responseIntent,
      assistantReply: buildCompoundOperationReply({
        summaryParts: applied.summaryParts,
        nextItems: applied.nextItems,
        saved: nextState.saved,
        repairTone: frustrationRegex.test(input.message),
        previousReply: input.state.lastAssistantReply,
      }),
      nextState,
      message: input.message,
    });
  }

  const removeTarget = extractRemoveTargetFromMessage(input.message);
  const chipotleCheeseIndex = currentItems.findIndex((item) => /\bchipotle\b/i.test(item.food_name) && /\bcheese\b/i.test(item.food_name));
  if (removeTarget && /\bcheese\b/i.test(removeTarget) && chipotleCheeseIndex >= 0) {
    const nextItems = currentItems.map((item, index) => (index === chipotleCheeseIndex ? removeChipotleCheese(item) : item));
    const nextState: MealAssistantState = {
      ...input.state,
      currentMealItems: nextItems,
      userCorrections: [...input.state.userCorrections, input.message],
      currentMealText: buildMealTextFromItems(nextItems),
      confidenceScore: getConfidenceScore(nextItems),
      saved: false,
      pendingClarification: null,
      lastAssistantQuestion: null,
    };

    return buildDirectResponse({
      intent: 'remove_item',
      assistantReply: `Removed cheese from the Chipotle bowl. This meal is about ${Math.round(sumTotals(nextItems).calories)} calories now.`,
      nextState,
      message: input.message,
    });
  }
  const replacementCorrection = parseReplacementCorrection(input.message);
  if (replacementCorrection) {
    const replacementFoodText =
      /\bsandwich\b/i.test(targetItem.food_name) && /\bgrilled chicken\b/i.test(replacementCorrection.replacement) && !/\bsandwich\b/i.test(replacementCorrection.replacement)
        ? `${replacementCorrection.replacement} sandwich`
        : replacementCorrection.replacement;
    const replacementItems = matchSwapAmount(await resolveFoodTextForMealMutation({
      foodText: replacementFoodText,
      state: input.state,
      resolveItemNutrition,
      action: 'replace',
      quantity: targetItem.quantity,
      unit: targetItem.unit,
    }), targetItem, replacementFoodText, statesAmount(replacementFoodText));

    if (replacementItems.length) {
      const displayReplacementItems = preserveFrySizeCorrectionLabel(replacementItems, input.message, targetItem);
      const nextItems = [
        ...currentItems.slice(0, targetIndex),
        ...displayReplacementItems,
        ...currentItems.slice(targetIndex + 1),
      ];
      const nextState: MealAssistantState = {
        ...input.state,
        currentMealItems: nextItems,
        userCorrections: [...input.state.userCorrections, input.message],
        currentMealText: buildMealTextFromItems(nextItems),
        confidenceScore: getConfidenceScore(nextItems),
        saved: false,
        pendingClarification: null,
        lastAssistantQuestion: null,
      };
      const replacementLabel = displayReplacementItems.map((item) => item.food_name).join(' and ');

      return buildDirectResponse({
        intent: 'correction',
        assistantReply: `Fixed it - switched ${targetItem.food_name} to ${replacementLabel}. This meal is about ${Math.round(sumTotals(nextItems).calories)} calories now.`,
        nextState,
        message: input.message,
      });
    }
  }

  const correctionFoodReplacement = parseCorrectionFoodReplacement(input.message);
  if (correctionFoodReplacement) {
    if (!shouldUseDirectCorrectionReplacement(correctionFoodReplacement.foodText, input.state)) {
      return null;
    }

    const keepAmount = !correctionFoodReplacement.statedAmount;
    const replacementItems = matchSwapAmount(await resolveFoodTextForMealMutation({
      foodText: keepAmount ? withTargetKind(correctionFoodReplacement.foodText, targetItem) : correctionFoodReplacement.foodText,
      state: input.state,
      resolveItemNutrition,
      action: 'replace',
      quantity: keepAmount ? targetItem.quantity : correctionFoodReplacement.quantity,
      unit: keepAmount ? targetItem.unit : correctionFoodReplacement.unit,
    }), targetItem, correctionFoodReplacement.foodText, correctionFoodReplacement.statedAmount);

    if (replacementItems.length) {
      const nextItems = [
        ...currentItems.slice(0, targetIndex),
        ...replacementItems,
        ...currentItems.slice(targetIndex + 1),
      ];
      const nextState: MealAssistantState = {
        ...input.state,
        currentMealItems: nextItems,
        userCorrections: [...input.state.userCorrections, input.message],
        currentMealText: buildMealTextFromItems(nextItems),
        confidenceScore: getConfidenceScore(nextItems),
        saved: false,
        pendingClarification: null,
        lastAssistantQuestion: null,
      };
      const replacementLabel = replacementItems.map((item) => formatParsedItemLabel(item)).join(' and ');

      return buildDirectResponse({
        intent: 'correction',
        assistantReply: `Fixed it - changed that to ${replacementLabel}. About ${Math.round(sumTotals(nextItems).calories)} calories total.`,
        nextState,
        message: input.message,
      });
    }
  }

  const addCommandFoodText = extractAddCommandFoodText(input.message);
  if (addCommandFoodText) {
    const addedItems = await resolveFoodTextForMealMutation({
      foodText: addCommandFoodText,
      state: input.state,
      resolveItemNutrition,
      action: 'add',
    });

    if (addedItems.length) {
      const nextItems = [...currentItems, ...addedItems];
      const nextState: MealAssistantState = {
        ...input.state,
        currentMealItems: nextItems,
        userCorrections: [...input.state.userCorrections, input.message],
        currentMealText: buildMealTextFromItems(nextItems),
        confidenceScore: getConfidenceScore(nextItems),
        saved: false,
        pendingClarification: null,
        lastAssistantQuestion: null,
      };
      const addedLabel = addedItems.map((item) => item.food_name).join(' and ');

      return buildDirectResponse({
        intent: 'add_to_current_meal',
        assistantReply: `Added ${addedLabel}. This meal is about ${Math.round(sumTotals(nextItems).calories)} calories now.`,
        nextState,
        message: input.message,
      });
    }
  }

  if (/\b(?:no|without|hold the)\s+bun\b|\bno bun\b/.test(normalized) && /\bburger\b/i.test(targetItem.food_name)) {
    const replacementIndex = targetIndex >= 0 ? targetIndex : currentItems.length - 1;
    const bunlessItem = {
      ...targetItem,
      food_name: /without bun/i.test(targetItem.food_name) ? targetItem.food_name : `${targetItem.food_name} without bun`,
      calories: Math.max(0, Number((targetItem.calories - 110).toFixed(1))),
      carbs: Math.max(0, Number((targetItem.carbs - 24).toFixed(1))),
      protein: targetItem.protein,
      fat: targetItem.fat,
      notes: [targetItem.notes, 'Adjusted to remove the bun from the burger estimate.'].filter(Boolean).join(' '),
      source_type: 'AI_ESTIMATE' as const,
      source_name: 'Adjusted burger estimate',
      confidence_label: 'Estimated' as const,
      is_trusted: false,
      used_ai_fallback: true,
    };
    const nextItems = currentItems.map((item, index) => (index === replacementIndex ? bunlessItem : item));
    const nextState: MealAssistantState = {
      ...input.state,
      currentMealItems: nextItems,
      userCorrections: [...input.state.userCorrections, input.message],
      currentMealText: buildMealTextFromItems(nextItems),
      confidenceScore: getConfidenceScore(nextItems),
      saved: false,
      pendingClarification: null,
      lastAssistantQuestion: null,
    };

    return buildDirectResponse({
      intent: 'correction',
      assistantReply: `Updated the burger to no bun. About ${Math.round(sumTotals(nextItems).calories)} calories total.`,
      nextState,
      message: input.message,
    });
  }

  const correctedServing = parseCorrectedServing(input.message);
  // "6 wings" with eggs and toast on the card is another food, never 6 of the toast.
  if (correctedServing && namesFoodNotInMeal(correctedServing.targetText, currentItems)) return null;
  if (correctedServing) {
    const targetUnit = normalizeQuantityUnit(targetItem.unit);
    const nextUnit = correctedServing.unit ?? targetUnit;
    const canScaleDirectly = !correctedServing.unit || !targetUnit || correctedServing.unit === targetUnit;

    if (canScaleDirectly) {
      const nextItems = currentItems.map((item, index) => {
        if (index !== targetIndex) {
          return item;
        }

        const scaled = scaleParsedItems([item], correctedServing.quantity)[0] ?? item;
        return {
          ...scaled,
          unit: nextUnit ?? scaled.unit,
          notes: [
            scaled.notes,
            `Adjusted to ${formatDisplayQuantity(correctedServing.quantity)}${nextUnit ? ` ${formatUnitForQuantity(nextUnit, correctedServing.quantity)}` : ''} from conversational correction.`,
          ].filter(Boolean).join(' '),
        };
      });
      const adjustedItem = nextItems[targetIndex] ?? targetItem;
      const nextState: MealAssistantState = {
        ...input.state,
        currentMealItems: nextItems,
        userCorrections: [...input.state.userCorrections, input.message],
        currentMealText: buildMealTextFromItems(nextItems),
        confidenceScore: getConfidenceScore(nextItems),
        saved: false,
        pendingClarification: null,
        lastAssistantQuestion: null,
      };
      const portionLabel = [formatDisplayQuantity(correctedServing.quantity), nextUnit ? formatUnitForQuantity(nextUnit, correctedServing.quantity) : null]
        .filter(Boolean)
        .join(' ');
      const previousReplyStartedUpdated = /^updated that\b/i.test(input.state.lastAssistantReply ?? '');
      const replyPrefix = frustrationRegex.test(input.message)
        ? 'No worries, fixed that'
        : previousReplyStartedUpdated || /^\s*(?:no|actually|i meant|instead)\b/i.test(input.message)
          ? `${portionLabel || formatDisplayQuantity(correctedServing.quantity)} is set now`
          : `Updated that to ${portionLabel || formatDisplayQuantity(correctedServing.quantity)}`;

      return buildDirectResponse({
        intent: 'quantity_change',
        assistantReply: `${replyPrefix} for ${adjustedItem.food_name}. About ${Math.round(sumTotals(nextItems).calories)} calories total.`,
        nextState,
        message: input.message,
      });
    }
  }

  const chipotleIndex = currentItems.findIndex((item) => /\bchipotle\b/i.test(item.food_name));
  const wantsRegularChicken = /\b(?:regular chicken|chicken regular)\b/.test(normalized) && /\b(?:double|extra|not double|not extra)\b/.test(normalized);
  const wantsChipsGuac = /\bchips?\b/.test(normalized) && /\bguac(?:amole)?\b/.test(normalized);

  if (chipotleIndex >= 0 && (wantsRegularChicken || wantsChipsGuac) && correctionCueRegex.test(normalized)) {
    const nextItems = currentItems.map((item, index) => {
      if (index !== chipotleIndex || !wantsRegularChicken) {
        return item;
      }

      return regularizeChipotleChicken(item);
    });

    if (wantsChipsGuac && !nextItems.some((item) => /\bchips?\b/i.test(item.food_name) && /\bguac/i.test(item.food_name))) {
      nextItems.push(buildChipotleChipsGuacItem(input.message));
    }

    const nextState: MealAssistantState = {
      ...input.state,
      currentMealItems: nextItems,
      currentMealText: buildMealTextFromItems(nextItems),
      confidenceScore: getConfidenceScore(nextItems),
      saved: false,
      pendingClarification: null,
      lastAssistantQuestion: null,
      userCorrections: [...input.state.userCorrections, input.message],
    };
    const totalCalories = Math.round(sumTotals(nextItems).calories);
    const changeSummary = [
      wantsRegularChicken ? 'switched it to regular chicken' : null,
      wantsChipsGuac ? 'added chips with guac' : null,
    ].filter(Boolean).join(' and ');

    return buildDirectResponse({
      intent: 'correction',
      assistantReply: `Yep, ${changeSummary}. That brings this meal to about ${totalCalories} calories.`,
      nextState,
      message: input.message,
    });
  }

  const explicitQuantityMatch = normalized.match(explicitQuantityUpdateRegex);
  if (explicitQuantityMatch) {
    const nextQuantity = parseCount(explicitQuantityMatch[1] ?? '');
    if (nextQuantity > 0) {
      const nextItems = scaleMealAtIndex(currentItems, targetIndex >= 0 ? targetIndex : currentItems.length - 1, nextQuantity / (targetItem.quantity > 0 ? targetItem.quantity : 1));
      const nextState: MealAssistantState = {
        ...input.state,
        currentMealItems: nextItems,
        currentMealText: buildMealTextFromItems(nextItems),
        confidenceScore: getConfidenceScore(nextItems),
        saved: false,
        pendingClarification: null,
        lastAssistantQuestion: null,
      };

      return buildDirectResponse({
        intent: 'quantity_change',
        assistantReply: choosePhrase(`${normalized}:${targetItem.food_name}:${nextQuantity}`, [
          `Done, I changed that to ${nextQuantity} ${targetItem.food_name}.`,
          `Okay, I updated that to ${nextQuantity} ${targetItem.food_name}.`,
          `Got you, that’s ${nextQuantity} ${targetItem.food_name} now.`,
        ]),
        nextState,
        message: input.message,
      });
    }
  }

  if (doubleThatRegex.test(normalized)) {
    const nextItems = scaleMealAtIndex(currentItems, targetIndex >= 0 ? targetIndex : currentItems.length - 1, 2);
    const nextState: MealAssistantState = {
      ...input.state,
      currentMealItems: nextItems,
      currentMealText: buildMealTextFromItems(nextItems),
      confidenceScore: getConfidenceScore(nextItems),
      saved: false,
      pendingClarification: null,
      lastAssistantQuestion: null,
    };

    return buildDirectResponse({
      intent: 'quantity_change',
      assistantReply: choosePhrase(`${normalized}:${targetItem.food_name}`, [
        `Done, I doubled ${targetItem.food_name}.`,
        `Got you, I doubled ${targetItem.food_name}.`,
        `${targetItem.food_name} is doubled now.`,
      ]),
      nextState,
      message: input.message,
    });
  }

  if (grilledSwapRegex.test(normalized)) {
    const replacementName = /fried/i.test(targetItem.food_name)
      ? targetItem.food_name.replace(/fried/gi, 'Grilled')
      : `Grilled ${targetItem.food_name}`.replace(/Grilled Grilled/gi, 'Grilled');

    const lookedUp = await resolveItemNutrition({
      item: {
        name: replacementName,
        brand: null,
        quantity: targetItem.quantity,
        unit: targetItem.unit ?? null,
        modifiers: [],
        action: 'replace',
      },
      mealType: input.state.mealType,
    });

    const replacement = lookedUp?.items?.[0]
      ? lookedUp.items[0]
      : {
          ...targetItem,
          food_name: replacementName,
          calories: Number((targetItem.calories * 0.82).toFixed(1)),
          fat: Number((targetItem.fat * 0.62).toFixed(1)),
          notes: 'Adjusted toward a grilled version.',
        };

    const nextItems = currentItems.map((item, index) => (index === (targetIndex >= 0 ? targetIndex : currentItems.length - 1) ? replacement : item));
    const nextState: MealAssistantState = {
      ...input.state,
      currentMealItems: nextItems,
      currentMealText: buildMealTextFromItems(nextItems),
      confidenceScore: getConfidenceScore(nextItems),
      saved: false,
      pendingClarification: null,
      lastAssistantQuestion: null,
    };

    return buildDirectResponse({
      intent: 'correction',
      assistantReply: choosePhrase(`${normalized}:${targetItem.food_name}`, [
        `Yep, I switched that to grilled.`,
        `Got it, I changed that to a grilled version.`,
        `Okay, I’m treating that as grilled now.`,
      ]),
      nextState,
      message: input.message,
    });
  }

  return null;
}

function buildDirectResponse(args: {
  intent: MealAssistantModelOutput['intent'];
  assistantReply: string;
  nextState: MealAssistantState;
  message?: string;
  activeQuestion?: string | null;
  shouldSaveMeal?: boolean;
}) {
  const updatedState = args.message
    ? updateConversationState(args.nextState, {
        intent: args.intent,
        message: args.message,
        activeQuestion: args.activeQuestion,
      })
    : args.nextState;
  const stateMealItems = withServingMetadataForItems(updatedState.currentMealItems);
  let nextState: MealAssistantState = {
    ...updatedState,
    currentMealItems: stateMealItems,
    currentMealText: stateMealItems.length ? buildMealTextFromItems(stateMealItems) : updatedState.currentMealText,
    confidenceScore: getConfidenceScore(stateMealItems),
  };
  nextState = syncPendingMealWithCurrentItems(nextState);
  const assistantReply = postProcessAssistantReply(args.assistantReply, nextState, args.message);
  const showMealItems = !(args.intent === 'recommendation_request' && nextState.saved);
  const mealItems = showMealItems ? stateMealItems : [];
  const totals = sumTotals(mealItems);

  return {
    intent: args.intent,
    assistant_reply: assistantReply,
    items: [],
    corrections: [],
    should_lookup_nutrition: false,
    should_save_meal: Boolean(args.shouldSaveMeal),
    should_ask_clarification: false,
    clarification_question: null,
    confidence: 'high',
    meal: {
      items: mealItems,
      totals,
      confidence_score: nextState.confidenceScore,
    },
    next_state: {
      ...nextState,
      lastAssistantReply: assistantReply,
    },
  } satisfies MealAssistantResponse;
}

function buildDirectFoodEstimateResponse(args: {
  input: MealAssistantRunInput;
  state: MealAssistantState;
  items: ParsedFoodItem[];
  intent?: MealAssistantModelOutput['intent'];
  followUpMessage?: string | null;
  context?: MealAssistantContext;
}) {
  args = { ...args, items: args.items.map((item) => (args.state.currentMealItems.includes(item) ? item : countPiecesNotOrders(item, args.input.message))) };
  const normalized = stripEmotionalPreface(args.input.message).toLowerCase();
  const mealTypeHint = extractMealTypeHint(args.input.message);
  const startsNewMealType = Boolean(mealTypeHint && mealTypeHint !== args.state.mealType && !continuationRegex.test(normalized));
  const intent = args.intent ?? (!startsNewMealType && shouldAppendToCurrentMeal(args.input.message, args.state) ? 'add_to_current_meal' : 'new_food_item');
  const dishIndex = intent === 'add_to_current_meal'
    ? dishWhosePartsAreListed(args.items, args.state.currentMealItems, new Set(args.state.currentMealItems), args.input.message)
    : -1;
  const currentMealItems = dishIndex >= 0
    ? args.items
    : intent === 'add_to_current_meal'
      ? [...args.state.currentMealItems, ...args.items]
      : args.items;
  const baseNextState: MealAssistantState = {
    ...args.state,
    currentMealItems,
    userCorrections: intent === 'clarification_answer' ? [...args.state.userCorrections, args.input.message] : [...args.state.userCorrections],
    currentMealText: buildMealTextFromItems(currentMealItems),
    confidenceScore: getConfidenceScore(currentMealItems),
    pendingClarification: null,
    pendingClarificationDetails: null,
    lastAssistantQuestion: null,
    saved: false,
    mealType: mealTypeHint ?? args.state.mealType,
    sourceReusableMealId: intent === 'new_food_item' ? null : args.state.sourceReusableMealId,
    editingMealId: intent === 'new_food_item' ? null : args.state.editingMealId,
  };
  const nextState = createReadyPendingMeal({
    state: baseNextState,
    items: currentMealItems,
    rawText: intent === 'add_to_current_meal'
      ? buildMealTextFromItems(currentMealItems)
      : args.input.message,
    mealType: mealTypeHint ?? args.state.mealType,
    replace: intent !== 'add_to_current_meal',
  });

  const pendingReviewReply = buildPendingReviewReply(nextState);
  const addedLead = intent === 'add_to_current_meal'
    ? `Added ${args.items.map((item) => formatParsedItemLabel(item)).join(' and ')}. `
    : '';
  const primaryReply = pendingReviewReply ? `${addedLead}${pendingReviewReply}` : buildReplyFromItems({
    intent,
    decisionReply: 'Got it.',
    resolvedItems: intent === 'add_to_current_meal' ? currentMealItems : args.items,
    message: args.input.message,
  });
  const followUpReply = args.followUpMessage && args.context ? buildInlineFollowUpReply(args.followUpMessage, nextState, args.context) : null;

  return buildDirectResponse({
    intent,
    assistantReply: [primaryReply, followUpReply].filter(Boolean).join(' '),
    nextState,
    message: args.input.message,
  });
}

async function buildDeterministicDialogueResponse(
  input: MealAssistantRunInput,
  context: MealAssistantContext,
  resolveItemNutrition: NutritionResolver,
  saveMeal: SaveExecutor,
) {
  const state = input.state;
  const normalized = stripEmotionalPreface(input.message).toLowerCase();

  const explicitFoodLogText = extractExplicitFoodLogCommand(input.message);
  if (explicitFoodLogText) {
    const directItems = detectKnownFoodEstimatesWithTrustedRestaurantFallback(explicitFoodLogText, state.mealType);
    if (directItems.length) {
      const hydratedItems = await hydrateKnownEstimatesWithProviders(directItems, state.mealType, input.message);
      return buildDirectFoodEstimateResponse({
        input: { ...input, message: explicitFoodLogText },
        state,
        items: hydratedItems,
        intent: 'new_food_item',
        context,
      });
    }
  }

  if (!state.currentMealItems.length && isRecentSavedMealUndoCommand(input.message)) {
    return buildDirectResponse({
      intent: 'delete_command',
      assistantReply: state.saved
        ? 'I will not log that as food. If that meal was just saved, I can remove the saved entry from the app.'
        : 'I will not log that as food. There is no active meal here to delete.',
      nextState: {
        ...state,
        currentMealItems: [],
        currentMealText: null,
        confidenceScore: 0.82,
        pendingClarification: null,
        lastAssistantQuestion: null,
      },
      message: input.message,
    });
  }

  if (/^(?:nvm|nevermind|never mind|undo(?: that| it)?|go back)$/i.test(normalized)) {
    return buildDirectResponse({
      intent: 'casual_message',
      assistantReply: state.currentMealItems.length
        ? (/^(?:undo|go back)/i.test(normalized)
          ? 'Nothing changed — this meal is still here. Tell me what to remove or change, or save it when it looks right.'
          : 'No problem — I still have this meal here. Tell me what to remove or change, or save it when it looks right.')
        : 'No problem. Send the meal whenever you’re ready.',
      nextState: {
        ...state,
        currentMealItems: [...state.currentMealItems],
        currentMealText: state.currentMealText ?? (state.currentMealItems.length ? buildMealTextFromItems(state.currentMealItems) : null),
        confidenceScore: state.confidenceScore ?? getConfidenceScore(state.currentMealItems),
        pendingClarification: null,
        lastAssistantQuestion: null,
      },
      message: input.message,
    });
  }

  if (state.pendingClarification && isClarificationMetaQuestion(input.message)) {
    return buildDirectResponse({
      intent: 'clarification_meta_question',
      assistantReply: buildClarificationMetaReply(state),
      nextState: {
        ...state,
        currentMealItems: [...state.currentMealItems],
        currentMealText: state.currentMealText ?? (state.currentMealItems.length ? buildMealTextFromItems(state.currentMealItems) : null),
        confidenceScore: state.confidenceScore ?? getConfidenceScore(state.currentMealItems),
        pendingClarification: state.pendingClarification,
        lastAssistantQuestion: state.lastAssistantQuestion ?? state.pendingClarification,
        saved: false,
      },
      message: input.message,
      activeQuestion: state.pendingClarification,
    });
  }

  const hasSaveAndMutation = hasAffirmativeSaveCommand(normalized)
    && /\b(?:add|remove|delete|make|change|update|actually|instead|no\s+\w+|without)\b/i.test(normalized);
  if (hasAffirmativeSaveCommand(normalized) && !hasSaveAndMutation) {
    if ((state.saved && state.currentMealItems.length) || state.pendingMeal?.status === 'saved') {
      const savedItems = state.currentMealItems.length ? state.currentMealItems : state.pendingMeal?.items ?? [];
      return buildDirectResponse({
        intent: 'save_meal',
        assistantReply: 'Already saved. Send the next meal whenever you’re ready.',
        nextState: {
          ...state,
          currentMealItems: [...savedItems],
          currentMealText: state.currentMealText ?? (savedItems.length ? buildMealTextFromItems(savedItems) : null),
          confidenceScore: state.confidenceScore ?? getConfidenceScore(savedItems),
          saved: true,
          pendingClarification: null,
          lastAssistantQuestion: null,
        },
        message: input.message,
      });
    }

    const activePendingMeal = getActivePendingMeal(state);
    const saveItems = activePendingMeal?.items.length ? activePendingMeal.items : state.currentMealItems;
    const saveAttempt = saveItems.length
      ? await attemptPendingMealSave({ state, items: saveItems, saveMeal })
      : null;
    const savedState = saveAttempt?.nextState ?? state;

    return buildDirectResponse({
      intent: 'save_meal',
      assistantReply: saveItems.length
        ? saveAttempt?.assistantReply ?? 'Saved. Ready for the next one?'
        : 'There is not a meal to save yet. Send the meal whenever you are ready.',
      nextState: {
        ...savedState,
        currentMealItems: [...savedState.currentMealItems],
        currentMealText: savedState.currentMealText ?? (savedState.currentMealItems.length ? buildMealTextFromItems(savedState.currentMealItems) : null),
        confidenceScore: savedState.confidenceScore ?? getConfidenceScore(savedState.currentMealItems),
        saved: Boolean(saveAttempt?.saved),
        pendingClarification: saveAttempt?.saved === false ? savedState.pendingClarification : null,
        lastAssistantQuestion: saveAttempt?.saved === false ? savedState.lastAssistantQuestion : null,
      },
      message: input.message,
      shouldSaveMeal: Boolean(saveAttempt?.saved),
    });
  }

  const reviewableFallbackResponse = buildReviewableFallbackFoodResponse(input, context);
  if (reviewableFallbackResponse) {
    return reviewableFallbackResponse;
  }

  if (repeatYesterdayRegex.test(input.message.trim().toLowerCase())) {
    const yesterdayMeal = findRepeatMealEntry(context, extractMealTypeHint(input.message) ?? null);
    if (yesterdayMeal) {
      const loadedItems = cloneParsedItems(yesterdayMeal.items);
      return buildDirectResponse({
        intent: 'repeat_meal',
        assistantReply: choosePhrase(input.message, [
          `Using yesterday's ${buildMemoryReference(yesterdayMeal)}.`,
          `I pulled in yesterday's ${buildMemoryReference(yesterdayMeal)}.`,
          `Got you, I've got yesterday's ${buildMemoryReference(yesterdayMeal)} loaded.`,
        ]),
        nextState: {
          ...state,
          currentMealItems: loadedItems,
          pendingClarification: null,
          lastAssistantQuestion: null,
          saved: false,
          mealType: yesterdayMeal.mealType,
          currentMealText: cleanMealReferenceText(yesterdayMeal.rawText) || cleanMealReferenceText(yesterdayMeal.title) || buildMealTextFromItems(loadedItems),
          confidenceScore: yesterdayMeal.confidenceScore ?? getConfidenceScore(loadedItems),
          sourceReusableMealId: null,
          editingMealId: null,
        },
        message: input.message,
      });
    }
  }

  const recommendationReply = buildRecommendationReply(input, context);
  if (recommendationReply) {
    return buildDirectResponse({
      intent: 'recommendation_request',
      assistantReply: recommendationReply,
      nextState: {
        ...state,
        currentMealItems: [...state.currentMealItems],
        currentMealText: state.currentMealText ?? (state.currentMealItems.length ? buildMealTextFromItems(state.currentMealItems) : null),
        confidenceScore: state.confidenceScore ?? getConfidenceScore(state.currentMealItems),
      },
      message: input.message,
      activeQuestion: input.message,
    });
  }

  const adaptiveMealMutationReply = await buildAdaptiveMealMutationReply(input, resolveItemNutrition, saveMeal);
  if (adaptiveMealMutationReply) {
    return adaptiveMealMutationReply;
  }

  const descriptorReply = buildMealDescriptorReply(input, context);
  if (descriptorReply) {
    return descriptorReply;
  }

  const macroReply = buildCurrentMealMacroReply(input.message, state);
  if (macroReply) {
    return buildDirectResponse({
      intent: 'macro_question',
      assistantReply: macroReply,
      nextState: {
        ...state,
        currentMealItems: [...state.currentMealItems],
        currentMealText: state.currentMealText ?? (state.currentMealItems.length ? buildMealTextFromItems(state.currentMealItems) : null),
        confidenceScore: state.confidenceScore ?? getConfidenceScore(state.currentMealItems),
      },
      message: input.message,
      activeQuestion: input.message,
    });
  }

  const comparisonReply = buildComparisonReply(input);
  if (comparisonReply) {
    return buildDirectResponse({
      intent: 'comparison_question',
      assistantReply: comparisonReply,
      nextState: {
        ...state,
        currentMealItems: [...state.currentMealItems],
        currentMealText: state.currentMealText ?? (state.currentMealItems.length ? buildMealTextFromItems(state.currentMealItems) : null),
        confidenceScore: state.confidenceScore ?? getConfidenceScore(state.currentMealItems),
      },
      message: input.message,
      activeQuestion: input.message,
    });
  }

  if (weeklySummaryRegex.test(input.message.trim().toLowerCase())) {
    return buildDirectResponse({
      intent: 'nutrition_guidance',
      assistantReply: buildWeeklySummaryReply(context),
      nextState: {
        ...state,
        currentMealItems: [...state.currentMealItems],
        userCorrections: [...state.userCorrections],
        currentMealText: state.currentMealText ?? (state.currentMealItems.length ? buildMealTextFromItems(state.currentMealItems) : null),
        confidenceScore: state.confidenceScore ?? getConfidenceScore(state.currentMealItems),
      },
      message: input.message,
      activeQuestion: input.message,
    });
  }

  const casualReply = buildCasualReply(input.message, state);
  if (casualReply) {
    const isRepairTurn = negativeFeedbackRegex.test(normalized) || confusionComplaintRegex.test(normalized);
    return buildDirectResponse({
      intent: isRepairTurn
        ? 'complaint_repair'
        : greetingRegex.test(input.message) && !state.currentMealItems.length ? 'greeting' : 'casual_message',
      assistantReply: casualReply,
      nextState: {
        ...state,
        currentMealItems: [...state.currentMealItems],
        userCorrections: [...state.userCorrections],
        currentMealText: state.currentMealText ?? (state.currentMealItems.length ? buildMealTextFromItems(state.currentMealItems) : null),
        confidenceScore: state.confidenceScore ?? getConfidenceScore(state.currentMealItems),
      },
      message: input.message,
    });
  }

  if (repeatYesterdayRegex.test(input.message.trim().toLowerCase())) {
    const yesterdayMeal = findRepeatMealEntry(context, extractMealTypeHint(input.message) ?? null);
    if (yesterdayMeal) {
      const loadedItems = cloneParsedItems(yesterdayMeal.items);
      return buildDirectResponse({
        intent: 'repeat_meal',
        assistantReply: choosePhrase(input.message, [
          `Using yesterday's ${buildMemoryReference(yesterdayMeal)}.`,
          `I pulled in yesterday's ${buildMemoryReference(yesterdayMeal)}.`,
          `Got you, I've got yesterday's ${buildMemoryReference(yesterdayMeal)} loaded.`,
        ]),
        nextState: {
          ...state,
          currentMealItems: loadedItems,
          pendingClarification: null,
          lastAssistantQuestion: null,
          saved: false,
          mealType: yesterdayMeal.mealType,
          currentMealText: cleanMealReferenceText(yesterdayMeal.rawText) || cleanMealReferenceText(yesterdayMeal.title) || buildMealTextFromItems(loadedItems),
          confidenceScore: yesterdayMeal.confidenceScore ?? getConfidenceScore(loadedItems),
          sourceReusableMealId: null,
          editingMealId: null,
        },
        message: input.message,
      });
    }
  }

  const memoryMatch = findMatchingMemoryMeal(input, context);
  if (memoryMatch) {
    const loadedItems = cloneParsedItems(memoryMatch.candidate.items);
    const nextItems = memoryMatch.appendToCurrentMeal ? [...state.currentMealItems, ...loadedItems] : loadedItems;

    return buildDirectResponse({
      intent: memoryMatch.appendToCurrentMeal ? 'add_to_current_meal' : 'repeat_meal',
      assistantReply: buildMemoryLoadReply(memoryMatch, input.message),
      nextState: {
        ...state,
        currentMealItems: nextItems,
        pendingClarification: null,
        lastAssistantQuestion: null,
        saved: false,
        mealType: memoryMatch.appendToCurrentMeal ? state.mealType : memoryMatch.candidate.mealType,
        currentMealText: memoryMatch.appendToCurrentMeal
          ? buildMealTextFromItems(nextItems)
          : cleanMealReferenceText(memoryMatch.candidate.rawText) || cleanMealReferenceText(memoryMatch.candidate.title) || buildMealTextFromItems(nextItems),
        confidenceScore: memoryMatch.appendToCurrentMeal ? getConfidenceScore(nextItems) : memoryMatch.candidate.confidenceScore ?? getConfidenceScore(nextItems),
        sourceReusableMealId: memoryMatch.appendToCurrentMeal ? null : memoryMatch.candidate.source === 'favorite' ? memoryMatch.candidate.sourceReusableMealId ?? memoryMatch.candidate.id : null,
        editingMealId: null,
      },
      message: input.message,
    });
  }

  const nutritionReply = buildNutritionGuidanceReply(input, context);
  if (nutritionReply) {
    return buildDirectResponse({
      intent: 'nutrition_guidance',
      assistantReply: nutritionReply,
      nextState: {
        ...state,
        currentMealItems: [...state.currentMealItems],
        userCorrections: [...state.userCorrections],
        pendingClarification: state.pendingClarification ?? null,
        lastAssistantQuestion: state.lastAssistantQuestion ?? null,
        currentMealText: state.currentMealText ?? (state.currentMealItems.length ? buildMealTextFromItems(state.currentMealItems) : null),
        confidenceScore: state.confidenceScore ?? getConfidenceScore(state.currentMealItems),
      },
      message: input.message,
      activeQuestion: input.message,
    });
  }

  const recoveryReply = buildConversationRecoveryReply(input, context);
  if (recoveryReply) {
    return buildDirectResponse({
      intent: 'casual_message',
      assistantReply: recoveryReply,
      nextState: {
        ...state,
        currentMealItems: [...state.currentMealItems],
        userCorrections: [...state.userCorrections],
        currentMealText: state.currentMealText ?? (state.currentMealItems.length ? buildMealTextFromItems(state.currentMealItems) : null),
        confidenceScore: state.confidenceScore ?? getConfidenceScore(state.currentMealItems),
      },
      message: input.message,
      activeQuestion: input.message,
    });
  }

  return null;
}

function buildInlineFollowUpReply(message: string, state: MealAssistantState, context: MealAssistantContext) {
  const replies: string[] = [];
  const seen = new Set<string>();
  const segments = message
    .split(/\r?\n+|(?<=[?.!])\s+/)
    .map((segment) => segment.trim())
    .filter(Boolean);
  const candidates = segments.length ? segments : [message];

  for (const candidate of candidates) {
    const macroReply = buildNutritionGuidanceReply({ message: candidate, state, context }, context);
    const key = macroReply ? normalizeText(macroReply) : null;
    if (macroReply && key && !seen.has(key)) {
      replies.push(macroReply);
      seen.add(key);
    }
  }

  if (dinnerSuggestionRegex.test(message) && !replies.some((reply) => /tonight|dinner|protein-forward|burrito bowl|grilled chicken/i.test(reply))) {
    const dinnerReply = buildNutritionGuidanceReply({ message: 'tonight idea', state, context }, context);
    const key = dinnerReply ? normalizeText(dinnerReply) : null;
    if (dinnerReply && key && !seen.has(key)) {
      replies.push(dinnerReply);
    }
  }

  return replies.length ? replies.join(' ') : null;
}

function getRemainingProtein(context: MealAssistantContext) {
  if (context.remainingProtein !== null && context.remainingProtein !== undefined) {
    return Math.max(0, Math.round(context.remainingProtein));
  }

  if (context.proteinGoal !== null && context.proteinGoal !== undefined && context.todayProtein !== null && context.todayProtein !== undefined) {
    return Math.max(0, Math.round(context.proteinGoal - context.todayProtein));
  }

  return null;
}

function getRemainingCalories(context: MealAssistantContext) {
  if (context.remainingCalories !== null && context.remainingCalories !== undefined) {
    return Math.round(context.remainingCalories);
  }

  if (context.dailyCalorieGoal !== null && context.dailyCalorieGoal !== undefined && context.todayCalories !== null && context.todayCalories !== undefined) {
    return Math.round(context.dailyCalorieGoal - context.todayCalories);
  }

  return null;
}

function getRemainingCarbs(context: MealAssistantContext) {
  if (context.remainingCarbs !== null && context.remainingCarbs !== undefined) {
    return Math.max(0, Math.round(context.remainingCarbs));
  }

  if (context.dailyCalorieGoal !== null && context.dailyCalorieGoal !== undefined && context.todayCarbs !== null && context.todayCarbs !== undefined) {
    const carbGoal = Math.round((context.dailyCalorieGoal * 0.4) / 4);
    return Math.max(0, Math.round(carbGoal - context.todayCarbs));
  }

  return null;
}

function getRemainingFat(context: MealAssistantContext) {
  if (context.remainingFat !== null && context.remainingFat !== undefined) {
    return Math.max(0, Math.round(context.remainingFat));
  }

  if (context.dailyCalorieGoal !== null && context.dailyCalorieGoal !== undefined && context.todayFat !== null && context.todayFat !== undefined) {
    const fatGoal = Math.round((context.dailyCalorieGoal * 0.3) / 9);
    return Math.max(0, Math.round(fatGoal - context.todayFat));
  }

  return null;
}

function findSuggestionCandidate(context: MealAssistantContext, options?: { mealType?: MealAssistantState['mealType'] | null; maxCalories?: number | null; minProtein?: number }) {
  const minProtein = options?.minProtein ?? 20;
  const entries = getMemoryEntries(context).filter((entry) => entry.items.length > 0);

  const ranked = entries
    .map((entry) => {
      const totals = sumTotals(entry.items);
      const mealTypeBonus = options?.mealType && entry.mealType === options.mealType ? 4 : 0;
      const proteinBonus = totals.protein >= minProtein ? totals.protein : -10;
      const caloriesPenalty = options?.maxCalories && totals.calories > options.maxCalories ? (totals.calories - options.maxCalories) / 40 : 0;
      const sourceBonus = entry.source === 'favorite' ? 3 : 0;
      const snackSignal = /shake|yogurt|cottage cheese|protein|bar|snack/i.test(buildMemoryReference(entry)) ? 2 : 0;

      return {
        entry,
        totals,
        score: mealTypeBonus + proteinBonus + sourceBonus + snackSignal - caloriesPenalty,
      };
    })
    .filter((entry) => entry.totals.protein >= minProtein)
    .sort((a, b) => b.score - a.score);

  return ranked[0] ?? null;
}

function buildNutritionGuidanceReply(input: MealAssistantRunInput, context: MealAssistantContext) {
  const normalized = input.message.trim().toLowerCase();
  const currentTotals = sumTotals(input.state.currentMealItems);
  const remainingProtein = getRemainingProtein(context);
  const remainingCarbs = getRemainingCarbs(context);
  const remainingFat = getRemainingFat(context);
  const remainingCalories = getRemainingCalories(context);

  if (weeklySummaryRegex.test(normalized)) {
    return buildWeeklySummaryReply(context);
  }

  if (currentMealProteinRegex.test(normalized) && input.state.currentMealItems.length) {
    return `This looks like about ${Math.round(currentTotals.protein)}g of protein.`;
  }

  if (enoughProteinRegex.test(normalized) && input.state.currentMealItems.length) {
    const currentProtein = Math.round(currentTotals.protein);
    const proteinGoal = context.proteinGoal ?? null;

    if (proteinGoal && proteinGoal > 0) {
      const mealShare = currentProtein / proteinGoal;
      if (mealShare >= 0.3) {
        return `Yeah, this is a strong protein hit — about ${currentProtein}g, roughly a third of your day.`;
      }
      if (mealShare >= 0.18) {
        return `It helps. This is about ${currentProtein}g protein, so you’ll probably want another protein-forward meal later.`;
      }
      return `Not really by itself — about ${currentProtein}g protein. I’d pair the rest of the day with something protein-forward.`;
    }

    return currentProtein >= 30
      ? `Yeah, about ${currentProtein}g protein is a solid meal-level hit.`
      : `It’s about ${currentProtein}g protein, so I’d add something protein-forward if that’s a priority.`;
  }

  if (currentMealCaloriesRegex.test(normalized) && input.state.currentMealItems.length) {
    return `This looks like about ${Math.round(currentTotals.calories)} calories.`;
  }

  if (proteinLeftRegex.test(normalized)) {
    return remainingProtein !== null ? `You've got about ${remainingProtein}g of protein left today.` : 'I can estimate that once your daily goal is set.';
  }

  if (followUpMacroRegex.test(normalized) || /\bcarbs? left\b/i.test(normalized)) {
    if (carbsQuestionRegex.test(normalized) && remainingCarbs !== null) {
      return `You've got about ${remainingCarbs}g of carbs left today.`;
    }

    if (fatQuestionRegex.test(normalized) && remainingFat !== null) {
      return `You've got about ${remainingFat}g of fat left today.`;
    }

    if (proteinQuestionRegex.test(normalized) && remainingProtein !== null) {
      return `You've got about ${remainingProtein}g of protein left today.`;
    }

    if (caloriesQuestionRegex.test(normalized) && remainingCalories !== null) {
      return remainingCalories >= 0
        ? `You've got about ${remainingCalories} calories left today.`
        : `You're about ${Math.abs(remainingCalories)} calories over right now.`;
    }

    return 'I can answer that once your daily goals are set.';
  }

  if (calorieLeftRegex.test(normalized)) {
    if (remainingCalories === null) {
      return 'I can estimate that once your daily calorie goal is set.';
    }

    return remainingCalories >= 0
      ? `You've got about ${remainingCalories} calories left today.`
      : `You're about ${Math.abs(remainingCalories)} calories over right now.`;
  }

  if (onTrackRegex.test(normalized)) {
    if (remainingCalories === null && remainingProtein === null) {
      return 'You look steady so far. I can be more specific once your daily goals are set.';
    }

    if (remainingCalories !== null && remainingCalories < 0) {
      return remainingProtein !== null && remainingProtein > 0
        ? `A little over on calories, and you still have about ${remainingProtein}g of protein left. Keep the rest lighter.`
        : 'A little over on calories, so keep the rest of the day lighter and simple.';
    }

    if (remainingProtein !== null && remainingProtein > 35) {
      return remainingCalories !== null
        ? `Pretty solid on calories. You're still about ${remainingProtein}g short on protein, with ${remainingCalories} calories left.`
        : `Pretty solid overall, but you're still about ${remainingProtein}g short on protein.`;
    }

    if (remainingCalories !== null && remainingProtein !== null) {
      return `Yeah, you're in a good spot. About ${remainingCalories} calories and ${remainingProtein}g protein left.`;
    }

    if (remainingCalories !== null) {
      return `Yeah, you're in a good spot. About ${remainingCalories} calories left.`;
    }

    return `Yeah, you're in a good spot. About ${remainingProtein ?? 0}g of protein left.`;
  }

  if (snackSuggestionRegex.test(normalized)) {
    const suggestion = findSuggestionCandidate(context, {
      mealType: 'snack',
      maxCalories: remainingCalories !== null && remainingCalories > 0 ? Math.min(remainingCalories, 350) : 350,
      minProtein: remainingProtein !== null && remainingProtein > 20 ? 20 : 12,
    });

    if (suggestion) {
      return `A good easy one would be ${suggestion.entry.source === 'favorite' ? 'your usual ' : ''}${buildMemoryReference(suggestion.entry)}.`;
    }

    return remainingProtein !== null && remainingProtein > 20
      ? 'A shake, Greek yogurt, cottage cheese, or turkey jerky would be an easy high-protein snack.'
      : 'Greek yogurt, cottage cheese, fruit with yogurt, or a shake would all work well.';
  }

  if (snackRoomRegex.test(normalized)) {
    if (remainingCalories === null && remainingProtein === null) {
      return 'Probably, but I can answer that more cleanly once your daily goals are set.';
    }

    if (remainingCalories !== null && remainingCalories <= 120) {
      return remainingProtein !== null && remainingProtein > 0
        ? `You still could, but keep it light. You’ve got about ${remainingCalories} calories and ${remainingProtein}g protein left.`
        : `You still could, but keep it pretty light. You’ve got about ${remainingCalories} calories left.`;
    }

    if (remainingCalories !== null && remainingCalories > 120) {
      return remainingProtein !== null && remainingProtein > 20
        ? `Yeah, you’ve got room. About ${remainingCalories} calories left, and you could still use roughly ${remainingProtein}g protein.`
        : `Yeah, you’ve got room for one. About ${remainingCalories} calories left today.`;
    }

    return remainingProtein !== null && remainingProtein > 20
      ? `Yeah, you’ve still got room, especially if you make it protein-forward. You’re about ${remainingProtein}g short on protein.`
      : 'Yeah, you should still have room for a snack.';
  }

  if (dinnerSuggestionRegex.test(normalized)) {
    const suggestion = findSuggestionCandidate(context, {
      mealType: 'dinner',
      maxCalories: remainingCalories !== null && remainingCalories > 0 ? Math.min(remainingCalories, 900) : 900,
      minProtein: remainingProtein !== null && remainingProtein > 30 ? 25 : 18,
    });

    if (suggestion) {
      return `Tonight, ${suggestion.entry.source === 'favorite' ? 'your usual ' : ''}${buildMemoryReference(suggestion.entry)} would fit pretty well.`;
    }

    if (remainingCalories !== null && remainingCalories < 350) {
      return 'Keep dinner light and protein-forward, like grilled chicken, Greek yogurt, or cottage cheese.';
    }

    return remainingProtein !== null && remainingProtein > 30
      ? 'Go protein-forward tonight. Grilled chicken, a burrito bowl with extra protein, or rice with lean meat would make sense.'
      : 'Keep dinner simple and steady, something like chicken, rice, potatoes, or a burrito bowl.';
  }

  return null;
}

async function defaultResolveItemNutrition({
  item,
  mealType,
  trace,
  userData,
}: {
  item: MealAssistantItem;
  mealType: MealAssistantState['mealType'];
  trace?: FoodPipelineTrace;
  userData?: FoodIntelligenceUserData;
}) {
  const query = buildItemLookupText(item);
  const resolved = await resolveNutritionEstimate({
    text: query,
    mealType,
    trace,
    foodIntelligenceUserData: userData,
    alreadyRead: Boolean(item.estimate),
  });

  if (resolved?.items.length) {
    return resolved;
  }

  if (isMockMealParserAllowed()) {
    if (trace) trace.usedMock = true;
    return getMockParsedMeal(query, mealType);
  }

  return null;
}

async function attemptPendingMealSave(args: {
  state: MealAssistantState;
  items: ParsedFoodItem[];
  saveMeal: SaveExecutor;
}): Promise<{ saved: boolean; nextState: MealAssistantState; assistantReply: string }> {
  const stateForSave: MealAssistantState = {
    ...args.state,
    currentMealItems: args.items,
    currentMealText: args.state.currentMealText ?? buildMealTextFromItems(args.items),
  };

  try {
    await args.saveMeal({ state: stateForSave, items: args.items });
    return {
      saved: true,
      nextState: markPendingMealSaved(stateForSave),
      assistantReply: 'Saved. Ready for the next one?',
    };
  } catch {
    return {
      saved: false,
      nextState: markPendingMealSaveFailed(stateForSave),
      assistantReply: 'I could not save that meal yet. The review is still here, so you can try saving again.',
    };
  }
}

async function defaultSaveMeal({ state, items }: { state: MealAssistantState; items: ParsedFoodItem[] }) {
  if (state.editingMealId) {
    await updateSavedMeal(state.editingMealId, {
      meal_type: state.mealType,
      confidence_score: getConfidenceScore(items),
      raw_text: state.currentMealText,
      source_reusable_meal_id: state.sourceReusableMealId ?? null,
      items,
    });
    return;
  }

  await saveConfirmedMeal({
    meal_type: state.mealType,
    confidence_score: getConfidenceScore(items),
    raw_text: state.currentMealText,
    source_reusable_meal_id: state.sourceReusableMealId ?? null,
    pending_meal_id: state.pendingMeal?.id ?? null,
    pending_meal_version: state.pendingMeal?.version ?? null,
    idempotency_key: state.pendingMeal?.idempotencyKey ?? (state.pendingMeal ? `${state.pendingMeal.id}:v${state.pendingMeal.version}` : null),
    items,
  });
}

function buildFallbackReply(input: string, state: MealAssistantState, context?: MealAssistantContext) {
  const recoveryReply = context ? buildConversationRecoveryReply({ message: input, state, context }, context) : null;
  if (recoveryReply) {
    return recoveryReply;
  }

  if (context && weeklySummaryRegex.test(stripEmotionalPreface(input).toLowerCase())) {
    return buildWeeklySummaryReply(context);
  }

  const casualReply = buildCasualReply(input, state);
  if (casualReply) {
    return casualReply;
  }

  return state.currentMealItems.length
    ? buildContextualContinuityReply(state)
    : choosePhrase(input, ['Tell me what you ate.', 'What did you have?', 'Send the meal whenever you’re ready.']);
}

function extractFallbackItems(input: string, state: MealAssistantState): MealAssistantItem[] {
  // "1/2 c rice" -> "0.5 cup rice" before any amount is read.
  const normalized = stripConversationalLeadIn(stripEmotionalPreface(normalizeQuantityNotation(input)).toLowerCase());

  const noRemoveMatch = normalized.match(/^no\s+remove\s+(?:the\s+)?(.+)$/i);
  if (removeRegex.test(normalized) || noRemoveMatch) {
    const removeMatch = normalized.match(removeRegex);
    const target = noRemoveMatch?.[1] ?? removeMatch?.[1] ?? removeMatch?.[2] ?? '';
    return [
      {
        name: target,
        brand: null,
        quantity: 1,
        unit: null,
        modifiers: [],
        action: 'remove',
      },
    ];
  }

  const compact = normalized.replace(/[^a-z0-9]+/g, '');
  const restaurantCue = detectRestaurantCue(normalized);
  const brand = /\bquaker\b/.test(normalized)
    ? 'Quaker'
    : /\bdaisy\b/.test(normalized)
      ? 'Daisy'
      : /\barby'?s?\b|\barbys\b|\barby\b/.test(normalized)
        ? "Arby's"
        : /\bmcdoubles?\b|\bmcdonald|\bmc donald|\bmcd\b/.test(normalized) || compact.includes('mcdonalds')
        ? "McDonald's"
        : /\btaco bell\b/.test(normalized) || compact.includes('tacobell')
          ? 'Taco Bell'
          : /\bchick-fil-a\b|\bchick fil a\b|\bchic fil a\b/.test(normalized) || compact.includes('chicfila')
            ? 'Chick-fil-A'
            : /\bchipotle\b/.test(normalized)
              ? 'Chipotle'
              : /\bstarbucks\b/.test(normalized)
                ? 'Starbucks'
                : /\bsubway\b/.test(normalized)
                  ? 'Subway'
                  : /\bwhite castle\b/.test(normalized) || compact.includes('whitecastle')
                    ? 'White Castle'
                    : /\bpanda express\b/.test(normalized)
                      ? 'Panda Express'
                      : /\bpanera\b/.test(normalized)
                        ? 'Panera'
                        : /\bburger king\b/.test(normalized) || compact.includes('burgerking')
                          ? 'Burger King'
                          : /\bfairlife\b/.test(normalized)
                            ? 'Fairlife'
                            : /\bculver'?s\b/.test(normalized)
                              ? "Culver's"
                            : restaurantCue?.brand ?? null;

  const leadingServing = parseLeadingServingFood(input);
  const quantityMatch = normalized.match(quantityOnlyRegex) ?? normalized.match(directQuantityRegex);
  const quantity = leadingServing?.quantity ?? (quantityMatch ? parseCount(quantityMatch[1] ?? quantityMatch[0]) : 1);

  const knownListItems = buildKnownFallbackListItems(normalized, state);
  if (knownListItems.length > 1) {
    return knownListItems;
  }

  const stripped = leadingServing?.foodText
    ?? normalized
      .replace(/^(?:actually|make that|update that to|it was|that was|no,?|i meant|instead|and|also|plus|with)\s+/i, '')
      .replace(/^(?:i\s+had|i\s+ate|had|ate)\s+/i, '')
      .replace(/^(?:\d+(?:\.\d+)?|a half|half|three quarters?|a quarter(?! pounder)|quarter(?! pounder)|a|an|one|two|three|four|five|six|seven|eight|nine|ten)(?:\s*x)?\s+/i, '')
      .trim();

  const namedFallback = state.currentMealItems.at(-1)?.food_name ?? 'meal item';

  if (!stripped && state.currentMealItems.length) {
    return [
      {
        name: namedFallback,
        brand: null,
        quantity,
        unit: state.currentMealItems.at(-1)?.unit ?? null,
        modifiers: [],
        action: 'update',
      },
    ];
  }

  const explicitScopedModifiers = [...normalized.matchAll(/\b(?:no|without|hold the|extra|double|light)\s+([^,]+?)(?=\s+and\s+|\s*,|$)/g)]
    .map((match) => match[0].trim())
    .filter(Boolean);
  const modifierStart = stripped.match(/\s+(?:with\s+)?(?:no|without|hold the|extra|double|light)\s+.+$/i)?.index;
  const nameBeforeModifiers = modifierStart === undefined ? stripped : stripped.slice(0, modifierStart);
  const name = nameBeforeModifiers
    .replace(/\blow fat\b/g, 'cottage cheese')
    .replace(/\bwhite cheddar rice cakes?\b/g, 'rice cakes')
    .replace(brand ? new RegExp(`^${brand.replace(/[^a-z0-9]+/gi, '\\s+')}\\s*`, 'i') : /$^/, '')
    .replace(/\s+/g, ' ')
    .trim() || namedFallback;

  if (looksLikeRawConversationalFoodText(name, input) && !hasReviewableFoodSignal(name)) {
    return [];
  }

  const modifiers = [
    /white cheddar/.test(normalized) ? 'white cheddar' : null,
    /low fat/.test(normalized) ? 'low fat' : null,
    /double chicken/.test(normalized) ? 'double chicken' : null,
    /white rice/.test(normalized) ? 'white rice' : null,
    ...explicitScopedModifiers,
  ].filter((value): value is string => Boolean(value));

  return [
    {
      name,
      brand,
      quantity,
      unit: leadingServing?.unit ?? (/eggs?/.test(normalized) ? 'egg' : /rice cakes?/.test(normalized) ? 'cake' : /shake/.test(normalized) ? 'bottle' : /burger|butterburger|cheeseburger/.test(normalized) ? 'burger' : /protein bars?/.test(normalized) ? 'bar' : null),
      modifiers,
      action: state.pendingClarification || /^(?:no|actually|i meant|instead)\b/i.test(normalized) ? 'replace' : 'add',
    },
  ];
}

type FallbackListSpec = {
  pattern: RegExp;
  name: string | ((text: string) => string);
  unit: string | null | ((text: string) => string | null);
  quantity?: number | ((text: string) => number);
  brand?: string | null | ((text: string) => string | null);
  modifiers?: string[] | ((text: string) => string[]);
};

function valueFromSpec<T>(value: T | ((text: string) => T) | undefined, text: string, fallback: T): T {
  if (typeof value === 'function') {
    return (value as (text: string) => T)(text);
  }

  return value ?? fallback;
}

function readCountBeforeFromText(text: string, pattern: string, fallback: number) {
  const match = text.match(new RegExp(`\\b(\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|a|an)\\s+${pattern}\\b`, 'i'));
  return match ? parseCount(match[1] ?? String(fallback)) : fallback;
}

function readFlexibleCountBeforeFromText(text: string, pattern: string, fallback: number) {
  const match = text.match(new RegExp(`\\b(\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|a half|half|three quarters?|a quarter(?! pounder)|quarter(?! pounder)|a|an)\\s+${pattern}\\b`, 'i'));
  return match ? parseCount(match[1] ?? String(fallback)) : fallback;
}

function readOunceQuantityBeforeFood(text: string, pattern: string, fallback: number) {
  const match = text.match(new RegExp(`\\b(\\d+(?:\\.\\d+)?)\\s*(?:oz|ounce|ounces)\\s+${pattern}\\b`, 'i'));
  return match ? parseCount(match[1] ?? String(fallback)) : fallback;
}

function itemActionForFallbackListItem(name: string, normalized: string, state: MealAssistantState): MealAssistantItem['action'] {
  if (state.pendingClarification || /^(?:no|actually|i meant|instead)\b/i.test(normalized)) {
    return 'replace';
  }

  if (/\b(?:make|update|change)\b/i.test(normalized) && state.currentMealItems.some((current) => normalizeText(current.food_name).includes(normalizeText(name)))) {
    return 'update';
  }

  return 'add';
}

function buildFallbackIdentityModifiers(args: {
  name: string;
  brand: string | null;
  unit: string | null;
  explicitModifiers: string[];
}) {
  const modifiers = [...args.explicitModifiers];
  const guardrailTerms = [
    args.brand,
    args.name,
  ].filter((term): term is string => Boolean(term?.trim()));

  for (const term of guardrailTerms) {
    if (!modifiers.some((modifier) => modifier.toLowerCase() === `must include: ${term}`.toLowerCase())) {
      modifiers.push(`must include: ${term}`);
    }
  }

  if (args.unit && !modifiers.some((modifier) => /^serving default:/i.test(modifier))) {
    modifiers.push(`serving default: 1 ${args.unit}`);
  }

  return modifiers;
}

/** The uncertain food the last reply asked about, when this message is one of its offered choices. */
function pickedChoice(state: MealAssistantState, message: string) {
  if (!pendingChoicePhrase(state)) return null;
  const said = message.toLowerCase().replace(/[.!]+$/, '').replace(/^(?:it was|the|a|an)\s+/, '').trim();
  const index = state.currentMealItems.findIndex(isUncertainIdentity);
  const item = state.currentMealItems[index];
  const label = item?.alternates?.find(option => option.toLowerCase().replace(/^(?:a|an)\s+/, '') === said);
  return item && label ? { index, item, label } : null;
}

// "cauliflower rice" is not rice: a food noun right before the matched words makes it another food.
// The missing-food check then names it as Not counted instead of logging the wrong food.
function namesAnotherFood(text: string, pattern: RegExp) {
  const match = text.match(pattern);
  if (!match || match.index === undefined) return false;
  const before = text.slice(0, match.index).trim().split(/\s+/).pop() ?? '';
  return /^[a-z]+$/.test(before) && isFoodNoun(before) && isCommonFoodWord(before);
}

function buildKnownFallbackListItems(normalized: string, state: MealAssistantState): MealAssistantItem[] {
  const specs: FallbackListSpec[] = [
    { pattern: /\borange chicken\b/, name: 'Orange Chicken', brand: 'Panda Express', unit: 'serving' },
    { pattern: /\bbeijing beef\b/, name: 'Beijing Beef', brand: 'Panda Express', unit: 'serving' },
    { pattern: /\bchow mein\b/, name: 'Chow Mein', brand: 'Panda Express', unit: 'side' },
    {
      pattern: /\bgrilled chicken breasts?\b|\bchicken breasts?\b/,
      name: 'grilled chicken breast',
      unit: 'breast',
      quantity: (text) => readCountBeforeFromText(text, '(?:grilled\\s+)?chicken breasts?', 1),
      modifiers: (text) => /\bgrilled\b/.test(text) ? ['preparation: grilled'] : [],
    },
    { pattern: /\basparagus\b/, name: 'asparagus', unit: 'serving' },
    {
      pattern: /\bsirloin steak\b|\bsteak\b/,
      name: (text) => /\bsirloin\b/.test(text) ? 'sirloin steak' : 'steak',
      unit: (text) => /\b\d+(?:\.\d+)?\s*(?:oz|ounce|ounces)\s+(?:sirloin\s+)?steak\b/.test(text) ? 'oz' : 'serving',
      quantity: (text) => readOunceQuantityBeforeFood(text, '(?:sirloin\\s+)?steak', 1),
      modifiers: (text) => /\bmedium rare\b/.test(text) ? ['preparation: medium rare'] : [],
    },
    { pattern: /\bbaked potatoes?\b/, name: 'baked potato', unit: 'potato' },
    { pattern: /\bsour cream\b/, name: 'sour cream', unit: 'tbsp' },
    { pattern: /\bchives\b/, name: 'chives', unit: 'serving' },
    {
      pattern: /\bscrambled eggs?\b|\beggs?\b(?!\s+(?:rolls?|noodles?|whites?|salad|drop|nog|plant|bites?|mcmuffin|sandwich))/,
      name: (text) => /\bscrambled\b/.test(text) ? 'scrambled eggs' : /\bboiled eggs?\b/.test(text) ? 'boiled eggs' : 'eggs',
      unit: 'egg',
      // "a fried egg" is one egg: any preparation or size word may sit between the count and "egg".
      quantity: (text) => readCountBeforeFromText(text, '(?:(?:scrambled|fried|poached|(?:hard |soft )?boiled|over easy|sunny side up|large|medium|small|jumbo|whole)\\s+){0,2}eggs?', 2),
    },
    { pattern: /(?<!peanut\s)\bbutter\b|\bbuttered\b|\bcooked in butter\b|\bwith butter\b/, name: 'butter', unit: 'tbsp',
      // A US stick is 8 tablespoons. Read as one, it was 700 calories short.
      quantity: (text) => /\bsticks?\s+(?:of\s+)?(?:[a-z]+\s+)?butter\b/.test(text)
        ? 8 * readFlexibleCountBeforeFromText(normalizeQuantityNotation(text), '(?:a\\s+)?sticks?\\s+(?:of\\s+)?(?:[a-z]+\\s+)?butter', 1) : 1 },
    { pattern: /\bsourdough toast\b/, name: 'sourdough toast', unit: 'slice' },
    { pattern: /\btoast\b/, name: (text) => /\bsourdough\b/.test(text) ? 'sourdough toast' : 'toast', unit: 'slice',
      quantity: (text) => readCountBeforeFromText(text, '(?:(?:slices?|pieces?)\\s+(?:of\\s+)?)?(?:sourdough\\s+)?toast', 1) },
    { pattern: /\bstrawberry jam\b|\bjam\b/, name: (text) => /\bstrawberry\b/.test(text) ? 'strawberry jam' : 'jam', unit: 'tbsp' },
    { pattern: /\bgreek yogurt\b/, name: 'Greek yogurt', unit: 'cup',
      quantity: (text) => readFlexibleCountBeforeFromText(normalizeQuantityNotation(text),
        '(?:a\\s+)?cups?\\s+(?:of\\s+)?(?:(?:plain|nonfat|low fat)\\s+)*greek yogurt', 1) },
    { pattern: /\bblueberr(?:y|ies)\b/, name: 'blueberries', unit: 'serving' },
    { pattern: /\bgranola\b/, name: 'granola', unit: 'serving' },
    { pattern: /\bhoney\b/, name: 'honey', unit: 'tbsp' },
    { pattern: /\btaco bell\b.*\bcrunchwrap\b|\bcrunchwrap\b/, name: 'Crunchwrap', brand: 'Taco Bell', unit: 'wrap' },
    { pattern: /\bchips?\b/, name: 'chips', unit: 'serving', quantity: (text) => readFlexibleCountBeforeFromText(text, 'chips?', 1) },
    { pattern: /\brice cakes?\b/, name: 'rice cakes', unit: 'cake', quantity: (text) => readCountBeforeFromText(text, 'rice cakes?', 1) },
    { pattern: /\bpeanut butter\b(?!\s+cups?\b|\s+(?:and|&|n)\s+(?:jelly|jam)\b)/, name: 'peanut butter', unit: 'tbsp',
      quantity: (text) => readFlexibleCountBeforeFromText(normalizeQuantityNotation(text),
        '(?:tbsp|tablespoon)s?\\s+(?:of\\s+)?peanut butter', 1) },
    {
      pattern: /\bspicy chicken sandwich\b.*\bwendy'?s?\b|\bwendy'?s?\b.*\bspicy chicken sandwich\b/,
      name: 'spicy chicken sandwich',
      brand: "Wendy's",
      unit: 'sandwich',
    },
    {
      pattern: /\b(?:medium\s+)?fries?\b.*\bwendy'?s?\b|\bwendy'?s?\b.*\b(?:medium\s+)?fries?\b/,
      name: (text) => /\bmedium\b/.test(text) ? 'medium fries' : 'fries',
      brand: "Wendy's",
      unit: 'order',
    },
    {
      pattern: /\brice\b(?!\s*cakes?\b)/,
      // "kimchi fried rice" is fried rice, not plain white rice: keep the dish words in front of "rice".
      name: (text) => text.match(/\b(?:(?!cups?\b|of\b|and\b|with\b)[a-z]+ )?fried rice\b|\b(?:spanish|mexican|cilantro lime|coconut|jasmine|basmati|sticky|jollof|dirty|saffron|turmeric) rice\b/)?.[0]
        ?? text.match(/\b(?:cooked )?(?:(?:brown|white|wild) )?rice\b/)?.[0] ?? 'rice',
      unit: 'cup',
      quantity: (text) => readFlexibleCountBeforeFromText(normalizeQuantityNotation(text), 'cups?\\s+(?:of\\s+)?(?:cooked\\s+)?(?:(?:white|brown|wild|[a-z]+ fried|fried|spanish|mexican|cilantro lime|coconut|jasmine|basmati|sticky)\\s+)?rice', 1),
      modifiers: (text) => /\bcooked\b/.test(text) ? ['preparation: cooked'] : [],
    },
    { pattern: /\bbroccoli\b|\bbrocolli\b/, name: 'Broccoli', unit: 'cup',
      quantity: (text) => readFlexibleCountBeforeFromText(normalizeQuantityNotation(text), 'cups?\\s+(?:of\\s+)?(?:broccoli|brocolli)', 1) },
    { pattern: /\bavocado\b/, name: 'avocado', unit: 'avocado', quantity: /\bhalf\s+(?:an?\s+)?avocado\b/.test(normalized) ? 0.5 : 1 },
    { pattern: /\bsalsa\b/, name: 'salsa', unit: 'serving' },
    { pattern: /\bsalmon\b/, name: 'salmon', unit: 'serving' },
    { pattern: /\bpotatoes?\b/, name: 'potatoes', unit: 'cup', quantity: readCountBeforeFromText(normalized, 'cups?\\s+(?:of\\s+)?potatoes?', /\b2\s+cups?\b.*\bpotatoes?\b|\bpotatoes?\b.*\b2\s+cups?\b/.test(normalized) ? 2 : 1) },
    { pattern: /\bdiet coke\b|\bdiet cooe\b/, name: 'Diet Coke', brand: 'Coca-Cola', unit: 'can' },
    { pattern: /\bcoke zero\b/, name: 'Coke Zero', unit: 'can' },
  ];

  const seen = new Set<string>();
  return specs
    .filter((spec) => spec.pattern.test(normalized) && !namesAnotherFood(normalized, spec.pattern))
    .map((spec) => {
      const name = valueFromSpec(spec.name, normalized, 'food');
      const brand = valueFromSpec(spec.brand, normalized, null);
      const unit = valueFromSpec(spec.unit, normalized, null);
      const explicitModifiers = valueFromSpec(spec.modifiers, normalized, []);
      const modifiers = buildFallbackIdentityModifiers({ name, brand, unit, explicitModifiers });
      return {
        name,
        brand,
        quantity: valueFromSpec(spec.quantity, normalized, 1),
        unit,
        modifiers: amountUnstatedBefore(normalized, spec.pattern) ? [...modifiers, UNSTATED_AMOUNT] : modifiers,
        action: itemActionForFallbackListItem(name, normalized, state),
      };
    })
    .filter((item) => {
      const key = normalizeText(`${item.brand ?? ''} ${item.name}`);
      if (seen.has(key)) {
        return false;
      }
      seen.add(key);
      return true;
    });
}

function buildFallbackDecompositionItemsForMessage(message: string, state: MealAssistantState) {
  const items = buildKnownFallbackListItems(stripConversationalLeadIn(stripEmotionalPreface(message).toLowerCase()), state);
  const restaurant = detectRestaurantCue(message)?.brand ?? null;
  if (!restaurant || !items.length || items.some((item) => item.brand === restaurant)) {
    return items;
  }

  const contextualItemIndex = items.findIndex((item) => !/^(?:butter|sour cream|chives|jam|honey|salsa|sauce|cheese|lettuce|rice|chips?)$/i.test(item.name));
  if (contextualItemIndex < 0) return items;
  return items.map((item, index) => index === contextualItemIndex
    ? {
        ...item,
        brand: restaurant,
        modifiers: [...new Set([...item.modifiers, `must include: ${restaurant}`])],
      }
    : item);
}

function classifyFallback({ message, state }: MealAssistantRunInput): MealAssistantModelOutput {
  const normalized = stripEmotionalPreface(message).toLowerCase();
  const hasActiveMeal = state.currentMealItems.length > 0;

  if (greetingRegex.test(normalized) && !hasActiveMeal) {
    return {
      intent: 'greeting',
      assistant_reply: choosePhrase(normalized, ['Hey, what are we logging?', 'Hey, what did you eat?', 'I’m here. What did you have?']),
      items: [],
      corrections: [],
      should_lookup_nutrition: false,
      should_save_meal: false,
      should_ask_clarification: false,
      clarification_question: null,
      confidence: 'high',
    };
  }

  if (reviewRegex.test(normalized) && hasActiveMeal) {
    return {
      intent: 'meal_review',
      assistant_reply: 'Here’s what I have so far.',
      items: [],
      corrections: [],
      should_lookup_nutrition: false,
      should_save_meal: false,
      should_ask_clarification: false,
      clarification_question: null,
      confidence: 'high',
    };
  }

  if (!hasActiveMeal && isRecentSavedMealUndoCommand(message)) {
    return {
      intent: 'delete_command',
      assistant_reply: state.saved
        ? 'I will not log that as food. If that meal was just saved, I can remove the saved entry from the app.'
        : 'I will not log that as food. There is no active meal here to delete.',
      items: [],
      corrections: [],
      should_lookup_nutrition: false,
      should_save_meal: false,
      should_ask_clarification: false,
      clarification_question: null,
      confidence: 'high',
    };
  }

  if (editRegex.test(normalized) && hasActiveMeal) {
    return {
      intent: 'edit_command',
      assistant_reply: 'Sure, tell me what you want to change.',
      items: [],
      corrections: [],
      should_lookup_nutrition: false,
      should_save_meal: false,
      should_ask_clarification: false,
      clarification_question: null,
      confidence: 'high',
    };
  }

  if (negatedSaveRegex.test(normalized) || isSaveReviewQuestion(message)) {
    const negatedLog = /\b(?:do not|don't|dont|never|not)\s+log\b/i.test(normalized);
    return {
      intent: 'meal_review',
      assistant_reply: negatedSaveRegex.test(normalized)
        ? (negatedLog
          ? 'Got it — I won’t log it. The current review stays unchanged.'
          : 'No problem — I won’t save it. The review stays here if you want to adjust it.')
        : 'You can save it after the serving sizes look right. Want me to adjust anything first?',
      items: [],
      corrections: [],
      should_lookup_nutrition: false,
      should_save_meal: false,
      should_ask_clarification: false,
      clarification_question: null,
      confidence: 'high',
    };
  }

  if (hasAffirmativeSaveCommand(normalized)) {
    return {
      intent: 'save_meal',
      assistant_reply: 'Saved.',
      items: [],
      corrections: [],
      should_lookup_nutrition: false,
      should_save_meal: true,
      should_ask_clarification: false,
      clarification_question: null,
      confidence: 'high',
    };
  }

  if (startNewRegex.test(normalized)) {
    return {
      intent: 'start_new_meal',
      assistant_reply: 'Okay, starting fresh.',
      items: [],
      corrections: [],
      should_lookup_nutrition: false,
      should_save_meal: false,
      should_ask_clarification: false,
      clarification_question: null,
      confidence: 'high',
    };
  }

  if (comparisonRegex.test(normalized)) {
    return {
      intent: 'comparison_question',
      assistant_reply: 'Let me compare that.',
      items: [],
      corrections: [],
      should_lookup_nutrition: false,
      should_save_meal: false,
      should_ask_clarification: false,
      clarification_question: null,
      confidence: 'medium',
    };
  }

  if (followUpMacroRegex.test(normalized) || (hasActiveMeal && /\b(?:carbs?|fat|protein|calories?)\b/i.test(normalized) && (/\?/.test(normalized) || /^(?:what'?s|what is|what are|how much|how many)\b/.test(normalized)))) {
    return {
      intent: 'macro_question',
      assistant_reply: 'Let me check that.',
      items: [],
      corrections: [],
      should_lookup_nutrition: false,
      should_save_meal: false,
      should_ask_clarification: false,
      clarification_question: null,
      confidence: 'high',
    };
  }

  if (isRecommendationRequestMessage(normalized) || isRecommendationFollowUpMessage(message, state)) {
    return {
      intent: 'recommendation_request',
      assistant_reply: 'I’ve got a few ideas.',
      items: [],
      corrections: [],
      should_lookup_nutrition: false,
      should_save_meal: false,
      should_ask_clarification: false,
      clarification_question: null,
      confidence: 'medium',
    };
  }

  if (clarificationMetaQuestionRegex.test(normalized.trim().replace(/[.!]+$/g, ''))) {
    return {
      intent: 'clarification_meta_question',
      assistant_reply: 'Useful details are amount, serving size, brand or restaurant, and ingredients. For example: “1 cup cottage cheese” or “Quest BBQ protein chips.”',
      items: [],
      corrections: [],
      should_lookup_nutrition: false,
      should_save_meal: false,
      should_ask_clarification: false,
      clarification_question: null,
      confidence: 'high',
    };
  }

  if ((casualRegex.test(normalized) && !hasFoodAfterConversationalLeadIn(message)) || (offTopicRegex.test(normalized) && !hasStrongFoodSignal(normalized))) {
    return {
      intent: 'casual_message',
      assistant_reply: buildFallbackReply(message, state),
      items: [],
      corrections: [],
      should_lookup_nutrition: false,
      should_save_meal: false,
      should_ask_clarification: false,
      clarification_question: null,
      confidence: 'medium',
    };
  }


  if (negativeFeedbackRegex.test(normalized) || confusionComplaintRegex.test(normalized)) {
    return {
      intent: 'complaint_repair',
      action: 'complaint_repair',
      assistant_reply: buildFallbackReply(message, state),
      items: [],
      corrections: [],
      should_lookup_nutrition: false,
      should_save_meal: false,
      should_ask_clarification: false,
      clarification_question: null,
      confidence: 'high',
    };
  }

  if (removeRegex.test(normalized)) {
    return {
      intent: 'remove_item',
      assistant_reply: 'Got it.',
      items: extractFallbackItems(message, state),
      corrections: [],
      should_lookup_nutrition: false,
      should_save_meal: false,
      should_ask_clarification: false,
      clarification_question: null,
      confidence: 'high',
    };
  }

  if (state.pendingClarification && /^(?:no|actually|i meant|instead|they were|it was)\b/i.test(normalized)) {
    const items = extractFallbackItems(message, state);
    return {
      intent: 'correction',
      assistant_reply: 'Got it.',
      items,
      corrections: [{ target: state.pendingClarification, change: message }],
      should_lookup_nutrition: true,
      should_save_meal: false,
      should_ask_clarification: false,
      clarification_question: null,
      confidence: 'high',
    };
  }

  if (state.pendingClarification) {
    return {
      intent: 'clarification_answer',
      assistant_reply: 'Got it.',
      items: extractFallbackItems(message, state),
      corrections: [],
      should_lookup_nutrition: true,
      should_save_meal: false,
      should_ask_clarification: false,
      clarification_question: null,
      confidence: 'high',
    };
  }

  if (/\b(?:from|at)\s+chipotle\b/i.test(normalized) && hasActiveMeal) {
    const currentItem = state.currentMealItems.at(-1);
    const currentName = currentItem?.food_name ?? 'meal item';
    return {
      intent: 'correction',
      assistant_reply: 'That helps — I’ll treat it like Chipotle.',
      items: [{
        name: currentName,
        brand: 'Chipotle',
        quantity: currentItem?.quantity ?? 1,
        unit: currentItem?.unit ?? null,
        modifiers: ['restaurant source'],
        action: 'replace',
      }],
      corrections: [{ target: currentName, change: message }],
      should_lookup_nutrition: true,
      should_save_meal: false,
      should_ask_clarification: false,
      clarification_question: null,
      confidence: 'high',
    };
  }

  if (quantityOnlyRegex.test(normalized) && hasActiveMeal) {
    const items = extractFallbackItems(message, state);
    return {
      intent: 'quantity_change',
      assistant_reply: 'Updated.',
      items,
      corrections: [{ target: state.currentMealItems.at(-1)?.food_name ?? 'current item', change: message }],
      should_lookup_nutrition: false,
      should_save_meal: false,
      should_ask_clarification: false,
      clarification_question: null,
      confidence: 'high',
    };
  }

  if (/^(?:no|actually|i meant|instead|not )\b/i.test(normalized)) {
    const items = extractFallbackItems(message, state);
    return {
      intent: 'correction',
      assistant_reply: 'Got it.',
      items,
      corrections: [{ target: state.currentMealItems.at(-1)?.food_name ?? 'current item', change: message }],
      should_lookup_nutrition: true,
      should_save_meal: false,
      should_ask_clarification: false,
      clarification_question: null,
      confidence: 'high',
    };
  }

  if (!hasReviewableFoodSignal(normalized) && !quantityOnlyRegex.test(normalized) && !directQuantityRegex.test(normalized)) {
    return {
      intent: 'unknown',
      assistant_reply: hasActiveMeal
        ? choosePhrase(`${normalized}:${state.currentMealItems.length}`, [
          buildContextualContinuityReply(state),
          'I couldn’t read that as a food change, so I kept the current meal as-is.',
          'No food change made — your current review is still intact.',
        ])
        : 'I need a recognizable food and amount before I can estimate that.',
      items: [],
      corrections: [],
      should_lookup_nutrition: false,
      should_save_meal: false,
      should_ask_clarification: false,
      clarification_question: null,
      confidence: 'low',
    };
  }

  // Without a model, an edit we couldn't apply ("swap the toast for a bagel", "light ranch actually",
  // "the toast was sourdough") must never become a new meal named after the sentence. Keep the meal and ask.
  const liveMeal = hasActiveMeal && !state.saved;
  if (liveMeal && fallbackEditLike(normalized)) {
    const names = state.currentMealItems.map(item => item.food_name).join(', ');
    const question = `I couldn't make that change, so I kept ${names}. Tell me which food and what it should be, like "swap the toast for a bagel".`;
    return {
      intent: 'unknown',
      assistant_reply: question,
      items: [],
      corrections: [],
      should_lookup_nutrition: false,
      should_save_meal: false,
      should_ask_clarification: false,
      clarification_question: null,
      confidence: 'low',
    };
  }

  const items = extractFallbackItems(message, state);

  return {
    // Another food during an unsaved meal adds to it. Dropping the meal under review loses what the person entered.
    intent: hasActiveMeal && (continuationRegex.test(normalized) || (liveMeal && !startsAnotherMeal(normalized))) ? 'add_to_current_meal' : 'new_food_item',
    assistant_reply: 'Got it.',
    items,
    corrections: [],
    should_lookup_nutrition: true,
    should_save_meal: false,
    should_ask_clarification: false,
    clarification_question: null,
    confidence: 'medium',
  };
}

function fallbackEditLike(normalized: string) {
  // "replace with a McDouble" names no target: that replaces the whole meal, which the caller already handles.
  if (/^(?:replace|swap)\s+(?:it\s+|that\s+|everything\s+|it all\s+|all\s+)?(?:with|for)\b/.test(normalized)) return false;
  return /^(?:swap|replace|switch|change|use|sub|substitute)\b/.test(normalized)
    || /\binstead\b/.test(normalized)
    || /\bactually[.!]*$/.test(normalized)
    || /^(?:make it |it was |make that )?(?:a |an |the )?(?:small|medium|large|regular|xl|extra large|kids?|junior|jumbo|light|lite|diet|decaf)[.!]*$/.test(normalized)
    || /^(?:the|my|that|it|those|they|this)\b(?:\s+[a-z]+){0,3}\s+(?:was|were|is|are)\b/.test(normalized);
}

function startsAnotherMeal(normalized: string) {
  return /\b(?:new meal|next meal|another meal|for (?:breakfast|lunch|dinner|a snack)|at (?:breakfast|lunch|dinner)|later|yesterday|tonight|this (?:morning|afternoon|evening))\b/.test(normalized);
}

/**
 * "a banana" or "1 banana" while eggs and toast are under review is another food for that meal. Without
 * this, the no-model path read it as a new meal (losing the eggs) or as a count for the toast.
 */
function asAdditionToLiveMeal(message: string, state: MealAssistantState) {
  if (!state.currentMealItems.length || state.saved || state.pendingClarification || state.editingMealId) return message;
  const normalized = stripEmotionalPreface(message).toLowerCase().trim();
  // "Nachos" on its own is a food too. One bare word ("chicken") may describe what's already there, so only a plural counts.
  const counted = /^(?:a|an|one|two|three|four|five|six|some|\d+(?:\.\d+)?|half(?: an?)?)\s+\S/.test(normalized);
  const bare = !counted && !state.activeQuestion && !state.lastAssistantQuestion && /^[a-z]+(?: [a-z]+){0,2}$/.test(normalized) && singularFood(normalized.split(' ').at(-1)!) !== normalized.split(' ').at(-1);
  if (!counted && !(bare && usdaNamedRow(normalized, message))) return message;
  if (continuationRegex.test(normalized) || fallbackEditLike(normalized) || startsAnotherMeal(normalized)
    || isQuestionLikeText(normalized) || hasAffirmativeSaveCommand(normalized) || removeRegex.test(normalized)
    || /\b(?:i meant|meant|oops|sorry|wrong|my bad|not)\b/.test(normalized)
    || isNonFoodDialogueMessage(message) || parseCountOnlyCorrection(message)
    || !(bare || hasStrongFoodSignal(normalized) || usdaNamedRow(normalized, message))) return message;
  const words = new Set(normalizeText(normalized).split(' ').map(word => word.replace(/(?:es|s)$/, '')).filter(word => word.length >= 3));
  const namesLoggedFood = state.currentMealItems.some(item => normalizeText(item.food_name).split(' ')
    .some(token => token.length >= 3 && words.has(token.replace(/(?:es|s)$/, ''))));
  return namesLoggedFood ? message : `add ${message.trim()}`;
}

const LONG_LIST_MIN_PARTS = 6;
const LONG_LIST_CHUNK_SIZE = 3;
const MAX_MERGED_ITEMS = 12;

// "thanksgiving dinner: turkey, mashed potatoes, gravy, ..." -> ["turkey, mashed potatoes, gravy", ...].
// Only comma or semicolon lists of six or more foods qualify; "mac and cheese" stays whole.
export function splitLongFoodList(message: string): string[] | null {
  const colon = message.indexOf(':');
  const header = colon >= 0 ? message.slice(0, colon) : '';
  const body = colon >= 0 && header.length <= 40 && !/[,;]/.test(header) ? message.slice(colon + 1) : message;
  const parts = body
    .split(/[,;\n]/)
    .map((part) => part.trim().replace(/^(?:and|plus|also|then)\s+/i, '').replace(/[.!]+$/, '').trim())
    .filter(Boolean);
  if (parts.length < LONG_LIST_MIN_PARTS) return null;

  const chunks: string[] = [];
  for (let index = 0; index < parts.length; index += LONG_LIST_CHUNK_SIZE) {
    chunks.push(parts.slice(index, index + LONG_LIST_CHUNK_SIZE).join(', '));
  }
  return chunks;
}

// One structured parse of a ten-food plate runs past the parser timeout, and the weak fallback
// then logs one or two foods. Parse a long list in small chunks at once and merge the foods.
async function runChunkedFoodIntelligence(input: MealAssistantRunInput): Promise<FoodIntelligenceOutcome | null> {
  const chunks = input.state.pendingClarification ? null : splitLongFoodList(input.message);
  if (!chunks) return null;

  const outcomes = await Promise.all(chunks.map((chunk) => runOpenAIFoodIntelligence({ ...input, message: chunk })));
  const values: FoodIntelligenceResult[] = [];
  let model = '';
  for (const outcome of outcomes) {
    // Never log part of a plate as if it were all of it.
    if (!outcome.ok) return null;
    values.push(outcome.value);
    model = outcome.model;
  }

  const [first] = values;
  const merged: FoodIntelligenceResult = {
    ...first,
    action: values.some((value) => value.action === 'create_pending_meal') ? 'create_pending_meal' : first.action,
    confidence: Math.min(...values.map((value) => value.confidence)),
    ambiguity: values.find((value) => value.ambiguity.isAmbiguous)?.ambiguity ?? first.ambiguity,
    items: values.flatMap((value) => value.items).slice(0, MAX_MERGED_ITEMS),
  };
  return { ok: true, value: merged, model };
}

async function classifyWithModel(input: MealAssistantRunInput, trace?: FoodPipelineTrace): Promise<MealAssistantModelOutput> {
  const startedAt = Date.now();
  // Once the question is on its way, index the food lists the answer will need. Any earlier would hold the question up.
  const warm = setTimeout(() => void warmFoodTables(), 250);
  const intelligence = await (async () => await runChunkedFoodIntelligence(input) ?? runOpenAIFoodIntelligence(input))()
    .finally(() => clearTimeout(warm));
  if (trace) {
    trace.decisionPath = intelligence.ok ? 'model' : 'fallback';
    recordOpenAIIntent(trace, {
      succeeded: intelligence.ok,
      model: intelligence.ok ? intelligence.model : getOpenAIMealModel().name,
      failureReason: intelligence.ok ? null : intelligence.reason,
      durationMs: Date.now() - startedAt,
    });
  }
  if (intelligence.ok) {
    return mapFoodIntelligenceToMealAssistantDecision(intelligence.value, input.message);
  }

  return classifyFallback(input);
}

async function classifyWithoutModel(input: MealAssistantRunInput, trace?: FoodPipelineTrace): Promise<MealAssistantModelOutput> {
  if (trace) trace.decisionPath = 'fallback';
  return classifyFallback(input);
}

async function generateAssistantReplyWithModel(args: Parameters<AssistantReplyGenerator>[0]) {
  if (!getServerOpenAIApiKey() || typeof window !== 'undefined') {
    return null;
  }

  const client = new OpenAI({ apiKey: getServerOpenAIApiKey() as string, timeout: getOpenAIReplyTimeoutMs(), maxRetries: 0 });
  const totals = sumTotals(args.mealItems);

  try {
    const completion = await client.chat.completions.create({
      model: getOpenAIMealModel().name,
      temperature: 0.35,
      messages: [
        {
          role: 'system',
          content: [
            'You are MacroMesh, a calm premium food logging assistant.',
            'Rewrite the draft into one concise, natural user-facing reply.',
            'Use the final app action exactly as truth. Do not invent foods, calories, or edits.',
            'Do not log anything new for recommendation, nutrition, clarification, rejection, casual, or unknown intents.',
            'For quantity-change actions, keep the reply focused on the correction itself. Do not mention source labels, USDA, restaurant databases, or that a lookup happened.',
            'Recommendation and proactive replies should sound calm, personalized, and low-pressure, never naggy or influencer-style.',
            'Never say only "Got it" or "Okay". Never mention internal JSON, lookups, routing, or guardrails.',
            'Keep it mobile-friendly: usually one sentence, two short sentences max.',
          ].join('\n'),
        },
        {
          role: 'user',
          content: JSON.stringify({
            latest_user_message: args.input.message,
            intent: args.decision.intent,
            assistant_reply_goal: args.decision.assistant_reply_goal ?? null,
            draft_reply: args.draftReply,
            action: {
              saved: args.saved,
              clarification_question: args.clarificationQuestion,
              removed_targets: args.removedTargets,
              should_lookup_nutrition: args.decision.should_lookup_nutrition,
              should_mutate_pending_meal: args.decision.should_mutate_pending_meal ?? null,
            },
            final_meal_items: args.mealItems.map((item) => ({
              food_name: item.food_name,
              quantity: item.quantity,
              unit: item.unit,
              calories: Math.round(item.calories),
              protein: Math.round(item.protein),
              source_label: getSourceLabel(item),
            })),
            meal_totals: {
              calories: Math.round(totals.calories),
              protein: Math.round(totals.protein),
              carbs: Math.round(totals.carbs),
              fat: Math.round(totals.fat),
            },
            daily_context: {
              remaining_calories: getRemainingCalories(args.context),
              remaining_protein: getRemainingProtein(args.context),
              today_meal_count: args.context.todayMealCount ?? null,
              nutrition_preferences: args.context.nutritionPreferences ?? null,
            },
            conversation_state: {
              last_assistant_reply: args.input.state.lastAssistantReply ?? null,
              pending_clarification: args.input.state.pendingClarification ?? null,
              previous_intent: args.input.state.previousIntent ?? null,
              active_topic: args.input.state.activeTopic ?? null,
            },
          }),
        },
      ],
    });

    const text = completion.choices[0]?.message?.content?.trim();
    return text ? sanitizeAssistantText(text) : null;
  } catch {
    return null;
  }
}

function applyRemovedItems(currentItems: ParsedFoodItem[], itemsToRemove: MealAssistantItem[]) {
  const removedTargets: string[] = [];
  const nextItems = [...currentItems];

  for (const removal of itemsToRemove) {
    const target = removal.brand ? `${removal.brand} ${removal.name}` : removal.name;
    const index = findItemIndex(nextItems, target);
    if (index >= 0) {
      removedTargets.push(nextItems[index].food_name);
      nextItems.splice(index, 1);
    }
  }

  return { nextItems, removedTargets };
}

/** Words around a food that say when, where or how the person ate it ("had", "after work", "pls"). */
const labelChatter = new Set(['add', 'i', 'had', 'ate', 'just', 'got', 'grabbed', 'myself', 'a', 'an', 'the', 'my', 'some', 'can', 'u', 'you', 'log', 'pls', 'please',
  'lol', 'lmao', 'btw', 'rn', 'today', 'earlier', 'yesterday', 'tonight', 'now', 'real', 'quick', 'at', 'from', 'for', 'after', 'before', 'on', 'the', 'way',
  'home', 'work', 'school', 'class', 'gym', 'post', 'pre', 'lunch', 'dinner', 'breakfast', 'brunch', 'noon', 'morning', 'night', 'situation', 'snacking',
  'made', 'lil', 'little', 'snack', 'meal', 'prep', 'leftovers', 'this', 'that', 'it', 'in', 'of', 'weighed', 'out', 'drive', 'thru', 'stopped', 'ate', 'all',
  'straight', 'tossed', 'bag', 'freezer', 'mall', 'checkout', 'store', 'lunchbox', 'wok', 'bowl', 'plate', 'packed', 'too', 'also', 'and', 'oh', 'ok']);

/** "had four bk chicken strips after work" -> "four bk chicken strips": chatter trimmed from both ends, never from the middle. */
function tidyFallbackLabel(label: string) {
  const words = label.split(/\s+/).filter(Boolean);
  // Amounts and measures are not part of the food's name: "2 cups popcorn" is Popcorn, "1/2 cup refried beans" is Refried Beans.
  const isChatter = (word: string, index: number) => !(/^quarter$/i.test(word) && /^pounders?$/i.test(words[index + 1] ?? '')) && (labelChatter.has(word.toLowerCase().replace(/[^a-z]/g, '')) || /^(?:\d+(?:[./]\d+)?|\/\d+|\d+\/\d+)(?:g|grams?|oz|ml)?$/i.test(word)
    || /^(?:g|grams?|oz|ounces?|ml|cups?|tbsps?|tablespoons?|tsps?|teaspoons?|bowls?|glass(?:es)?|mugs?|handfuls?|dollops?|scoops?|of|half|quarter|third|an?)$/i.test(word));
  let start = 0;
  let end = words.length;
  // "it was the ..." and "that ..." answer a question about a logged food: those stay whole for the answer handlers.
  if (/^(?:it|that|this|the|was)$/i.test(words[0] ?? '')) start = words.length;
  while (start < end && isChatter(words[start]!, start)) start += 1;
  if (start >= end) start = 0;
  while (end > start && isChatter(words[end - 1]!, end - 1)) end -= 1;
  return words.slice(start, end).join(' ');
}

/** One 35 g wing (USDA FNDDS 2706056, 257 kcal per 100 g). */
const oneWing = { calories: 90, protein: 8, carbs: 0.5, fat: 6.5, fiber: 0, sugar: 0, sodium: 200 };

function inferFallbackNutrition(normalized: string) {
  // 6 oz of battered fish and 5 oz of fries from USDA. The word "chips" alone had made it a bag of chips.
  if (/\bfish (?:and|n) chips\b/.test(normalized)) return { calories: 835, protein: 31, carbs: 85, fat: 42, fiber: 6, sugar: 1, sodium: 1100 };
  // McDonald's US nutrition (Quarter Pounder with Cheese 520 kcal; without cheese 420 kcal). Still an estimate.
  if (/\bquarter pounder\b|\bqpc\b/.test(normalized)) {
    return /\b(?:no|without) cheese\b/.test(normalized) || (!/\bcheese\b|\bqpc\b/.test(normalized))
      ? { calories: 420, protein: 26, carbs: 41, fat: 18, fiber: 2, sugar: 10, sodium: 750 }
      : { calories: 520, protein: 30, carbs: 42, fat: 26, fiber: 2, sugar: 10, sodium: 1140 };
  }
  // Per nugget (USDA FNDDS chicken nuggets, about 16 g each): the count multiplies it.
  if (/\b(?:chicken\s+)?(?:mc)?nuggets?\b/.test(normalized)) {
    return { calories: 48, protein: 2.5, carbs: 3, fat: 3, fiber: 0.2, sugar: 0, sodium: 90 };
  }
  if (/\bdiet\s+coke\b|\bcoke\s+zero\b|\bzero\s+sugar\b/.test(normalized)) {
    return { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 45 };
  }
  // A 12 oz can of regular soda. "Rum and coke" and a root beer float are something else.
  if (/^(?:(?:a|an|one|my|some|can|cans|bottle|of|regular|cold|\d+)\s+)*(?:coke|coca cola|cola|pepsi|sprite|dr\s*pepper|doctor pepper|root beer|7\s?up|fanta|mountain dew|soda)$/.test(normalized.trim())) {
    return { calories: 140, protein: 0, carbs: 39, fat: 0, fiber: 0, sugar: 39, sodium: 45 };
  }
  if (/\byogurt\b/.test(normalized)) {
    return { calories: 150, protein: 12, carbs: 18, fat: 3, fiber: 0, sugar: 12, sodium: 90 };
  }
  if (/\bsmoothie\b/.test(normalized)) {
    return { calories: 300, protein: 12, carbs: 48, fat: 6, fiber: 5, sugar: 32, sodium: 120 };
  }
  if (/\bbacon\b/.test(normalized)) {
    return { calories: 90, protein: 6, carbs: 0, fat: 7, fiber: 0, sugar: 0, sodium: 340 };
  }
  if (/\beggs?\b(?!\s+(?:rolls?|noodles?|nog|plant|drop))/.test(normalized)) {
    return { calories: 70, protein: 6, carbs: 0.5, fat: 5, fiber: 0, sugar: 0, sodium: 70 };
  }
  if (/\btoast\b/.test(normalized)) {
    return { calories: 100, protein: 4, carbs: 19, fat: 1, fiber: 2, sugar: 2, sodium: 160 };
  }
  if (/\bgranola\b/.test(normalized)) {
    return { calories: 140, protein: 4, carbs: 24, fat: 4, fiber: 3, sugar: 8, sodium: 40 };
  }
  if (/\bgummy\s+worms?\b|\bgummy\s+candy\b/.test(normalized)) {
    return { calories: 140, protein: 2, carbs: 30, fat: 1, fiber: 1, sugar: 22, sodium: 20 };
  }
  if (/\b(?:candy|candies|candy bars?|chocolate bars?|skittles?|snickers?|mms?)\b/.test(normalized)) {
    return { calories: 250, protein: 1, carbs: 55, fat: 3, fiber: 1, sugar: 45, sodium: 35 };
  }
  if (/\bprotein\s+bars?\b/.test(normalized)) {
    return { calories: 220, protein: 20, carbs: 22, fat: 8, fiber: 5, sugar: 4, sodium: 220 };
  }
  if (/\b(?:kombucha|fermented tea)\b/.test(normalized)) {
    return { calories: 70, protein: 0, carbs: 16, fat: 0, fiber: 0, sugar: 14, sodium: 15 };
  }
  if (/\bpopcorn\b/.test(normalized)) {
    return { calories: 140, protein: 3, carbs: 18, fat: 7, fiber: 3, sugar: 1, sodium: 180 };
  }
  if (/\basparagus\b/.test(normalized)) {
    return { calories: 40, protein: 4, carbs: 7, fat: 0.4, fiber: 3.5, sugar: 2.5, sodium: 20 };
  }
  if (/\bchives\b/.test(normalized)) {
    return { calories: 1, protein: 0, carbs: 0.1, fat: 0, fiber: 0, sugar: 0, sodium: 0 };
  }
  if (/(?<!peanut\s)\bbutter\b|\bcooked in butter\b|\bwith butter\b/.test(normalized)) {
    return { calories: 100, protein: 0, carbs: 0, fat: 11, fiber: 0, sugar: 0, sodium: 90 };
  }
  // One cup of ready-to-eat soup (USDA FDC canned tomato soup about 90 kcal, chicken noodle about 80).
  if (/\btomato soup\b|\btomato bisque\b/.test(normalized)) {
    return { calories: 90, protein: 2, carbs: 18, fat: 1, fiber: 1.5, sugar: 10, sodium: 650 };
  }
  if (/\bchicken noodle soup\b/.test(normalized)) {
    return { calories: 80, protein: 5, carbs: 9, fat: 2.5, fiber: 1, sugar: 1, sodium: 700 };
  }
  // A grilled cheese sandwich: 2 slices bread, 2 slices cheese, butter (USDA FNDDS about 400 kcal).
  if (/\bgrilled cheese\b/.test(normalized)) {
    return { calories: 400, protein: 15, carbs: 33, fat: 23, fiber: 2, sugar: 4, sodium: 900 };
  }
  // 2 tbsp (USDA FDC: hummus 30 g, about 70 kcal).
  if (/\bhummus\b/.test(normalized)) {
    return { calories: 70, protein: 2, carbs: 5, fat: 5, fiber: 2, sugar: 0, sodium: 115 };
  }
  // 2 tbsp (USDA FDC: cream cheese 29 g, about 100 kcal).
  if (/\bcream cheese\b/.test(normalized) && !/\bbagels?\b/.test(normalized)) {
    return { calories: 100, protein: 2, carbs: 2, fat: 10, fiber: 0, sugar: 1, sodium: 90 };
  }
  // One medium plain bagel, about 105 g (USDA FDC: 277 kcal).
  if (/\bbagels?\b(?!\s+bites?)/.test(normalized) && !/\b(?:sandwich|cream cheese|lox|egg|bacon)\b/.test(normalized)) {
    return { calories: 277, protein: 11, carbs: 55, fat: 1.5, fiber: 2.4, sugar: 6, sodium: 450 };
  }
  if (/\bjam\b/.test(normalized)) {
    return { calories: 50, protein: 0, carbs: 13, fat: 0, fiber: 0, sugar: 10, sodium: 0 };
  }
  if (/\bsalad\b/.test(normalized)) {
    const dressingCalories = /\branch|dressing\b/.test(normalized) ? 140 : 0;
    return { calories: 320 + dressingCalories, protein: 18, carbs: 18, fat: 18 + (dressingCalories ? 14 : 0), fiber: 5, sugar: 6, sodium: 620 };
  }
  if (/\bsub\b|\bfootlong\b|\b6\s*inch\b/.test(normalized)) {
    const isFootlong = /\bfootlong\b/.test(normalized);
    return { calories: isFootlong ? 800 : 430, protein: isFootlong ? 36 : 19, carbs: isFootlong ? 92 : 48, fat: isFootlong ? 32 : 16, fiber: isFootlong ? 8 : 4, sugar: isFootlong ? 12 : 6, sodium: isFootlong ? 1700 : 900 };
  }
  // An order of them. Counted wings are priced one by one below.
  if (/\bwings?\b/.test(normalized)) {
    return { calories: 650, protein: 42, carbs: 18, fat: 44, fiber: 1, sugar: 2, sodium: 1450 };
  }
  if (/\bbreadsticks?\b/.test(normalized)) {
    return { calories: 300, protein: 8, carbs: 48, fat: 8, fiber: 2, sugar: 4, sodium: 680 };
  }
  // Sauce alone is per cup of sauce (USDA marinara about 66 kcal a half cup), not a plate of pasta.
  if (/\b(?:marinara|pasta sauce|spaghetti sauce|tomato sauce|pizza sauce)\b/.test(normalized) && !/\b(?:spaghetti|pasta|penne|noodles?)\b(?!\s+sauce)/.test(normalized)) {
    return { calories: 140, protein: 4, carbs: 21, fat: 4, fiber: 4, sugar: 12, sodium: 900 };
  }
  if (/\bspaghetti\b|\bpasta\b|\bmarinara\b/.test(normalized)) {
    return { calories: 460, protein: 14, carbs: 78, fat: 10, fiber: 5, sugar: 10, sodium: 720 };
  }
  if (/\bburrito\b|\bwrap\b/.test(normalized)) {
    return { calories: 540, protein: 28, carbs: 58, fat: 22, fiber: 6, sugar: 5, sodium: 1050 };
  }
  if (/\bburger\b|\bwhopper\b/.test(normalized)) {
    return { calories: 560, protein: 28, carbs: 42, fat: 30, fiber: 3, sugar: 8, sodium: 950 };
  }
  if (/\bbreakfast sandwich\b/.test(normalized)) {
    return { calories: 430, protein: 22, carbs: 36, fat: 22, fiber: 2, sugar: 5, sodium: 900 };
  }
  if (/\bsandwich\b/.test(normalized)) {
    return { calories: 460, protein: 26, carbs: 42, fat: 18, fiber: 3, sugar: 6, sodium: 850 };
  }
  if (/\bfries?\b|\bfry\b/.test(normalized)) {
    return { calories: 320, protein: 4, carbs: 43, fat: 15, fiber: 5, sugar: 0, sodium: 470 };
  }
  if (/\bpizza\b/.test(normalized)) {
    return { calories: 285, protein: 12, carbs: 36, fat: 10, fiber: 2, sugar: 3, sodium: 640 };
  }
  if (/\bchips?\b/.test(normalized)) {
    return { calories: 160, protein: 2, carbs: 15, fat: 10, fiber: 1, sugar: 1, sodium: 170 };
  }
  if (/\bbowl\b/.test(normalized)) {
    return { calories: 620, protein: 32, carbs: 64, fat: 22, fiber: 8, sugar: 6, sodium: 980 };
  }
  return { ...unmatchedFallbackNutrition };
}

/** No food category matched: a placeholder, never an estimate of the named food. */
const unmatchedFallbackNutrition = { calories: 300, protein: 15, carbs: 35, fat: 12, fiber: 4, sugar: 6, sodium: 500, unmatched: true as const };

function clarificationQuestionFingerprint(question: string) {
  return normalizeFoodText(question).replace(/\d+(?:\.\d+)?/g, '#');
}

function buildClarificationDetails(message: string, question: string, previous?: PendingClarificationDetails | null): PendingClarificationDetails {
  const normalized = normalizeFoodText(stripEmotionalPreface(message));
  const leadingServing = parseLeadingServingFood(message);
  const knownFields = { ...(previous?.knownFields ?? {}) };
  const missingFields = [...(previous?.missingFields ?? [])];
  const identityText = leadingServing?.foodText
    ?? normalized
      .replace(/^(?:a|an|one|two|three|four|five|six|\d+(?:\.\d+)?)\s+(?:bottle|bottles|bag|bags|serving|servings)\s+(?:of\s+)?/i, '')
      .trim();
  const brand = /\bgt'?s\b/i.test(message)
    ? "GT's"
    : /\blesser\s*evil\b/i.test(message)
      ? 'LesserEvil'
      : null;

  if (leadingServing) {
    knownFields.quantity = String(leadingServing.quantity);
    knownFields.unit = leadingServing.unit ?? 'serving';
  }
  if (/\b(?:bottle|bottles)\b/.test(normalized)) knownFields.unit = 'bottle';
  // Only what the question asked for is missing. A bag or bottle in the message doesn't need its printed size.
  if (/\b(?:size|ounces?|oz)\b/i.test(question) && /\bbottles?\b/i.test(question)) {
    if (!missingFields.includes('volumePerBottle')) missingFields.push('volumePerBottle');
  }
  if (/\bweight\b/i.test(question)) {
    if (!missingFields.includes('servingWeight')) missingFields.push('servingWeight');
  }

  return {
    itemId: previous?.itemId ?? null,
    itemIdentity: {
      brand: previous?.itemIdentity?.brand ?? brand,
      canonicalName: previous?.itemIdentity?.canonicalName ?? identityText,
    },
    knownFields,
    missingFields,
    question,
    turnCount: (previous?.turnCount ?? 0) + 1,
    lastQuestionFingerprint: clarificationQuestionFingerprint(question),
  };
}

function buildClarificationQuestionFromDetails(details: PendingClarificationDetails) {
  if (details.missingFields.includes('volumePerBottle')) {
    return 'About how big was each bottle? "Normal size" is fine, or say the ounces.';
  }
  if (details.missingFields.includes('servingWeight')) {
    return 'About how much was it? "Normal size" is fine, or say the ounces or grams.';
  }
  return details.question;
}

function parseClarificationMeasurement(message: string) {
  const match = normalizeFoodText(message).match(/(\d+(?:\.\d+)?)\s*(oz|ounce|ounces|ml|milliliters?|g|grams?)\b/);
  if (!match) return null;
  return `${match[1]} ${match[2]}`;
}

function clarificationAnswerItem(state: MealAssistantState, details: PendingClarificationDetails): MealAssistantItem | null {
  const identity = details.itemIdentity?.canonicalName ?? state.currentMealText ?? '';
  if (!identity.trim()) return null;
  const quantity = Number(details.knownFields.quantity ?? 1);
  const unit = details.knownFields.unit ?? 'serving';
  return {
    name: identity.replace(/^(?:a|an|one|two|three|four|five|six|\d+(?:\.\d+)?)\s+(?:of\s+)?/i, '').trim(),
    brand: details.itemIdentity?.brand ?? null,
    quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 1,
    unit,
    modifiers: [],
    action: 'replace',
  };
}

function parseStructuredClarificationReply(message: string, state: MealAssistantState) {
  const details = state.pendingClarificationDetails;
  if (!details || !details.missingFields.length) return null;
  const normalized = normalizeFoodText(message);
  const nextDetails: PendingClarificationDetails = {
    ...details,
    knownFields: { ...details.knownFields },
    missingFields: [...details.missingFields],
    turnCount: details.turnCount + 1,
  };
  const quantityMatch = normalized.match(/^(\d+(?:\.\d+)?|one|two|three|four|five|six)\s+(bottles?|bags?|servings?)\b/);
  if (quantityMatch) {
    nextDetails.knownFields.quantity = String(parseCount(quantityMatch[1]));
    nextDetails.knownFields.unit = quantityMatch[2].replace(/s$/, '');
  }
  const measurement = parseClarificationMeasurement(message);
  if (measurement && nextDetails.missingFields.includes('volumePerBottle')) {
    nextDetails.knownFields.volumePerBottle = measurement;
    nextDetails.missingFields = nextDetails.missingFields.filter((field) => field !== 'volumePerBottle');
  }
  if (measurement && nextDetails.missingFields.includes('servingWeight')) {
    nextDetails.knownFields.servingWeight = measurement;
    nextDetails.missingFields = nextDetails.missingFields.filter((field) => field !== 'servingWeight');
  }
  if (/^(?:one|1)\s+serving\b/.test(normalized)) {
    nextDetails.knownFields.quantity = '1';
    nextDetails.knownFields.unit = 'serving';
  }

  if (nextDetails.knownFields.quantity || nextDetails.knownFields.unit || measurement) {
    nextDetails.question = buildClarificationQuestionFromDetails(nextDetails);
    nextDetails.lastQuestionFingerprint = clarificationQuestionFingerprint(nextDetails.question);
    return {
      details: nextDetails,
      item: nextDetails.missingFields.length ? null : clarificationAnswerItem(state, nextDetails),
      question: nextDetails.missingFields.length ? nextDetails.question : null,
    };
  }

  return null;
}

function isScopedFoodModifierMessage(message: string) {
  const normalized = normalizeFoodText(message);
  const hasModifier = /\b(?:with\s+)?(?:no|without|hold the|extra|double|light)\s+(?:bun|cheese|mayo|mayonnaise|sauce|dressing|rice|onions?|mushrooms?|bacon|meat|sugar|salt)\b/.test(normalized);
  const isWholeActionNegation = /\b(?:do not|don't|dont|never)\s+(?:log|save|add|track)\b/.test(normalized);
  return hasModifier && !isWholeActionNegation && hasStrongFoodSignal(normalized);
}

function buildScopedModifierItems(message: string, state: MealAssistantState): MealAssistantItem[] {
  const normalized = stripEmotionalPreface(message).toLowerCase();
  const brand = /\bculver'?s\b/.test(normalized)
    ? "Culver's"
    : /\bfive guys\b/.test(normalized)
      ? 'Five Guys'
      : null;
  const quantityMatch = normalized.match(/^(?:one|a|an|two|three|four|five|\d+(?:\.\d+)?)\s+/);
  const quantity = quantityMatch ? parseCount(quantityMatch[0].trim()) : 1;
  const unit = /\bburger|butterburger|cheeseburger\b/.test(normalized) ? 'burger' : null;
  const modifierMatches = [...normalized.matchAll(/\b(?:no|without|hold the|extra|double|light)\s+([^,]+?)(?=\s+and\s+|\s*,|$)/g)]
    .map((match) => match[0].trim())
    .filter(Boolean);
  const existing = extractFallbackItems(message, state);
  if (existing.length) {
    return existing.map((item) => ({
      ...item,
      brand: item.brand ?? brand,
      quantity: item.quantity || quantity,
      unit: item.unit ?? unit,
      modifiers: [...new Set([...item.modifiers, ...modifierMatches])],
      action: 'add' as const,
    }));
  }

  const strippedName = normalized
    .replace(/^(?:one|a|an|two|three|four|five|\d+(?:\.\d+)?)\s+/i, '')
    .replace(/\s+(?:with\s+)?(?:no|without|hold the|extra|double|light)\s+.+$/i, '')
    .replace(brand ? new RegExp(`^${brand.replace(/[^a-z0-9]+/gi, '\\s+')}\\s*`, 'i') : /$^/, '')
    .trim();
  if (!strippedName) return [];
  return [{ name: strippedName, brand, quantity, unit, modifiers: modifierMatches, action: 'add' }];
}

function quantityFactorForFallback(item: MealAssistantItem | undefined) {
  const quantity = item?.quantity && item.quantity > 0 ? item.quantity : 1;
  const unit = item?.unit?.toLowerCase() ?? '';
  if (/^(?:g|gram|grams)$/.test(unit)) {
    return Math.max(0.1, quantity / 100);
  }
  if (/^(?:oz|ounce|ounces)$/.test(unit)) {
    return Math.max(0.1, quantity / 4);
  }
  if (/^(?:cup|cups|serving|servings|count|counts|sandwich|burger|sub|wrap|bowl|order|slice|slices)$/.test(unit)) {
    return Math.min(quantity, 8);
  }
  // "half a bagel" is half of one; a whole count up to 8 multiplies.
  return quantity >= 0.25 && quantity <= 8 ? quantity : 1;
}

function scaleFallbackNutrition(nutrition: ReturnType<typeof inferFallbackNutrition>, factor: number) {
  return {
    unmatched: 'unmatched' in nutrition,
    calories: Math.round(nutrition.calories * factor),
    protein: Math.round(nutrition.protein * factor * 10) / 10,
    carbs: Math.round(nutrition.carbs * factor * 10) / 10,
    fat: Math.round(nutrition.fat * factor * 10) / 10,
    fiber: Math.round(nutrition.fiber * factor * 10) / 10,
    sugar: Math.round(nutrition.sugar * factor * 10) / 10,
    sodium: Math.round(nutrition.sodium * factor),
  };
}

function buildReviewableFallbackEstimate(message: string, items: MealAssistantItem[]): ParsedFoodItem | null {
  const normalized = normalizeFoodText(message);
  if (!hasReviewableFoodSignal(normalized) || correctionCueRegex.test(normalized) || removeRegex.test(normalized)) {
    return null;
  }

  // A length describes one sandwich or pizza, never six or twelve servings.
  const dimension = /^(?:\d+|six|twelve)[ -]*(?:inch(?:es)?\b|["”])/i.test(message.trim());
  const primaryItem = dimension ? undefined : items[0];
  const rawLabel = cleanOriginalFoodName(message)
    .replace(/^(?:log|add|track)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  const itemLabel = primaryItem ? buildHumanFoodNameFromAssistantItem(primaryItem) : rawLabel;
  // "6 piece chicken nuggets" shows as 6 x "Chicken Nuggets", not "6 6 Piece Chicken Nuggets".
  const displayName = titleCaseFoodLabel(tidyFallbackLabel(withoutPackage(rawLabel).replace(/^(?:\d+(?:\.\d+)?|two|three|four|five|six|seven|eight|nine|ten|twelve)\s*(?:-?\s*(?:piece|pc|pcs|count|ct)\b)?\s*/i, '')) || itemLabel || 'Food estimate');
  const quantity = primaryItem?.quantity && primaryItem.quantity > 0 ? primaryItem.quantity : 1;
  const normalizedQuery = normalizeFoodQuery(message);
  const unit = dimension ? 'serving' : primaryItem?.unit?.trim() || normalizedQuery.quantityUnit || normalizedQuery.unitHint || (/\bnuggets?\b/.test(normalized) ? 'piece' : 'serving');
  // Weighed wings have no known piece size here, so they stay uncounted like any other weighed guess.
  const countedWings = quantity > 1 && /\bwings?\b/.test(normalized) && /^(?:piece|pieces|pc|pcs|wings?|count|ct|serving|servings)$/i.test(unit);
  // Nuggets and counted wings are estimated per piece, so "20 nuggets" is 20 of them (the general factor caps at 8).
  const perPiece = /\b(?:chicken\s+)?(?:mc)?nuggets?\b/.test(normalized) || countedWings;
  // A weight ("200 g chicken nuggets") is converted to pieces at about 16 g a nugget, never read as a count.
  const gramsPerUnit: Record<string, number> = { g: 1, gram: 1, grams: 1, kg: 1000, oz: 28.35, ounce: 28.35, ounces: 28.35, lb: 453.6, lbs: 453.6, pound: 453.6, pounds: 453.6 };
  const weightGrams = gramsPerUnit[unit.toLowerCase()] ? quantity * gramsPerUnit[unit.toLowerCase()]! : null;
  const isCountUnit = /^(?:piece|pieces|pc|pcs|nuggets?|wings?|count|ct|serving|servings)$/i.test(unit);
  const factor = perPiece && weightGrams
    ? Math.min(Math.max(weightGrams / 16, 1), 50)
    : perPiece && isCountUnit
      ? Math.min(Math.max(quantity, 1), 50)
      : quantityFactorForFallback(primaryItem);
  const { unmatched, ...nutrition } = scaleFallbackNutrition(countedWings ? oneWing : inferFallbackNutrition(normalized), factor);
  // USDA's own table may have exactly this food ("nachos" beside a coke), which beats any placeholder.
  const known = unmatched ? usdaNamedRow(mealDescription(message), message) : null;
  if (known) return known;
  // These numbers are per serving of an unknown weight, so "150 g pasta" or "1 oz chips" can't be scaled from them.
  // A placeholder (no food category matched) isn't an estimate of the food at all. Neither may show a number:
  // the food goes on the card as Needs Review and not counted, so the total never includes a made-up value.
  // One dish-sized guess can stand for one serving; "3 pancakes" at 3 x 300 multiplies a guess into a wrong total.
  if ((unmatched && (!isDishSizedFood(displayName) || factor > 1)) || (weightGrams && !perPiece)) {
    // "Nachos" beside a coke: USDA's table has exactly that food, so it isn't uncounted.
    const row = notCountedRow(dimension ? titleCaseFoodLabel(rawLabel) : displayName, message, message, { quantity, unit });
    placeholderEstimates.add(row);
    return row;
  }

  const estimate: ParsedFoodItem = {
    food_name: dimension ? titleCaseFoodLabel(rawLabel) : displayName,
    quantity,
    unit,
    ...nutrition,
      notes: 'Reviewable fallback estimate because no source-backed nutrition match was available. Confirm restaurant, serving, and modifiers before saving.',
    is_trusted: false,
    source_type: 'AI_ESTIMATE',
    source_name: 'AI estimate',
    confidence_label: 'Estimated',
    match_type: 'ai_estimate',
    matched_query: itemLabel || rawLabel || message,
    original_user_text: message,
    provider_used: null,
    used_ai_fallback: true,
    catalog_food_id: null,
    confidence: 0.55,
  };
  // A dish-sized placeholder is kept only for a food we can name a kind of; an unknown name still asks.
  if (unmatched) placeholderEstimates.add(estimate);
  return estimate;
}

/**
 * A dish, baked good or entree ("corn dog", "homemade chili", "apple crisp") is about one 300 kcal
 * serving, so a dish-sized estimate is honest. A vegetable, fruit, drink, bar, condiment or cheese stick
 * is not: 300 for green beans (about 35) or a Quest bar (about 190) is a made-up number, so those foods
 * are left uncounted on the card instead of carrying it. A drink sold by its brand ("Red Bull") is a drink.
 */
const notDishSized = /\b(?:green beans?|string beans?|beans? sprouts?|asparagus|broccoli|cauliflower|carrots?|celery|cucumbers?|lettuce|greens|spinach|kale|cabbage|zucchini|squash|peppers?|onions?|tomato(?:es)?|mushrooms?|corn on the cob|cob|peas|radish(?:es)?|beets?|eggplant|okra|sprouts|salad greens|apples?|bananas?|oranges?|pears?|peach(?:es)?|plums?|grapes?|berries|strawberr(?:y|ies)|raspberr(?:y|ies)|melon|watermelon|cantaloupe|pineapple|mango(?:es)?|kiwis?|cherr(?:y|ies)|clementines?|tangerines?|[a-z]*berr(?:y|ies)|fruit|water|juice|soda|pop|tea|coffee|latte|milk|drink|beverage|shake|smoothie|lemonade|seltzer|kombucha|beer|wine|seltzer|energy drink|bars?|sticks?|string cheese|cheese sticks?|yogurt|sauce|dressing|ranch|ketchup|mustard|mayo|mayonnaise|syrup|honey|jam|jelly|salsa|dip|hummus|gum|candy|mints?|crackers?|pretzels?|popcorn|nuts|almonds|cashews|peanuts|seeds|jerky|egg|eggs|toast|rice cakes?|lentils|chickpeas|croutons|tortillas?|chips|fries|potato(?:es)?|(?<!fried )rice|pasta|noodles|oatmeal|cereal|granola|^(?:shredded |sliced |american |cheddar |swiss |mozzarella |parmesan |pepper jack |provolone )?cheese|pepperoni|bacon|sausage|ham|turkey|butter|cream cheese|sour cream|guac(?:amole)?|avocado|olives?)$/i;
/** A product type anywhere in the name ("Quest Bar Cookies And Cream", "Sweet Tea From McDonald's") sets its size. */
const productTypes = /\b(?:bars?|tea|juice|coffee|latte|soda|drink|shake|smoothie|yogurt|milk|water|lemonade|energy)\b/i;
function isDishSizedFood(name: string) {
  const text = normalizeText(name).trim();
  return !notDishSized.test(text) && !productTypes.test(text) && !detectBrands(text).some((brand) => brand.kind === 'beverage');
}

/** Fallback rows whose numbers are a placeholder because no food category matched. */
const placeholderEstimates = new WeakSet<ParsedFoodItem>();

/** "corn dog" or "banana bread" names a kind of food, so a dish-sized estimate is honest. "lays" or "zorblax" does not. */
function namesKnownFoodKind(name: string) {
  return normalizeText(name).split(' ').some(word => word.length >= 3 && (isCommonFoodWord(word) || /^bars?$/.test(word)));
}

/** Tyler's rule: never log a food we can't identify. Ask what it is instead of inventing numbers. */
function unknownFoodQuestion(name: string) {
  // "Soup" is a food we know, just not which one.
  if (!name.includes(' ') && isCommonFoodWord(name.toLowerCase())) return `What kind of ${name.toLowerCase()} was it, and about how much did you have?`;
  return `I don't have nutrition for ${name.toLowerCase()} yet. What is it most like, or how many calories does the label say?`;
}

const statedCaloriesPattern = /^(?:(?:no|oh|wait|actually|oops|sorry|well)\s+)*(?:(?:the\s+)?([a-z][a-z ]*?)\s+(?:was|were|is|are|had)\s+|(?:it|that|they|those|this)\s*(?:s|was|were|is|are)?\s+|(?:it s|its|that s|thats)\s+)?(?:(?:about|around|roughly|like|only|actually|~)\s*)*(\d{1,4})\s*(?:k?cals?|calories|kcal)(?:\s+(?:total|in total|each|actually))?$/;

/** "140 calories", "the eggs were 140 cal": set that food's calories and scale its macros. Ask when the food is unclear. */
function buildStatedCaloriesEdit(input: MealAssistantRunInput, currentItems: ParsedFoodItem[]): MealAssistantResponse | null {
  const text = input.message.toLowerCase().replace(/[^a-z0-9.~\s]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\.+$/, '');
  // "about 400" on two KIND bars is not 400 bars. Ask what the number is.
  const bare = text.match(/^(?:(?:about|around|roughly|like|maybe|~)\s*)*(\d{2,4})$/)?.[1];
  if (bare && Number(bare) > 24) {
    const question = `Is ${bare} the calories or the grams? Say "${bare} calories" or "${bare} grams" and I'll update it.`;
    return buildDirectResponse({ intent: 'meal_review', assistantReply: question, nextState: input.state, message: input.message, activeQuestion: question });
  }
  const match = text.match(statedCaloriesPattern);
  // The answer to "Which food was 140 calories?" names the food.
  const asked = match ? null : input.state.activeQuestion?.match(/^Which food was (\d+) calories\?/)?.[1];
  if (!match && !asked) return null;
  const calories = Number(match ? match[2] : asked);
  if (!(calories >= 1 && calories <= 5000)) return null;
  const said = (match ? match[1] : text.replace(/^(?:the|it was the|it was|that was the)\s+/, ''))?.trim();
  const named = said && !/^(?:it|that|they|those|this|which|what)$/.test(said) ? said : undefined;
  if (asked && (!named || !findNamedServingTargets(named, currentItems).length)) return null;
  const targets = named ? findNamedServingTargets(named, currentItems) : [];
  const index = named ? (targets.length === 1 ? targets[0]!.index : -1) : currentItems.length === 1 ? 0 : -1;
  if (index < 0) {
    const question = `Which food was ${calories} calories? ${currentItems.map(item => item.food_name).join(', ')}?`;
    const reply = buildDirectResponse({ intent: 'meal_review', assistantReply: question, nextState: input.state, message: input.message, activeQuestion: question });
    return { ...reply, should_ask_clarification: true, clarification_question: question };
  }
  const item = currentItems[index]!;
  const scale = item.calories > 0 ? calories / item.calories : 0;
  const scaled = (value: number | null | undefined) => Math.round((value ?? 0) * scale * 10) / 10;
  const updated: ParsedFoodItem = {
    ...item,
    calories,
    protein: scaled(item.protein),
    carbs: scaled(item.carbs),
    fat: scaled(item.fat),
    fiber: scaled(item.fiber),
    sugar: scaled(item.sugar),
    sodium: scaled(item.sodium),
    notes: [item.notes, `You said ${calories} calories, so protein, carbs and fat were scaled to match. Check them against the label.`].filter(Boolean).join(' '),
    is_trusted: false,
    source_type: 'AI_ESTIMATE',
    source_name: 'Your calories',
    confidence_label: 'Estimated',
    match_type: 'ai_estimate',
    review_status: undefined,
    catalog_food_id: null,
  };
  const nextItems = currentItems.map((entry, position) => (position === index ? updated : entry));
  const baseState: MealAssistantState = {
    ...input.state,
    currentMealItems: nextItems,
    currentMealText: buildMealTextFromItems(nextItems),
    userCorrections: [...input.state.userCorrections, input.message],
    confidenceScore: getConfidenceScore(nextItems),
    pendingClarification: null,
    pendingClarificationDetails: null,
    lastAssistantQuestion: null,
    activeQuestion: null,
    saved: false,
  };
  const nextState = createReadyPendingMeal({ state: baseState, items: nextItems, rawText: baseState.currentMealText, replace: true });
  return buildDirectResponse({
    intent: 'correction',
    assistantReply: `Set ${item.food_name} to ${calories} calories. About ${Math.round(sumTotals(nextItems).calories)} calories total.`,
    nextState,
    message: input.message,
  });
}

/** One serving of a product the message names in full: "hot cheetos", "1 serving of Cheetos Crunchy Flamin' Hot". */
function catalogProductNamed(message: string) {
  const product = normalizeText(message).replace(/^(?:i\s+)?(?:just\s+)?(?:had|ate|drank)\s+/, '').replace(/^(?:1|a|an|one|some)\s+(?:serving of\s+)?/, '');
  const canned = product.replace(/^cans?\s+(?:of\s+)?/, '');
  const food = getCatalogFoods().find((row) => row.brand && ` ${product} `.includes(` ${normalizeText(row.brand)} `) && [row.canonicalName, ...row.aliases].some((alias) => normalizeText(alias) === (row.servingUnit === 'can' ? canned : product)));
  return food ? scaleCatalogFood(food, food.servingQuantity, food.servingUnit) : null;
}

function shouldCreateReviewableFallbackForMessage(message: string, state: MealAssistantState) {
  const normalized = normalizeFoodText(stripEmotionalPreface(message));
  if (!normalized || !hasReviewableFoodSignal(normalized)) {
    return false;
  }

  if (
    state.pendingClarification ||
    isQuestionLikeText(normalized) ||
    hasAffirmativeSaveCommand(normalized) ||
    isSaveReviewQuestion(normalized) ||
    removeRegex.test(normalized) ||
    isNonFoodDialogueMessage(message)
  ) {
    return false;
  }

  return !state.currentMealItems.length || state.saved || continuationRegex.test(normalized);
}

function buildReviewableFallbackFoodResponse(
  input: MealAssistantRunInput,
  context: MealAssistantContext,
  intent?: MealAssistantModelOutput['intent'],
) {
  if (!shouldCreateReviewableFallbackForMessage(input.message, input.state)) {
    return null;
  }

  const normalizedMessage = normalizeFoodText(input.message);
  if (
    shouldAskPizzaPortion(input.message, extractFallbackItems(input.message, input.state)) ||
    /\b(?:snickers|skittles|m&ms?|mms?|candy|candies|candy bars?)\b/i.test(normalizedMessage) ||
    detectKnownFoodEstimatesWithTrustedRestaurantFallback(input.message, input.state.mealType).length ||
    (
      messageHasRestaurantCue(normalizedMessage) &&
      normalizedMessage !== normalizeText(input.message) &&
      detectKnownFoodEstimatesWithTrustedRestaurantFallback(normalizedMessage, input.state.mealType).length
    )
  ) {
    return null;
  }

  // "add 2 cups marinara": the amount follows the add word, so read the food phrase without it.
  const foodText = input.message.replace(/^\s*(?:(?:and|also|plus|add|i also had|and i had|throw in)\s+)+/i, '');
  const fallbackItems = extractFallbackItems(foodText, input.state);
  const fallbackEstimate = buildReviewableFallbackEstimate(foodText, fallbackItems);
  if (!fallbackEstimate) {
    return null;
  }
  const drinks = countedDrinks(foodText);
  if (drinks) return buildDirectFoodEstimateResponse({ input, state: input.state, items: [drinks], context, intent: 'new_food_item' });
  const product = placeholderEstimates.has(fallbackEstimate) ? catalogProductNamed(foodText) : null;
  if (product) return buildDirectFoodEstimateResponse({ input, state: input.state, items: [{ ...product, original_user_text: input.message }], context, intent: 'new_food_item' });
  // A placeholder is not an estimate of the named food: ask instead, unless a meal under review would be lost.
  if (placeholderEstimates.has(fallbackEstimate) && !namesKnownFoodKind(fallbackEstimate.food_name) && !(input.state.currentMealItems.length && !input.state.saved)) {
    return buildInitialClarificationResponse(input, unknownFoodQuestion(fallbackEstimate.food_name));
  }

  return buildDirectFoodEstimateResponse({
    input,
    state: input.state,
    items: [fallbackEstimate],
    intent: intent ?? (input.state.currentMealItems.length && !input.state.saved ? 'add_to_current_meal' : 'new_food_item'),
    context,
  });
}

type ResolveAssistantItemsResult = {
  items: ParsedFoodItem[];
  clarificationQuestion: string | null;
};

type ResolveAssistantItemsOptions = {
  fallbackOnItemClarification?: boolean;
  forceFoodItems?: boolean;
  preferTrustedPackagedMatches?: boolean;
};

function extractModifierTerms(item: MealAssistantItem, prefix: string) {
  return item.modifiers
    .map((modifier) => {
      const normalized = modifier.trim();
      const match = normalized.match(new RegExp(`^${prefix}:\\s*(.+)$`, 'i'));
      return match?.[1]?.trim() ?? null;
    })
    .filter((term): term is string => Boolean(term));
}

function resolvedItemIdentityText(items: ParsedFoodItem[]) {
  return normalizeFoodText(items.map((item) => [
    item.food_name,
    item.source_name,
    item.notes,
    item.matched_query,
    item.original_user_text,
  ].filter(Boolean).join(' ')).join(' '));
}

function termAppearsInResolvedText(term: string, resolvedText: string) {
  const normalizedTerm = normalizeFoodText(term);
  if (!normalizedTerm) {
    return true;
  }

  return normalizedTerm
    .split(/\s+/)
    .filter((token) => token.length > 1)
    .every((token) => resolvedText.includes(token));
}

function resolvedItemsViolateGuardrails(item: MealAssistantItem, resolvedItems: ParsedFoodItem[]) {
  if (!resolvedItems.length) {
    return false;
  }

  const resolvedText = resolvedItemIdentityText(resolvedItems);
  const mustNotMatchTerms = extractModifierTerms(item, 'must not match');
  if (mustNotMatchTerms.some((term) => termAppearsInResolvedText(term, resolvedText))) {
    return true;
  }

  const mustIncludeTerms = extractModifierTerms(item, 'must include');
  if (mustIncludeTerms.length && mustIncludeTerms.some((term) => !termAppearsInResolvedText(term, resolvedText))) {
    return true;
  }

  return false;
}

function removeInternalGuardrailModifiers(item: MealAssistantItem): MealAssistantItem {
  const defaulted = amountIsDefault(item) ? [UNSTATED_AMOUNT] : [];
  return {
    ...item,
    modifiers: [
      ...item.modifiers
        .map(modifierTextForLookup)
        .filter((modifier): modifier is string => Boolean(modifier)),
      // Kept so the lookup knows the amount was a default; buildItemLookupText leaves it out of the text.
      ...defaulted,
    ],
  };
}

function extractUserVisibleModifiers(message: string) {
  const normalized = normalizeFoodText(message);
  const modifiers: string[] = [];

  if (/\b(?:no|without|hold)\s+bun\b|\blettuce wrapped\b|\blettuce wrap\b/.test(normalized)) {
    modifiers.push('no bun');
  }
  if (/\b(?:no|without|hold)\s+cheese\b/.test(normalized)) {
    modifiers.push('no cheese');
  }
  if (/\b(?:no|without|hold)\s+ketchup\b/.test(normalized)) {
    modifiers.push('no ketchup');
  }
  if (/\b(?:no|without|hold)\s+pickles?\b/.test(normalized)) {
    modifiers.push('no pickles');
  }
  if (/\b(?:no|without|hold)\s+dressing\b/.test(normalized)) {
    modifiers.push('no dressing');
  }
  if (/\b(?:no|without|hold)\s+sugar\b/.test(normalized)) {
    modifiers.push('no sugar');
  }
  if (/\bextra\s+(?:grilled\s+)?onions?\b/.test(normalized)) {
    modifiers.push(/\bextra\s+grilled\s+onions?\b/.test(normalized) ? 'extra grilled onions' : 'extra onions');
  }
  if (/\b(?:extra\s+)?mushrooms?\b/.test(normalized)) {
    modifiers.push(/\bextra\s+mushrooms?\b/.test(normalized) ? 'extra mushrooms' : 'mushrooms');
  }
  if (/\bdouble\s+chicken\b/.test(normalized)) {
    modifiers.push('double chicken');
  }
  if (/\b(?:no|without|hold)\s+rice\b/.test(normalized)) {
    modifiers.push('no rice');
  }
  if (/\b(?:no|without|hold)\s+mayo\b/.test(normalized)) {
    modifiers.push('no mayo');
  }
  if (/\blight\s+mayo\b/.test(normalized)) {
    modifiers.push('light mayo');
  }
  if (/\bextra\s+sauce\b/.test(normalized)) {
    modifiers.push('extra sauce');
  }

  return Array.from(new Set(modifiers));
}

function itemCanCarryUserModifier(item: ParsedFoodItem, modifier: string) {
  const normalizedName = normalizeFoodText(item.food_name);
  if (/bun|cheese|ketchup|pickles?|mayo|onions?|mushrooms?|sauce/.test(modifier)) {
    return /\b(?:burgers?|cheeseburgers?|sandwich(?:es)?|whoppers?|baconators?|mcdoubles?|big macs?|wraps?)\b/.test(normalizedName);
  }
  if (/dressing/.test(modifier)) {
    return /\b(?:salad|greens?|bowl)\b/.test(normalizedName);
  }
  if (/sugar/.test(modifier)) {
    return /\b(?:coffee|tea|drink|beverage)\b/.test(normalizedName);
  }
  if (/chicken|rice/.test(modifier)) {
    return /\b(?:bowl|salad|burrito|chipotle)\b/.test(normalizedName);
  }
  return true;
}

function applyUserModifiersToResolvedItems(message: string, items: ParsedFoodItem[]) {
  const modifiers = extractUserVisibleModifiers(message);
  if (!modifiers.length) {
    return items;
  }

  return items.map((item) => {
    const applicableModifiers = modifiers.filter((modifier) => itemCanCarryUserModifier(item, modifier));
    if (!applicableModifiers.length) {
      return item;
    }

    let nextItem: ParsedFoodItem = {
      ...item,
      requested_modifiers: applicableModifiers,
      notes: [
        item.notes,
        `User modifiers preserved: ${applicableModifiers.join(', ')}.`,
      ].filter(Boolean).join(' '),
      matched_query: item.matched_query ?? message,
      original_user_text: item.original_user_text ?? message,
    };

    // A patty, or anything with under 15 g of carbs, was sized without a bun already.
    const hasBun = !/^patt(?:y|ies)$/i.test(nextItem.unit ?? '') && nextItem.carbs >= 15 * Math.max(1, nextItem.quantity);
    if (applicableModifiers.includes('no bun') && hasBun) {
      nextItem = {
        ...nextItem,
        calories: Math.max(0, Math.round((nextItem.calories - 150 * nextItem.quantity) * 10) / 10),
        protein: Math.max(0, Math.round((nextItem.protein - 4 * nextItem.quantity) * 10) / 10),
        carbs: Math.max(0, Math.round((nextItem.carbs - 28 * nextItem.quantity) * 10) / 10),
        fat: Math.max(0, Math.round((nextItem.fat - 2 * nextItem.quantity) * 10) / 10),
        sodium: Math.max(0, Math.round(nextItem.sodium - 250 * nextItem.quantity)),
        confidence_label: 'Needs Review',
        is_trusted: false,
        review_status: 'required',
        modifier_resolution: 'estimated',
        notes: `${nextItem.notes} Adjusted for no bun using a conservative standard-bun subtraction; review before saving.`,
      };
    }

    if (applicableModifiers.includes('no cheese') && !/adjusted for no cheese/i.test(nextItem.notes ?? '')) {
      nextItem = {
        ...nextItem,
        food_name: /without cheese/i.test(nextItem.food_name) ? nextItem.food_name : `${nextItem.food_name} without cheese`,
        calories: Math.max(0, Math.round((nextItem.calories - 50 * nextItem.quantity) * 10) / 10),
        protein: Math.max(0, Math.round((nextItem.protein - 3 * nextItem.quantity) * 10) / 10),
        carbs: Math.max(0, Math.round((nextItem.carbs - 2 * nextItem.quantity) * 10) / 10),
        fat: Math.max(0, Math.round((nextItem.fat - 4 * nextItem.quantity) * 10) / 10),
        sodium: Math.max(0, Math.round(nextItem.sodium - 180 * nextItem.quantity)),
        notes: `${nextItem.notes} Adjusted for no cheese using a standard cheese-slice subtraction; review before saving.`,
        is_trusted: false,
        confidence_label: 'Needs Review',
        review_status: 'required',
        modifier_resolution: 'estimated',
      };
    }

    if (applicableModifiers.includes('no cheese') && /adjusted for no cheese/i.test(nextItem.notes ?? '')) {
      nextItem = {
        ...nextItem,
        is_trusted: false,
        confidence_label: 'Needs Review',
        review_status: 'required',
        modifier_resolution: 'estimated',
      };
    }

    const unresolvedModifiers = applicableModifiers.filter((modifier) => (
      modifier !== 'no bun' && modifier !== 'no cheese'
    ));
    if (unresolvedModifiers.length) {
      nextItem = {
        ...nextItem,
        is_trusted: false,
        confidence_label: 'Needs Review',
        review_status: 'required',
        modifier_resolution: 'unresolved',
        notes: [
          nextItem.notes,
          `Official base-item nutrition does not include a verified adjustment for: ${unresolvedModifiers.join(', ')}.`,
        ].filter(Boolean).join(' '),
      };
    } else if (nextItem.modifier_resolution === 'estimated') {
      nextItem = { ...nextItem, review_status: 'required' };
    }

    return nextItem;
  });
}

// Protein and carbs carry about 4 kcal per gram and fat 9. A parser estimate whose calories land well
// below its own macros ("150 kcal with 42 g protein") is impossible, so its calories are raised to match.
// The 15% allowance covers fiber counted in carbs.
function macroCalories(estimate: { protein: number; carbs: number; fat: number }) {
  return 4 * (estimate.protein || 0) + 4 * (estimate.carbs || 0) + 9 * (estimate.fat || 0);
}

export function withConsistentEstimate(item: MealAssistantItem): MealAssistantItem {
  const estimate = item.estimate;
  if (!estimate) return item;
  const fromMacros = macroCalories(estimate);
  if (!(fromMacros > 0) || estimate.calories >= fromMacros * 0.85) return item;
  return { ...item, estimate: { ...estimate, calories: Math.round(fromMacros) } };
}

// A branded record whose protein matches what the person described ("the 42 gram one") is the right
// product and serving, even when the parser's calorie guess for it was off.
function brandedProteinMatches(item: MealAssistantItem, resolved: ParsedFoodItem) {
  const estimate = item.estimate;
  if (!estimate || isGenericReferenceRecord(resolved) || resolved.protein < 10) return false;
  return Math.abs(resolved.protein - estimate.protein) <= Math.max(3, 0.1 * resolved.protein);
}

function estimateIsImpossible(estimate: { calories: number; protein: number; carbs: number; fat: number }) {
  return hasImpossibleMacros(estimate);
}

function asOneServing(resolved: ParsedFoodItem): ParsedFoodItem | null {
  const basis = resolved.nutrition_basis;
  const base = basis?.base_nutrition;
  if (!basis || !base || basis.type === 'per_100g') return null;
  return {
    ...resolved,
    quantity: basis.provider_quantity ?? 1,
    unit: basis.provider_unit ?? 'serving',
    calories: roundNutrition(base.calories),
    protein: roundNutrition(base.protein),
    carbs: roundNutrition(base.carbs),
    fat: roundNutrition(base.fat),
    fiber: roundNutrition(base.fiber ?? 0),
    sugar: roundNutrition(base.sugar ?? 0),
    sodium: roundNutrition(base.sodium ?? 0),
    nutrition_basis: { ...basis, scale_factor: 1 },
  };
}

/** Two readings of one portion more than 4x apart are not the same portion: a USDA "slice" of banana is 9 g. */
function farApart(a: number, b: number) {
  return a > 0 && b > 0 && Math.max(a, b) > 4 * Math.min(a, b);
}

const officialCount = /\b(\d+)[\s-]*(?:piece|pieces|pc|count|ct)\b/i;

/** The menu lists nuggets by the box, so 4 pieces of a 10 piece is four tenths of it. The scaled number is an estimate. */
function scaleOfficialCount(item: MealAssistantItem, resolved: ParsedFoodItem): ParsedFoodItem | null {
  const listed = Number(resolved.food_name.match(officialCount)?.[1] ?? 0);
  const wanted = item.quantity;
  if (!(listed > 1) || !(wanted > 0) || wanted === listed || !/^(?:pieces?|pcs?|counts?|ct|nuggets?|wings?|tenders?|strips?)$/i.test(item.unit?.trim() ?? '')) return null;
  // The row may already hold more than one box.
  const boxes = /^(?:count|ct|pieces?|pcs?)$/i.test(resolved.unit ?? '') ? resolved.quantity / listed : resolved.quantity;
  if (!(boxes > 0)) return null;
  const factor = wanted / listed / boxes;
  return {
    ...scaleParsedFoodItem(resolved, factor),
    food_name: resolved.food_name.replace(officialCount, '').replace(/\(\s*\)/g, '').replace(/\s{2,}/g, ' ').replace(/[\s,]+$/, '').trim(),
    quantity: wanted,
    unit: 'piece',
    is_trusted: false,
    confidence_label: 'Estimated',
    review_status: 'recommended',
    nutrition_basis: null,
    notes: `Scaled from ${resolved.source_name ?? 'the menu'}: ${listed} pieces are ${Math.round(resolved.calories / boxes)} calories.`,
  };
}

/** The record came in a size the person didn't have, and its serving says nothing about theirs. */
function servingDoesNotFit(item: MealAssistantItem, resolved: ParsedFoodItem) {
  if (!/could not be converted/.test(resolved.notes ?? '')) return false;
  // "1000 big macs" against a menu row for 1 burger: a count is a count.
  if (/^(?:counts?|items?|pieces?|whole|each|burgers?|sandwich(?:es)?)$/i.test(item.unit?.trim() ?? '') && resolved.quantity === item.quantity) return false;
  const sized = /\b(?:family|party|king|share|sharing|large|xl|jumbo)\b/i.test(`${item.name} ${item.unit ?? ''} ${item.modifiers.join(' ')}`);
  // One bag or pack is usually what the label calls a serving.
  return sized || !/^(?:bags?|packs?|packages?|packets?|servings?|items?|bars?|cups?)$/i.test(item.unit?.trim() ?? '');
}

/** A package label or a hand-checked USDA row for the amount the person said, before any AI calorie guess. */
function buildSpokenServingItem(item: MealAssistantItem): ParsedFoodItem | null {
  const cleanItem = removeInternalGuardrailModifiers(item);
  const brand = cleanItem.brand?.trim();
  const serving = spokenServing({ name: cleanItem.name, brand, quantity: cleanItem.quantity, unit: cleanItem.unit, modifiers: item.modifiers, modelGrams: item.estimate?.grams });
  if (!serving) return null;
  const { grams, sourceName, sourceId, note, ...nutrition } = serving;
  const usda = sourceName === 'USDA FoodData Central';
  return {
    food_name: titleCaseFoodLabel(brand && !cleanItem.name.toLowerCase().includes(brand.toLowerCase()) ? `${brand} ${cleanItem.name}` : cleanItem.name),
    quantity: cleanItem.quantity,
    unit: cleanItem.unit?.trim() || 'serving',
    ...nutrition,
    notes: note,
    is_trusted: false,
    source_type: 'GENERIC_REFERENCE',
    source_name: sourceName,
    confidence_label: 'Estimated',
    match_type: 'ai_estimate',
    matched_query: buildItemLookupText(item),
    original_user_text: null,
    provider_used: usda ? 'usda-fdc' : null,
    used_ai_fallback: true,
    catalog_food_id: null,
    providerCandidateId: usda ? `usda:${sourceId}` : null,
    sourceId,
    normalizedGrams: grams,
    confidence: 0.6,
  };
}

function buildModelEstimateItem(item: MealAssistantItem, reason: string): ParsedFoodItem | null {
  const sourced = buildSpokenServingItem(item);
  if (sourced) return sourced;
  const estimate = withPlausibleCount(withConsistentEstimate(item)).estimate;
  if (!estimate) return null;
  const parsed = removeInternalGuardrailModifiers(item);
  const cleanItem = { ...parsed, name: withoutUnsaidRaw(parsed.name, item.modifiers) };
  const brand = cleanItem.brand?.trim();
  const namedWithBrand = brand && !cleanItem.name.toLowerCase().includes(brand.toLowerCase())
    ? `${brand} ${cleanItem.name}`
    : cleanItem.name;
  const usda = usdaDensityEstimate({ name: cleanItem.name, brand, quantity: cleanItem.quantity, unit: cleanItem.unit, modelGrams: estimate.grams, modelCalories: estimate.calories, modifiers: item.modifiers });
  if (usda) {
    const amount = usda.gramsFrom === 'usda_portion' ? `USDA portion: ${usda.portionText}, ${usda.grams} g total.` : `About ${usda.grams} g from your description.`;
    return {
      food_name: titleCaseFoodLabel(namedWithBrand),
      quantity: cleanItem.quantity,
      unit: cleanItem.unit?.trim() || 'serving',
      calories: usda.calories,
      protein: usda.protein,
      carbs: usda.carbs,
      fat: usda.fat,
      fiber: usda.fiber,
      sugar: usda.sugar,
      sodium: usda.sodium,
      notes: `${reason} Nutrients from USDA FoodData Central FDC ${usda.fdcId}: ${usda.rowName}. ${amount}`,
      is_trusted: false,
      source_type: 'GENERIC_REFERENCE',
      source_name: 'USDA FoodData Central',
      confidence_label: 'Estimated',
      match_type: 'ai_estimate',
      matched_query: buildItemLookupText(item),
      original_user_text: null,
      provider_used: 'usda-fdc',
      used_ai_fallback: true,
      catalog_food_id: null,
      providerCandidateId: `usda:${usda.fdcId}`,
      sourceId: String(usda.fdcId),
      normalizedGrams: usda.grams,
      confidence: 0.6,
    };
  }
  return {
    food_name: titleCaseFoodLabel(namedWithBrand),
    quantity: cleanItem.quantity,
    unit: cleanItem.unit?.trim() || 'serving',
    calories: roundNutrition(estimate.calories),
    protein: roundNutrition(estimate.protein),
    carbs: roundNutrition(estimate.carbs),
    fat: roundNutrition(estimate.fat),
    fiber: 0,
    sugar: 0,
    sodium: 0,
    notes: reason,
    is_trusted: false,
    source_type: 'AI_ESTIMATE',
    source_name: 'AI estimate',
    confidence_label: 'Estimated',
    match_type: 'ai_estimate',
    matched_query: buildItemLookupText(item),
    original_user_text: null,
    provider_used: null,
    used_ai_fallback: true,
    catalog_food_id: null,
    normalizedGrams: estimate.grams ?? null,
    confidence: 0.6,
  };
}

// Two calorie figures for the same portion "agree" when they are within 60 kcal or a 1.67x ratio.
// Database records and a careful estimate land well inside that; a wrong food or a wrong serving basis does not.
function caloriesAgree(a: number, b: number, strict = false) {
  // Official restaurant and branded records: within 30 kcal or 25% of the larger value.
  // Generic reference records (USDA "NFS" rows, per-100 g servings) drift more, so they must land
  // within 20 kcal or 15%. The live runs kept toast at 42, 3 eggs at 264, tomato soup at 47 and a
  // peanut butter sandwich at 458 under the looser window.
  const [floor, ratio] = strict ? [20, 0.15] : [30, 0.25];
  return Math.abs(a - b) <= Math.max(floor, ratio * Math.max(a, b));
}

function isGenericReferenceRecord(item: ParsedFoodItem) {
  if (item.source_type === 'OFFICIAL_RESTAURANT' || item.confidence_label === 'Verified') return false;
  return !['exact_barcode', 'exact_branded', 'exact_restaurant'].includes(item.match_type ?? '');
}

// USDA rows put the main food first ("Ravioli, meat-filled, with ... meat sauce"). When that head
// food is not something the user said, the record is a different dish, unless the head is only a
// category word ("Fish, salmon", "Soup, tomato").
const usdaCategoryHeads = new Set(['fish', 'soup', 'soups', 'beverages', 'beverage', 'cereals', 'cereal', 'candies', 'cheese', 'snacks', 'spices', 'sauce', 'beef', 'pork', 'chicken', 'turkey', 'lamb', 'egg', 'eggs', 'bread', 'crackers', 'cookies', 'pasta', 'rice', 'nuts', 'seeds', 'fruit', 'vegetables', 'milk', 'yogurt', 'sandwich', 'pizza', 'potatoes', 'potato', 'babyfood', 'alcoholic', 'coffee', 'tea', 'juice', 'oil', 'salad', 'dressing', 'fast', 'restaurant']);

function recordHeadIsDifferentFood(query: string, recordName: string) {
  if (!recordName.includes(',')) return false;
  const head = recordName.split(',')[0]!.toLowerCase().replace(/[^a-z ]+/g, ' ').trim();
  const headWords = head.split(/\s+/).filter(Boolean);
  if (!headWords.length || headWords.some((word) => usdaCategoryHeads.has(word))) return false;
  const queryText = query.toLowerCase();
  const stem = (word: string) => word.replace(/(?:es|s)$/, '');
  return !headWords.some((word) => queryText.includes(stem(word)));
}

// Preparation words that change the food when the user never said them.
const unrequestedPrepWords = ['dirty', 'stuffed', 'pickled', 'glutinous', 'margarine', 'canned', 'dried', 'dehydrated', 'candied', 'breaded', 'battered', 'condensed', 'powder', 'powdered'];

function recordAddsUnrequestedPrep(query: string, recordName: string) {
  const queryText = query.toLowerCase();
  const recordText = recordName.toLowerCase();
  if (unrequestedPrepWords.some((word) => new RegExp(`\\b${word}\\b`).test(recordText) && !queryText.includes(word))) return true;
  // "greek yogurt" is not "Yogurt, Greek, whole milk" (230 kcal a cup vs 130 for nonfat): a fat level the
  // person never said is a guess, so the record can't be logged as a match.
  const fatLevel = (text: string) => text.replace(/[-\s]+/g, ' ').match(/\b(?:whole milk|non ?fat|fat free|low ?fat|reduced fat|skim|full fat|[0-9.]+ ?% (?:milk ?)?fat|[12] ?%)/)?.[0] ?? null;
  if (fatLevel(recordText) && !fatLevel(queryText)) return true;
  // "a mini snickers" is not a full Snickers Bar.
  const sizeWord = /\b(?:minis?|fun size|bite size|snack size|king size|share size|sharing size)\b/;
  const querySize = queryText.replace(/[-\s]+/g, ' ').match(sizeWord)?.[0];
  if (querySize && !sizeWord.test(recordText.replace(/[-\s]+/g, ' '))) return true;
  // A kids' portion ("Fried Rice - Cub Meal") is not the plate the person ordered.
  const kidsPortion = /\b(?:cub meal|kids?|kid s|junior|happy meal|child s?|children s?)\b/;
  if (kidsPortion.test(recordText.replace(/[-\s']+/g, ' ')) && !kidsPortion.test(queryText.replace(/[-\s']+/g, ' '))) return true;
  // "nuggets" are breaded unless the person said grilled (Chick-fil-A grilled 8 count is 130 kcal, breaded 250).
  if (/\bgrilled\b/.test(recordText) && !/\bgrilled\b/.test(queryText) && /\b(?:nugg|nugs?\b|tenders?|strips?|sandwich|filet|wrap)/.test(queryText)) return true;
  // "bacon" is pork: beef or turkey bacon, or a meatless one, is another food.
  if (/\b(?:bacon|sausage|ham|hot ?dogs?|pepperoni|jerky)\b/.test(queryText)) {
    const species = recordText.match(/\b(?:beef|turkey|chicken|plant based|meatless|vegan|veggie|vegetarian|soy)\b/)?.[0];
    if (species && !queryText.includes(species)) return true;
  }
  // "quest cookies and cream" is not the chocolate chip one: two different flavors named.
  const flavorPattern = /\b(?:cookies? (?:and|n|&) cream|chocolate chip|peanut butter|birthday cake|s ?mores|salted caramel|caramel|vanilla|strawberry|cinnamon|mint|blueberry|banana|coffee|mocha|chocolate)\b/g;
  const flavors = (text: string) => new Set([...text.replace(/[-\s]+/g, ' ').replace(/&/g, 'and').matchAll(flavorPattern)].map((match) => match[0].replace(/cookie /, 'cookies ').replace(/ (?:n|&) /, ' and ')));
  const queryFlavors = flavors(queryText);
  const recordFlavors = flavors(recordText);
  if (queryFlavors.size && recordFlavors.size && ![...queryFlavors].some((flavor) => recordFlavors.has(flavor))) return true;
  // Variety-pack records list several products ("WHOPPERS, KIT KAT, ROLO, ..."): not one food.
  return recordText.split(',').length >= 5;
}

// Crowd-sourced branded records (Open Food Facts) for a food named without a brand: "scoop of vanilla
// ice cream" is not Kwality Wall's. The record must not add product words the person never said.
function unaskedBrandedProduct(item: MealAssistantItem, resolved: ParsedFoodItem) {
  if (item.brand?.trim() || resolved.provider_used !== 'open-food-facts') return false;
  const said = new Set(normalizeBrandText(`${item.name} ${item.unit ?? ''}`).trim().split(' '));
  return namedWordsInQuery(resolved.food_name).some((word) => !said.has(word) && !said.has(word.replace(/s$/, '')));
}

function rescaleToEstimatedWeight(resolved: ParsedFoodItem, grams: number): ParsedFoodItem | null {
  const basis = resolved.nutrition_basis;
  const baseGrams = basis?.provider_weight_grams;
  if (!basis || !baseGrams || grams <= 0) return null;
  const factor = grams / baseGrams;
  const base = basis.base_nutrition;
  return {
    ...resolved,
    quantity: Math.round(grams),
    unit: 'g',
    calories: roundNutrition(base.calories * factor),
    protein: roundNutrition(base.protein * factor),
    carbs: roundNutrition(base.carbs * factor),
    fat: roundNutrition(base.fat * factor),
    fiber: roundNutrition((base.fiber ?? 0) * factor),
    sugar: roundNutrition((base.sugar ?? 0) * factor),
    sodium: roundNutrition((base.sodium ?? 0) * factor),
    normalizedGrams: Math.round(grams),
    nutrition_basis: { ...basis, scale_factor: factor },
    notes: [resolved.notes, `Portion set to about ${Math.round(grams)} g from your description.`].filter(Boolean).join(' '),
  };
}

/**
 * The parser estimates every portion it reads. Check the database record against that estimate:
 * a record that names a different food, or whose calories are far off for this portion, is not logged as a match.
 * A weight-based record is rescaled to the estimated weight first; if it still disagrees, the estimate is used
 * and labeled Estimated, so a wrong record never shows up as a confident match.
 */
function reconcileWithModelEstimate(item: MealAssistantItem, resolvedItems: ParsedFoodItem[]): ParsedFoodItem[] {
  const estimate = item.estimate;
  if (!estimate || !resolvedItems.length) return resolvedItems;
  if (resolvedItems.length > 1) {
    // The parser named one food; several records only stand if together they fit its portion.
    const total = resolvedItems.reduce((sum, resolvedItem) => sum + resolvedItem.calories, 0);
    if (caloriesAgree(total, estimate.calories)) return resolvedItems;
    return [buildModelEstimateItem(item, 'The database split this into records that did not fit the portion, so this is an estimate.') ?? resolvedItems[0]];
  }
  const [resolved] = resolvedItems;

  if (resolved.source_type === 'AI_ESTIMATE') {
    return [buildModelEstimateItem(item, 'Estimated from your description because no database record matched.') ?? resolved];
  }

  const cleanItem = removeInternalGuardrailModifiers(item);
  const query = [cleanItem.brand ?? '', cleanItem.name].filter(Boolean).join(' ');
  // checkIdentity is foodIdentityViolations plus the brand lexicon: a named brand implies its form
  // ("core power elite" is a shake) and a different brand is a conflict.
  const identityProblems = checkIdentity({ query, recordName: resolved.food_name }).violations
    .filter((violation) => !(violation.code === 'BRAND' && violation.detail.endsWith('record is generic')));
  if (identityProblems.length || recordAddsUnrequestedPrep(`${query} ${cleanItem.unit ?? ''}`, resolved.food_name) || recordHeadIsDifferentFood(query, resolved.food_name)
    || unaskedBrandedProduct(cleanItem, resolved)
    || brandNotSaid(resolved.catalog_food_id, query)) {
    return [buildModelEstimateItem(item, `The closest database record (${resolved.food_name}) was a different food, so this is an estimate.`) ?? resolved];
  }

  // A USDA household portion for the amount the person stated ("4 slices of bacon", "6 oz ground
  // turkey") is data; the model's own calorie guess is not (decision 0001). Keep the USDA numbers.
  if (/\bUSDA portion:/.test(resolved.notes ?? '') && resolved.providerCandidateId?.startsWith('usda:') && !farApart(resolved.calories, estimate.calories)) return resolvedItems;

  const scaled = scaleOfficialCount(cleanItem, resolved);
  if (scaled) return [scaled];

  const strict = isGenericReferenceRecord(resolved);
  // "the 42 gram fairlife shake": 42 g is the protein line, so the amount is one serving.
  const proteinLine = (cleanItem.unit ?? '').trim().toLowerCase().match(/^(?:g|grams?)$/) && gramsNameProteinLine(cleanItem.quantity, resolved)
    ? asOneServing(resolved)
    : null;
  if (proteinLine) return [proteinLine];
  if (caloriesAgree(resolved.calories, estimate.calories, strict)) return resolvedItems;
  if (brandedProteinMatches(item, resolved)) return resolvedItems;

  const rung = rungOf(resolved);
  // A weight-based record is rescaled to the parser's grams and kept when it then agrees. A looser
  // "database x grams unless 2x off" rule was tried on the 144-user benchmark and logged 5 wrong
  // portions (USDA "NFS" rows include added fat; tomato soup at 47 kcal slipped under a 40 kcal floor),
  // so the tight window stays.
  const rescaled = estimate.grams && !labelRungs.has(rung) ? rescaleToEstimatedWeight(resolved, estimate.grams) : null;
  if (rescaled && caloriesAgree(rescaled.calories, estimate.calories, strict)) return [rescaled];

  // A barcode, exact branded, official restaurant or learned record keeps its label numbers. The AI
  // estimate is the bottom rung: when it disagrees, the record stays and the amount is flagged.
  if (servingDoesNotFit(cleanItem, resolved)) {
    const guess = buildModelEstimateItem(item, `The published serving (${resolved.food_name}, ${Math.round(resolved.calories)} kcal) is another size, so this is an estimate.`);
    if (guess) return [guess];
  }
  if (labelRungs.has(rung)) {
    const reason = estimateIsImpossible(estimate)
      ? null
      : 'Your description sounded like a different amount. Check the serving.';
    return [reason
      ? { ...resolved, review_status: resolved.review_status === 'required' ? 'required' : 'recommended', notes: [resolved.notes, reason].filter(Boolean).join(' ') }
      : resolved];
  }

  return [buildModelEstimateItem(
    item,
    `The database record (${resolved.food_name}, ${Math.round(resolved.calories)} kcal) did not fit this portion, so this is an estimate.`,
  ) ?? resolved];
}

function buildGuardrailFallbackEstimate(item: MealAssistantItem) {
  const modelEstimate = buildModelEstimateItem(item, 'Estimated from your description because no safe database match was available.');
  if (modelEstimate) return modelEstimate;
  if (!item.brand && item.unit === 'cup' && /^broccoli$/i.test(item.name)) {
    return estimateBroccoli(item.quantity, buildItemLookupText(item));
  }
  const cleanItem = removeInternalGuardrailModifiers(item);
  const cleanLabel = [cleanItem.brand ?? '', cleanItem.name].filter(Boolean).join(' ').trim() || cleanItem.name;
  const fallback = buildReviewableFallbackEstimate(cleanLabel, [cleanItem]);

  if (!fallback) {
    return null;
  }

  return {
    ...fallback,
    food_name: cleanLabel,
    matched_query: buildItemLookupText(item),
    notes: [
      fallback.notes,
      'Rejected an unsafe provider substitution; review this estimate before saving.',
    ].filter(Boolean).join(' '),
  };
}

type PreparedLookupItems = {
  items: MealAssistantItem[];
  learned: Map<MealAssistantItem, ParsedFoodItem>;
  notes: Map<MealAssistantItem, string>;
};

/**
 * Before any database lookup: use the person's own corrected version of a food when they have one,
 * split a homemade dish they described into its ingredients, and give foods with a standard portion
 * (wings, theater popcorn, sized fries) that portion instead of the parser's guess.
 */
function prepareItemsForLookup(items: MealAssistantItem[], message: string, learnedFoods: LearnedFood[] = []): PreparedLookupItems {
  const prepared: PreparedLookupItems = { items: [], learned: new Map(), notes: new Map() };
  for (const rawItem of items) {
    const item = withPlausibleCount(withConsistentEstimate(rawItem));
    const cleanItem = removeInternalGuardrailModifiers(item);
    const learnedItem = item.action === 'remove' ? null : buildLearnedFoodItem(cleanItem, learnedFoods);
    if (learnedItem) {
      const withEstimate: MealAssistantItem = {
        ...item,
        estimate: {
          grams: null,
          calories: learnedItem.calories,
          protein: learnedItem.protein,
          carbs: learnedItem.carbs,
          fat: learnedItem.fat,
        },
      };
      prepared.items.push(withEstimate);
      prepared.learned.set(withEstimate, learnedItem);
      continue;
    }

    const split = splitHomemadeDish(item, message, items);
    if (split) {
      for (const part of split.items) {
        prepared.items.push(part);
        prepared.notes.set(part, `Part of your homemade ${split.dishId.replace('-', ' ')}.`);
      }
      continue;
    }

    const standard = applyStandardPortion(item);
    if (standard) {
      prepared.items.push(standard.item);
      prepared.notes.set(standard.item, standard.note);
      continue;
    }

    const restaurantPlate = applyRestaurantPlate(item, message);
    if (restaurantPlate) {
      prepared.items.push(restaurantPlate.item);
      prepared.notes.set(restaurantPlate.item, restaurantPlate.note);
      continue;
    }

    prepared.items.push(item);
  }
  return prepared;
}

async function resolveAssistantItemsWithClarification(
  items: MealAssistantItem[],
  mealType: MealAssistantState['mealType'],
  resolveItemNutrition: NutritionResolver,
  message = '',
  options: ResolveAssistantItemsOptions = {},
): Promise<ResolveAssistantItemsResult> {
  const resolved: ParsedFoodItem[] = [];
  let safeItems = !options.forceFoodItems && isNonFoodDialogueMessage(message) && !parserFoundFood(items)
    ? []
    : items.filter((item) => options.forceFoodItems || Boolean(item.estimate) || !isUnsafeLookupItem(item, message));

  const trustedMessageResponse = !options.forceFoodItems && messageNeedsForcedTrustedCatalogMatch(message)
    ? getTrustedCatalogEstimate(message, mealType)
    : null;
  // The catalog fast path skips the per-item checks, so it must not change the size, flavor or preparation
  // the person named ("a mini snickers" is not a Snickers Bar; "quest cookies and cream" is not the chocolate chip cookie).
  if (trustedMessageResponse?.items.length && hasHighPriorityBrandedCatalogMatch(trustedMessageResponse.items)
    && !trustedMessageResponse.items.some((catalogItem) => recordAddsUnrequestedPrep(message, catalogItem.food_name))
    // "Cream cheese rangoon 6" names no chain, so Panda Express's row can't answer it. The parser may have read the brand earlier in the chat.
    && !trustedMessageResponse.items.some((catalogItem) => brandNotSaid(catalogItem.catalog_food_id, [message, ...safeItems.map((item) => item.brand ?? '')].join(' ')))) {
    return {
      items: hardenResolvedItems({
        message,
        resolvedItems: trustedMessageResponse.items,
      }),
      clarificationQuestion: null,
    };
  }

  const prepared = prepareItemsForLookup(safeItems, message, resolveItemNutrition.learnedFoods);
  safeItems = prepared.items;
  // A stated protein line ("the 42 gram fairlife") names the product before lookup.
  const lined = safeItems.map((item) => applyStatedProteinLine(item, message));
  if (lined.some((item, index) => item !== safeItems[index])) {
    lined.forEach((item, index) => {
      const original = safeItems[index]!;
      if (item === original) return;
      const learned = prepared.learned.get(original);
      if (learned) prepared.learned.set(item, learned);
      const note = prepared.notes.get(original);
      if (note) prepared.notes.set(item, note);
    });
    safeItems = lined;
  }

  // Look every item up concurrently, then apply the same per-item rules in the original order.
  // "A bag of popcorn" already has a usual size on file, so it needs no search and no question.
  const packages = new Map(safeItems.map((item) => [item, prepared.learned.has(item) ? null : packageNamedFor(item.name, item.quantity, message)]));
  // The second search by USDA's name starts as soon as a food needs it, not after every other food is done.
  const secondSearches = new Map<MealAssistantItem, Promise<ParsedFoodItem[] | null>>();
  const secondSearch = (item: MealAssistantItem) => {
    const started = secondSearches.get(item) ?? searchByDatabaseName(item, mealType, resolveItemNutrition);
    secondSearches.set(item, started);
    return started;
  };
  const responses = await mapInOrderWithConcurrency(safeItems, ITEM_LOOKUP_CONCURRENCY, async (item) => {
    if (prepared.learned.has(item) || packages.get(item)) return null;
    // A first search that is still waiting on an outside database often ends in the second one, so don't queue them.
    const slow = setTimeout(() => void secondSearch(item).catch(() => {}), SECOND_SEARCH_DELAY_MS);
    const response = await firstLookup(item).finally(() => clearTimeout(slow));
    if (safeItems.length > 1 && needsSecondSearch(item, response)) await secondSearch(item);
    return response;
  });

  async function firstLookup(item: MealAssistantItem) {
    const resolverItem = removeInternalGuardrailModifiers(item);
    const lookupText = [resolverItem.brand ?? '', ...resolverItem.modifiers, resolverItem.name].filter(Boolean).join(' ');
    const forcedTrustedResponse = (messageNeedsForcedTrustedCatalogMatch(lookupText) || (!options.forceFoodItems && messageNeedsForcedTrustedCatalogMatch(message)))
      ? getTrustedCatalogEstimate(lookupText || message, mealType)
      : null;
    const trustedResponse = (options.preferTrustedPackagedMatches
      ? getSafeTrustedPackagedResponse(lookupText || message, mealType)
      : null) ?? forcedTrustedResponse;
    return trustedResponse?.items.length ? trustedResponse : await resolveItemNutrition({ item: resolverItem, mealType });
  }

  function needsSecondSearch(item: MealAssistantItem, response: ParsedMealResponse | null) {
    if (response?.needs_clarification || statedWeightReference(message, item)) return false;
    if (!response?.items.length) return Boolean(options.forceFoodItems || item.estimate);
    const repaired = reconcileWithModelEstimate(item, response.items.map((row) => repairResolvedNutritionItem(item, row)));
    return Boolean(resolvedItemsViolateGuardrails(item, repaired)) || repaired.every((row) => row.source_type === 'AI_ESTIMATE');
  }

  // Items given a standard portion or split from a homemade dish say so in their notes.
  let pendingNote: { note: string; start: number } | null = null;
  const flushNote = () => {
    if (!pendingNote) return;
    for (let position = pendingNote.start; position < resolved.length; position += 1) {
      const current = resolved[position];
      if (!current.notes?.includes(pendingNote.note)) {
        resolved[position] = { ...current, notes: [pendingNote.note, current.notes].filter(Boolean).join(' ') };
      }
    }
    pendingNote = null;
  };

  for (const [index, item] of safeItems.entries()) {
    flushNote();
    const learnedItem = prepared.learned.get(item);
    if (learnedItem) {
      resolved.push(learnedItem);
      continue;
    }
    const packaged = packages.get(item);
    if (packaged) {
      resolved.push(packaged);
      continue;
    }
    const itemNote = prepared.notes.get(item);
    pendingNote = itemNote ? { note: itemNote, start: resolved.length } : null;
    const response = responses[index];
    if (response?.needs_clarification) {
      // A resolver clarification is a validation decision, not permission to substitute an estimate.
      // In a meal, it holds up only its own food: the row waits for an answer and the others stay.
      if (safeItems.length > 1) {
        const name = buildItemLookupText({ ...item, quantity: 1, unit: null });
        const waiting = notCountedRow(item.name, name, message, { quantity: item.quantity, unit: item.unit ?? 'serving' });
        resolved.push({ ...waiting, notes: `${waiting.notes} Detail needed: ${response.clarifying_question ?? 'which item and serving size was it?'}` });
        continue;
      }
      return {
        items: [],
        clarificationQuestion: response.clarifying_question ?? 'Which exact item and serving size should I use?',
      };
    }

    if (response?.items.length) {
      const repairedItems = reconcileWithModelEstimate(
        item,
        response.items.map((resolvedItem) => repairResolvedNutritionItem(item, resolvedItem)),
      );
      const rejected = resolvedItemsViolateGuardrails(item, repairedItems);
      if (rejected || (repairedItems.length === 1 && repairedItems[0].source_type === 'AI_ESTIMATE')) {
        const local = statedWeightReference(message, item);
        if (local) {
          resolved.push(local);
          continue;
        }
      }
      if (rejected) {
        const second = await secondSearch(item);
        const fallback = second ? null : buildGuardrailFallbackEstimate(item);
        if (second) resolved.push(...second);
        else if (fallback) resolved.push(fallback);
        continue;
      }

      if (repairedItems.every((repairedItem) => repairedItem.source_type === 'AI_ESTIMATE')) {
        const second = await secondSearch(item);
        if (second) {
          resolved.push(...second);
          continue;
        }
      }
      resolved.push(...repairedItems);
    } else if (options.forceFoodItems || item.estimate) {
      const local = statedWeightReference(message, item);
      if (local) {
        resolved.push(local);
        continue;
      }
      const second = await secondSearch(item);
      if (second) {
        resolved.push(...second);
        continue;
      }
      // Use a complete local weight match when the provider has no record.
      // Never strip a brand, modifier or package size to make a generic fit.
      const weighted = !item.brand && !item.modifiers.length && /^(?:g|grams?|oz|ounces?|kg|lbs?)$/i.test(item.unit ?? '')
        ? measuredItem(buildItemLookupText(item), true) : null;
      const fallback = weighted?.normalizedGrams ? weighted : buildGuardrailFallbackEstimate(item);
      if (fallback) {
        resolved.push(fallback);
      }
    }
  }

  flushNote();

  return {
    items: hardenResolvedItems({
      message,
      parserItemsAreComplete: safeItems.length > 0 && safeItems.every((item) => Boolean(item.estimate)),
      resolvedItems: resolved.length ? resolved : [
        buildReviewableFallbackEstimate(message, safeItems),
      ].filter((item): item is ParsedFoodItem => Boolean(item)),
    }),
    clarificationQuestion: null,
  };
}

/**
 * One more database search before an estimate is logged, by the name USDA would use ("Soup, tomato,
 * canned, prepared with water"). The record must pass the same identity and portion checks against
 * that name; only a database record is returned, never another estimate.
 */
async function searchByDatabaseName(
  item: MealAssistantItem,
  mealType: MealAssistantState['mealType'],
  resolveItemNutrition: NutritionResolver,
): Promise<ParsedFoodItem[] | null> {
  const databaseName = item.databaseName?.trim();
  if (!databaseName || item.brand?.trim() || !item.estimate) return null;
  if (normalizeFoodText(databaseName) === normalizeFoodText(item.name)) return null;
  const byDatabaseName: MealAssistantItem = { ...item, name: databaseName, databaseName: null };
  let response: ParsedMealResponse | null = null;
  try {
    response = await resolveItemNutrition({ item: removeInternalGuardrailModifiers(byDatabaseName), mealType });
  } catch {
    return null;
  }
  if (!response?.items.length || response.needs_clarification) return null;
  const repaired = reconcileWithModelEstimate(
    byDatabaseName,
    response.items.map((resolvedItem) => repairResolvedNutritionItem(byDatabaseName, resolvedItem)),
  );
  if (resolvedItemsViolateGuardrails(byDatabaseName, repaired)) return null;
  if (repaired.some((repairedItem) => repairedItem.source_type === 'AI_ESTIMATE')) return null;
  // The record must also be the food the person named, not only the food the parser's name describes.
  const named = [item.brand ?? '', removeInternalGuardrailModifiers(item).name].filter(Boolean).join(' ');
  if (repaired.some((repairedItem) => checkIdentity({ query: named, recordName: repairedItem.food_name }).verdict !== 'exact'
    || recordHeadIsDifferentFood(named, repairedItem.food_name)
    || recordAddsUnrequestedPrep(named, repairedItem.food_name))) return null;
  return repaired.map((repairedItem) => ({
    ...repairedItem,
    matched_query: buildItemLookupText(item),
    notes: [repairedItem.notes, `Matched as "${databaseName}".`].filter(Boolean).join(' '),
  }));
}

async function resolveAssistantItems(
  items: MealAssistantItem[],
  mealType: MealAssistantState['mealType'],
  resolveItemNutrition: NutritionResolver,
  message = '',
) {
  return (await resolveAssistantItemsWithClarification(items, mealType, resolveItemNutrition, message)).items;
}

function buildReplyFromItems(args: {
  intent: MealAssistantModelOutput['intent'];
  decisionReply: string;
  resolvedItems: ParsedFoodItem[];
  removedTargets?: string[];
  saved?: boolean;
  clarificationQuestion?: string | null;
  mealAlreadySaved?: boolean;
  message?: string;
}) {
  const { intent, decisionReply, resolvedItems, removedTargets = [], saved = false, clarificationQuestion = null, mealAlreadySaved = false, message = '' } = args;
  const normalizedMessage = message.trim().toLowerCase();

  if (clarificationQuestion) {
    return clarificationQuestion;
  }

  if (saved) {
    return choosePhrase(`${normalizedMessage}:${intent}:${mealAlreadySaved ? 'saved' : 'fresh'}`, [
      'Saved. Anything else?',
      'All set, that one is logged.',
      'Got it saved. Want to keep going?',
      'That one is in. Anything else?',
    ]);
  }

  if (intent === 'start_new_meal') {
    return choosePhrase(decisionReply, ['Okay, starting fresh. What did you eat?', 'Alright, new meal. What’d you have?', 'Fresh start. What did you eat?']);
  }

  if (
    intent === 'casual_message' ||
    intent === 'greeting' ||
    intent === 'unknown' ||
    intent === 'nutrition_guidance' ||
    intent === 'nutrition_question' ||
    intent === 'macro_question' ||
    intent === 'recommendation_request' ||
    intent === 'meal_feedback' ||
    intent === 'complaint_repair' ||
    intent === 'comparison_question' ||
    intent === 'goal_question' ||
    intent === 'meal_review' ||
    intent === 'clarification_meta_question' ||
    intent === 'edit_command' ||
    intent === 'delete_command'
  ) {
    return decisionReply;
  }

  if ((intent === 'remove_item' || intent === 'correction') && removedTargets.length) {
    return choosePhrase(removedTargets.join(','), [`Removed ${removedTargets.join(', ')}.`, `Okay, I took out ${removedTargets.join(', ')}.`, `${removedTargets.join(', ')} is out now.`]);
  }

  if (!resolvedItems.length) {
    if (/checking that again/i.test(decisionReply)) {
      return decisionReply;
    }

    return isGenericReply(decisionReply) || isWeakStandaloneReply(decisionReply)
      ? buildFoodAwareFallbackReply(message, [])
      : decisionReply;
  }

  const mainItem = resolvedItems[0];
  const mainItemLabel = formatParsedItemLabel(mainItem);
  const totalCalories = Math.round(sumTotals(resolvedItems).calories);
  const sourceLabel = getSourceLabel(mainItem);
  const seed = `${intent}:${mainItem.food_name}:${totalCalories}:${sourceLabel}`;

  if (intent === 'new_food_item' && resolvedItems.length > 1) {
    return buildFoodAwareFallbackReply(message, resolvedItems);
  }

  if (intent === 'quantity_change') {
    const quantityLead = frustrationRegex.test(normalizedMessage)
      ? choosePhrase(normalizedMessage, ['No worries, I fixed that', 'All good, I updated it', 'Yep, I cleaned that up'])
      : choosePhrase(seed, ['Updated that', 'Okay, I changed it', 'Got you, I updated it']);

    return choosePhrase(seed, [
      `${quantityLead} to ${mainItemLabel}.`,
      `${quantityLead}. I’ve got it as ${mainItemLabel} now.`,
      `${quantityLead}. That’s now ${mainItemLabel}.`,
    ]);
  }

  if (intent === 'correction') {
    const correctionLead = frustrationRegex.test(normalizedMessage)
      ? choosePhrase(normalizedMessage, ['No worries, I fixed that.', 'All good, I cleaned that up.', 'Yep, I corrected it.'])
      : choosePhrase(normalizedMessage || seed, ['Got you.', 'Okay, updating it.', 'That makes sense.']);

    return choosePhrase(seed, [
      `${correctionLead} I've got it as ${mainItemLabel}, about ${totalCalories} calories total.`,
      `${correctionLead} That's now ${mainItemLabel}, roughly ${totalCalories} calories.`,
      `${correctionLead} I switched it to ${mainItemLabel}. About ${totalCalories} calories total.`,
    ]);
  }

  if (intent === 'add_to_current_meal') {
    const addedItem = resolvedItems.at(-1) ?? mainItem;
    const addedSeed = `${seed}:${addedItem.food_name}`;
    return choosePhrase(addedSeed, [
      `Added ${addedItem.food_name}${resolvedItems.length > 1 ? ' to this meal' : ''}. ${getSourceLabel(addedItem)}.`,
      `Got you, I added ${addedItem.food_name}. ${getSourceLabel(addedItem)}.`,
      `Added ${addedItem.food_name} in there too. ${getSourceLabel(addedItem)}.`,
      `Okay, added ${addedItem.food_name} too. ${getSourceLabel(addedItem)}.`,
      `Nice, added ${addedItem.food_name} in there now. ${getSourceLabel(addedItem)}.`,
    ]);
  }

  if (intent === 'new_food_item' && mealAlreadySaved) {
    return choosePhrase(seed, [
      `Got it, starting a new meal with ${mainItem.food_name}. ${sourceLabel}.`,
      `Alright, new meal. I’ve got ${mainItem.food_name}. ${sourceLabel}.`,
      `Starting fresh with ${mainItem.food_name}. ${sourceLabel}.`,
    ]);
  }

  if (intent === 'repeat_meal') {
    return decisionReply;
  }

  return choosePhrase(seed, [
    `${mainItemLabel}, about ${totalCalories} calories total. ${sourceLabel}.`,
    `I've got ${mainItemLabel}, roughly ${totalCalories} calories. ${sourceLabel}.`,
    `That looks like ${mainItemLabel}, around ${totalCalories} calories total. ${sourceLabel}.`,
    `Alright, I've got ${mainItemLabel}. That comes out to about ${totalCalories} calories. ${sourceLabel}.`,
  ]);
}

function guardAssistantDecision(decision: MealAssistantModelOutput, input: MealAssistantRunInput): MealAssistantModelOutput {
  const safeItems = decision.items.filter((item) => Boolean(item.estimate) || !isUnsafeLookupItem(item, input.message));
  const sanitizedOperations = decision.operations?.map((operation) => ({
    ...operation,
    items: operation.items.filter((item) => Boolean(item.estimate) || !isUnsafeLookupItem(item, input.message)),
  })) ?? [];
  const safeOperations = sanitizedOperations.filter((operation) =>
    operation.should_save_meal ||
    operation.action === 'save_meal' ||
    !['add_food', 'update_item_name'].includes(operation.action) ||
    operation.items.length > 0,
  );
  const droppedItems = safeItems.length !== decision.items.length;
  const droppedOperationItems =
    (decision.operations?.length ?? 0) !== safeOperations.length ||
    (decision.operations ?? []).some((operation, index) => operation.items.length !== (sanitizedOperations[index]?.items.length ?? 0));
  const isExplicitMealMutation =
    decision.should_mutate_pending_meal === true ||
    decision.contains_quantity_update === true ||
    decision.action === 'remove_item';
  const isReplacementClarification = isFoodReplacementClarification(input.message, input.state);
  const isNonFoodDialogue = isNonFoodDialogueMessage(input.message) && !isReplacementClarification
    && !(decision.contains_food_to_log !== false && parserFoundFood(decision.items));
  const scopedModifierItems = isScopedFoodModifierMessage(input.message)
    ? buildScopedModifierItems(input.message, input.state)
    : [];

  if (scopedModifierItems.length && (decision.contains_food_to_log === false || !decision.items.length || isNonFoodDialogue)) {
    return {
      ...decision,
      intent: input.state.currentMealItems.length && !input.state.saved ? 'add_to_current_meal' : 'new_food_item',
      action: 'add_food',
      operations: [],
      items: scopedModifierItems,
      should_lookup_nutrition: true,
      should_save_meal: false,
      should_ask_clarification: false,
      clarification_question: null,
      contains_food_to_log: true,
      should_mutate_pending_meal: true,
    };
  }

  if (
    decision.should_ask_clarification &&
    decision.clarification_question &&
    !isNonFoodDialogue
  ) {
    return {
      ...decision,
      action: 'unclear',
      operations: [],
      items: safeItems,
      should_lookup_nutrition: false,
      should_mutate_pending_meal: false,
    };
  }

  if (
    isNonFoodDialogue ||
    isNonMutatingIntent(decision.intent) ||
    ((!isExplicitMealMutation && decision.contains_food_to_log === false) || (!isExplicitMealMutation && decision.should_mutate_pending_meal === false))
  ) {
    const recommendationReply = isRecommendationRequestMessage(input.message)
      ? buildRecommendationReply(input, input.context ?? emptyContext)
      : null;
    return {
      ...decision,
      intent: isRecommendationRequestMessage(input.message) ? 'recommendation_request' : decision.intent,
      assistant_reply: recommendationReply ?? decision.assistant_reply,
      operations: [],
      items: [],
      should_lookup_nutrition: false,
      should_ask_clarification: false,
      clarification_question: null,
      contains_food_to_log: false,
      should_mutate_pending_meal: false,
    };
  }

  if (!droppedItems && !droppedOperationItems) {
    return decision;
  }

  if (!safeItems.length && correctionCueRegex.test(input.message) && input.state.currentMealItems.length) {
    return {
      ...decision,
      intent: 'edit_command',
      assistant_reply: buildContextualContinuityReply(input.state),
      items: [],
      should_lookup_nutrition: false,
      should_ask_clarification: false,
      clarification_question: null,
      contains_food_to_log: false,
      should_mutate_pending_meal: false,
    };
  }

  return {
    ...decision,
    operations: safeOperations,
    items: safeItems,
    should_lookup_nutrition: (
      safeItems.length > 0 ||
      safeOperations.some((operation) => operation.should_lookup_nutrition && operation.items.length > 0)
    ) && shouldLookupNutritionForDecision({ ...decision, items: safeItems }, input.message),
    should_ask_clarification: safeItems.length || safeOperations.some((operation) => operation.items.length)
      ? decision.should_ask_clarification
      : false,
    clarification_question: safeItems.length || safeOperations.some((operation) => operation.items.length)
      ? decision.clarification_question
      : null,
  };
}

function estimateMatchKey(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
}

// Decision repairs rebuild items and can drop the parser's portion estimate. Put it back on any
// item whose name still matches a parsed item, so the record check and estimate fallback still run.
function reattachParserEstimates(decision: MealAssistantModelOutput, parserItems: MealAssistantItem[]): MealAssistantModelOutput {
  const withEstimates = parserItems.filter((item) => item.estimate);
  if (!withEstimates.length || !decision.items.some((item) => !item.estimate)) return decision;
  const items = decision.items.map((item) => {
    if (item.estimate) return item;
    const key = estimateMatchKey(item.name);
    const match = withEstimates.find((parsed) => estimateMatchKey(parsed.name) === key)
      ?? (withEstimates.length === decision.items.length ? withEstimates[decision.items.indexOf(item)] : undefined);
    if (!match) return item;
    const sameQuantity = (match.quantity ?? 1) === (item.quantity ?? 1) && (match.unit ?? null) === (item.unit ?? null);
    return sameQuantity ? { ...item, estimate: match.estimate } : item;
  });
  return { ...decision, items };
}

// "Pancakes with syrup": a topping the person named but the parser folded away is logged as its own item.
/**
 * Size words expand to a stated portion before the parser reads the message ("a mini snickers" becomes
 * "1 snickers Minis piece (about 9 g, 42 kcal)"). The parser sometimes drops it and names the full-size
 * product. An item named by the words just before an "(about N g, M kcal)" note gets that portion back.
 */
export function applyStatedPortionNotes(items: MealAssistantItem[], message: string): MealAssistantItem[] {
  const notes = [...message.matchAll(/((?:[\w'&-]+\s+){1,4})\(about (\d+(?:\.\d+)?) g, (\d+(?:\.\d+)?) kcal\)/gi)];
  if (!notes.length) return items;
  const result = [...items];
  const taken = new Set<number>();
  for (const note of notes) {
    const allWords = normalizeBrandText(note[1]!).trim().split(' ');
    const measured = allWords.some((word) => /^(?:cups?|oz|ounces?|tbsp|tsp|slices?|bowls?|handfuls?|servings?)$/.test(word));
    const words = allWords.filter((word) => word.length > 2 && !/^(?:pieces?|cups?|ounces?|tbsp|tsp|slices?|bowls?|handfuls?|servings?|the|and|with)$/.test(word));
    const wordsOf = (item: MealAssistantItem) => new Set(normalizeBrandText(`${item.brand ?? ''} ${item.name}`).trim().split(' '));
    const has = (set: Set<string>, word: string) => set.has(word) || set.has(word.replace(/s$/, ''));
    // One note belongs to one item: "a mini snickers and a full-size Snickers bar" keeps the full bar.
    const candidates = result
      .map((item, index) => ({ item, index, itemWords: wordsOf(item) }))
      .filter(({ item, index, itemWords }) => item.action === 'add' && !taken.has(index)
        && words.some((word) => has(itemWords, word))
        && !/\b(?:full[\s-]?size|king[\s-]?size|regular|large|share[\s-]?size)\b/i.test(item.name));
    const target = candidates.find(({ itemWords }) => words.every((word) => has(itemWords, word))) ?? candidates[0];
    if (!target) continue;
    taken.add(target.index);
    const { item, itemWords } = target;
    const noteGrams = Number(note[2]);
    const noteCalories = Number(note[3]);
    const sizeWords = words.filter((word) => !has(itemWords, word));
    // A weight from the parser ("9 g") is not a piece count: count the stated portions in it.
    const unit = (item.unit ?? '').trim().toLowerCase();
    const parserGrams = /^(?:g|grams?)$/.test(unit) ? Number(item.quantity) : /^(?:oz|ounces?)$/.test(unit) ? Number(item.quantity) * 28.35 : null;
    const count = measured ? 1 : parserGrams !== null ? Math.max(1, Math.round(parserGrams / noteGrams)) : Math.max(1, Number(item.quantity) || 1);
    const grams = noteGrams * count;
    const calories = noteCalories * count;
    const previous = item.estimate;
    const factor = previous?.calories ? calories / previous.calories : 1;
    if (previous && Math.abs(factor - 1) < 0.25) continue;
    result[target.index] = {
      ...item,
      name: sizeWords.length ? `${item.name} ${sizeWords.join(' ')}` : item.name,
      quantity: measured ? grams : count,
      unit: measured ? 'g' : 'piece',
      estimate: {
        grams,
        calories,
        protein: Math.round((previous?.protein ?? 0) * factor * 10) / 10,
        carbs: Math.round((previous?.carbs ?? 0) * factor * 10) / 10,
        fat: Math.round((previous?.fat ?? 0) * factor * 10) / 10,
      },
    };
  }
  return result;
}

// One pizza with several toppings stays one item, never one pizza per topping.
function mergeSplitPizzaDecision(decision: MealAssistantModelOutput, message: string): MealAssistantModelOutput {
  if (!decision.should_lookup_nutrition || !decision.contains_food_to_log || decision.operations?.length || decision.items.length < 2) {
    return decision;
  }
  const items = mergeSplitPizzaToppings(message, decision.items);
  return items === decision.items ? decision : { ...decision, items };
}

function addMissingNamedToppings(decision: MealAssistantModelOutput, message: string): MealAssistantModelOutput {
  if (
    !decision.should_lookup_nutrition
    || !decision.contains_food_to_log
    || decision.operations?.length
    || !decision.items.length
    || !decision.items.every((item) => item.action === 'add')
    || !['new_food_item', 'add_to_current_meal', 'clarification_answer'].includes(decision.intent)
  ) {
    return decision;
  }
  const items = standardizeNamedToppingPortions(message, applyStatedPortionNotes(decision.items, message));
  const missing = findMissingNamedToppings(message, items);
  if (!missing.length && items === decision.items) return decision;
  return { ...decision, items: [...items, ...missing] };
}

function repairCollapsedMealDecision(
  decision: MealAssistantModelOutput,
  input: MealAssistantRunInput,
  state: MealAssistantState,
) {
  if (
    !decision.should_lookup_nutrition
    || !decision.contains_food_to_log
    || !['new_food_item', 'add_to_current_meal', 'clarification_answer'].includes(decision.intent)
  ) {
    return decision;
  }

  // The AI parser's split is the source of truth when it estimated every item; the regex
  // decomposition would replace those items with bare words and drop the estimates.
  if (decision.items.length && decision.items.every((item) => Boolean(item.estimate))) {
    return decision;
  }

  const decomposedItems = buildFallbackDecompositionItemsForMessage(input.message, state);
  if (decomposedItems.length <= 1 || decision.items.length >= decomposedItems.length) {
    return decision;
  }

  return {
    ...decision,
    action: 'add_food' as const,
    operations: [],
    items: decomposedItems,
    contains_food_to_log: true,
    should_mutate_pending_meal: true,
    should_lookup_nutrition: true,
    should_ask_clarification: false,
    clarification_question: null,
  };
}

/**
 * Without a model, "2 rice cakes with 30g hummus" or "grilled cheese & tomato soup" could come back as one
 * made-up row or with a food missing. When that happens, log each part as its own food, in order, the same
 * way a person would send them one by one. The split is kept only if every part became its own row, and a
 * placeholder row only when the original reply had lost a food or merged two into one.
 */
export async function runMealAssistant(
  rawInput: MealAssistantRunInput,
  given: MealAssistantDependencies = {},
): Promise<MealAssistantResponse> {
  const dependencies = given.model ? given : { ...given, model: { down: false } };
  const said = asAdditionToLiveMeal(countDozens(totalOfEach(frameMealMessage(slashedSandwich(canonicalFollowUp(rawInput.message, rawInput.state))), rawInput.state)), rawInput.state);
  const input = answerWithItsFood({ ...rawInput, typedMessage: rawInput.typedMessage ?? rawInput.message, message: usesOwnAmount(said, dependencies) ? said : plainAmounts(said, rawInput.state.currentMealItems.length > 0 || Boolean(rawInput.state.pendingClarification)) });
  const trace = dependencies.trace ?? createFoodPipelineTrace();
  const added = await withOwnFoods(rawInput, dependencies, (next) => runMealAssistant(next, { ...dependencies, trace }));
  if (added) {
    trace.decisionPath ??= 'shortcut:new_food_item';
    return added;
  }
  const reread = startedOver(rawInput) ?? cerealWithMilk(rawInput);
  if (reread) return runMealAssistant(reread, { ...dependencies, trace });
  const milky = withItsMilk(rawInput);
  if (milky) {
    const drink = await runMealAssistant(milky, { ...dependencies, trace });
    // Milk alone would take the place of the latte it went in.
    return drink.meal.items.length && drink.meal.items.every((item) => item.calories <= 0 || !milkDrink.test(item.food_name)) ? keepLiveMeal(rawInput, drink) : drink;
  }
  const edited = withCardEdit(rawInput);
  if (edited) {
    trace.decisionPath ??= 'shortcut:correction';
    return edited;
  }
  const framed = rawInput.state.currentMealItems.length && !rawInput.state.saved ? null : partOfTheFood(rawInput.message);
  if (framed) {
    const whole = await runMealAssistant({ ...rawInput, message: framed.food }, { ...dependencies, trace });
    return takePart(rawInput, whole, framed) ?? whole;
  }
  const numbered = await withStatedNumbers(rawInput, next => runMealAssistant(next, { ...dependencies, trace }));
  if (numbered) return numbered;
  const usual = await usualAmountAnswer(rawInput, next => runMealAssistant(next, { ...dependencies, trace }));
  if (usual) {
    trace.decisionPath ??= 'shortcut:usual_amount';
    return usual;
  }
  const restated = await withRestatedAmount(rawInput, next => runMealAssistant(next, { ...dependencies, trace }));
  if (restated) return restated;
  const response = withDescribedFood(rawInput, answerCalorieQuestion(rawInput.message, await runMealClauses(input, { ...dependencies, trace })));
  const counted = trailingCountFirst(dependencies.classify ? rawInput.message : withoutHedge(withoutShorthand(rawInput.message)));
  if (trace.decisionPath !== 'model' && counted !== rawInput.message && !rawInput.state.pendingClarification && !(rawInput.state.currentMealItems.length && !rawInput.state.saved)) {
    const plain = await runMealAssistant({ ...rawInput, message: counted, typedMessage: undefined }, dependencies);
    return /\bpopcorn\b/i.test(counted) && !/\d/.test(rawInput.message) ? asGuessedAmount(plain) : plain;
  }
  const withWord = spellOutWith(rawInput.message);
  if (trace.decisionPath !== 'model' && !dependencies.classify && withWord !== rawInput.message && !rawInput.state.pendingClarification && !(rawInput.state.currentMealItems.length && !rawInput.state.saved)) {
    const spelled = await runMealAssistant({ ...rawInput, message: withWord, typedMessage: undefined }, dependencies);
    // Kept only when it didn't lose the main food: "sausage mcmuffin w egg" is not an egg.
    const unread = (items: ParsedFoodItem[]) => items.filter(item => item.confidence_label === 'Needs Review' && !item.calories).length;
    if (unread(spelled.meal.items) <= unread(response.meal.items) && sumTotals(spelled.meal.items).calories >= 0.7 * sumTotals(response.meal.items).calories) return spelled;
  }
  if (trace.decisionPath !== 'model' && !namedAmountEdit(rawInput.message, rawInput.state.currentMealItems) && resizedAnotherFood(input, response)) return askWhichFoodToResize(input);
  // "Make it 6 wings" with only toast on the card trades the toast for wings, not for 6 slices of toast.
  // "1 tbsp honey in it" had turned the oatmeal into a spoonful of oatmeal.
  const mixedIn = trace.decisionPath !== 'model' && !dependencies.classify && isOpenCard(rawInput.state)
    ? rawInput.message.trim().match(/^(?:(?:and|plus|with|also|had|there was)\s+)*((?:an?|half|one|two|three|\d[\d./]*)\s+[a-z].*?)\s+(?:in|on|over|with)\s+(?:it|them|that|top)[.!]*$/i)?.[1] : null;
  if (mixedIn) return runMealAssistant({ ...rawInput, message: `add ${mixedIn}`, typedMessage: undefined }, dependencies);
  const traded = trace.decisionPath !== 'model' && !dependencies.classify && isOpenCard(rawInput.state) && !rawInput.state.editingMealId && response.meal.items.length === 1
    ? tradedFood(rawInput.message, rawInput.state.currentMealItems) : null;
  if (traded) {
    const swapped = await runMealAssistant({ ...rawInput, message: traded, typedMessage: undefined, conversationHistory: [], state: { ...rawInput.state, ...emptyCard, activeQuestion: null } }, { ...dependencies, trace: createFoodPipelineTrace() });
    return swapped.meal.items.length === 1 && swapped.meal.items[0]!.calories > 0 && !swapped.should_ask_clarification ? swapped : askWhichFoodToResize(input);
  }
  if (trace.decisionPath !== 'model' && !dependencies.classify) {
    const separate = await readListedFoods(rawInput, response, dependencies) ?? await addMeasuredFoods(rawInput, response, dependencies);
    if (separate) return withUsdaForUnread(rawInput, separate);
  }
  if (trace.decisionPath !== 'model' && !dependencies.classify) {
    const short = await withShortFollowUp(rawInput, response, dependencies);
    if (short) return short;
  }
  if (trace.decisionPath !== 'model' && !dependencies.classify && droppedLiveMeal(rawInput, response)) return keepLiveMeal(rawInput, response);
  return trace.decisionPath === 'model' ? preferRecordsOverModelGuess(input, response) : withPartOfPackage(input, withUsdaForUnread(input, askInsteadOfGuessing(input, preferMenuOverGuess(input, preferUsdaOverGuess(input, withSourcedResize(input, response))))));
}

const isOpenCard = (state: MealAssistantState) => state.currentMealItems.length > 0 && !state.saved && !state.pendingClarification;

/** One message about several foods on the card. Every other row stays as it is. */
function withCardEdit(input: MealAssistantRunInput): MealAssistantResponse | null {
  const { state, message } = input;
  const edit = isOpenCard(state) ? readCardEdit(message, state.currentMealItems) : null;
  if (!edit) return null;
  const finish = (response: MealAssistantResponse) => finalizeResponse(response, input, input.context ?? emptyContext);
  if (edit.kind === 'say') return finish(buildRemovalReply({ kind: 'reply', reply: edit.reply }, message, state));
  if (edit.kind === 'drop') return finish(buildRemovalReply({ kind: 'remove', indexes: edit.indexes }, message, state));
  const items = state.currentMealItems.map((item, index) => {
    const change = edit.changes.get(index);
    return change ? applyCountCorrection(item, change) : item;
  });
  if (!items.every((item): item is ParsedFoodItem => Boolean(item))) return null;
  const changed = items.filter((_, index) => edit.changes.has(index)).map((item) => formatParsedItemLabel(item)).join(' and ');
  const response = buildCountChangeResponse(message, state, items, items[0]!);
  const reply = `Updated that to ${changed}. About ${Math.round(sumTotals(items).calories)} calories total.`;
  return finish({ ...response, assistant_reply: reply, next_state: { ...response.next_state, lastAssistantReply: reply } });
}

/** Without the AI: "chicken ones", "with a bun" or "more rice" about the food on the card. */
async function withShortFollowUp(input: MealAssistantRunInput, response: MealAssistantResponse, dependencies: MealAssistantDependencies): Promise<MealAssistantResponse | null> {
  const { state, message } = input;
  // "Salad" gets a question. "With ranch" answers it and isn't a food called "with ranch".
  const base = !state.currentMealItems.length && state.pendingClarification && /^with\s/i.test(message.trim()) ? state.previousUserMessage?.trim() : null;
  if (base && base.length < 40 && !/\d|\bwith\b/i.test(base)) {
    return runMealAssistant({ ...input, message: `${base} ${message.trim()}`, typedMessage: undefined, conversationHistory: [], state: { ...state, ...emptyCard, activeQuestion: null } }, { ...dependencies, trace: createFoodPipelineTrace() });
  }
  if (!isOpenCard(state) || state.editingMealId || response.should_save_meal) return null;
  const rows = state.currentMealItems;
  const usable = (item: ParsedFoodItem) => item.calories > 0 && item.confidence_label !== 'Needs Review' && !placeholderEstimates.has(item) && !namedAfterSentence(item.food_name);
  const added = response.meal.items.filter((item) => !rows.some((row) => row.food_name === item.food_name));
  // "With 2 tbsp oat milk" isn't logged by a whole cup of it.
  const spoons = Number(message.trim().match(/^with\s+(\d+(?:\.\d+)?)\s*(?:tbsps?|tsps?|cups?|oz|g|slices?)\b/i)?.[1] ?? NaN);
  const loggedFood = added.length > 0 && added.every(usable) && !(added.length === 1 && spoons && added[0]!.quantity !== spoons);
  const run = (next: string, from: MealAssistantState) => runMealAssistant({ ...input, message: next, typedMessage: undefined, conversationHistory: [], state: from }, { ...dependencies, trace: createFoodPipelineTrace() });
  const lookUp = async (food: string) => {
    const looked = await run(food, { ...state, ...emptyCard, activeQuestion: null, previousUserMessage: null, sourceReusableMealId: null });
    const [found] = looked.meal.items;
    return !looked.should_ask_clarification && looked.meal.items.length === 1 && usable(found!) ? found! : null;
  };
  const withFoods = async (current: MealAssistantState, foods: string[]) => {
    const items: ParsedFoodItem[] = [];
    for (const food of foods) {
      const found = await lookUp(food);
      if (!found) return null;
      items.push(found);
    }
    return buildDirectFoodEstimateResponse({ input: { ...input, state: current }, state: current, items, context: input.context ?? emptyContext, intent: 'add_to_current_meal' });
  };
  const swap = readSwap(response.next_state.previousUserMessage ?? message, rows);
  if (swap && !/^\d+(?:\.\d+)?\s*(?:g|grams?|oz|ounces?|cups?|slices?|pieces?|tbsp|tsp)?$/.test(swap.food)) {
    const old = rows[swap.index]!;
    const inIts = (item: ParsedFoodItem) => sharesItemName(item.unit, item.food_name);
    const now = response.meal.items[swap.index];
    // "1 tbsp banana" for a spoon of butter, or a turkey sandwich counted in grilled cheeses: the old food's amount stayed.
    const oldAmount = Boolean(now && now.food_name !== old.food_name && now.unit === old.unit && !/^servings?$/i.test(now.unit) && !inIts(now));
    const kept = response.meal.items.some((item) => item.food_name === old.food_name);
    const found = kept || oldAmount ? await lookUp(swap.food) : null;
    // A double burger with fewer calories than the single is the wrong food.
    const smaller = found && /\b(?:double|triple)\b/.test(swap.food) && found.calories <= old.calories;
    if (found && !smaller && (kept || inIts(found))) {
      return finalizeResponse(buildCountChangeResponse(message, state, rows.map((row, index) => (index === swap.index ? found : row)), found), input, input.context ?? emptyContext);
    }
  }
  const same = response.meal.items.length === rows.length && rows.every((row, index) => { const now = response.meal.items[index]!; return now.food_name === row.food_name && now.quantity === row.quantity && now.unit === row.unit && Math.round(now.calories) === Math.round(row.calories); });
  // "No cheese" on a ham and cheese sandwich said "Updated" and changed nothing.
  const without = same ? message.trim().match(/^(?:no|without|hold the|minus)\s+(?:the\s+)?([a-z]+(?: [a-z]+){0,2})[.!]*$/i)?.[1] : null;
  if (without && !/^(?:i|an?|you|we|it|please|thanks?|thank you|problem|worries|way|idea|more|changes?|need|that)\b/i.test(without) && !readShortFollowUp(message, rows)) {
    const removal = resolveRemoval(`remove ${without}`, rows);
    if (removal) return finalizeResponse(buildRemovalReply(removal, message, state), input, input.context ?? emptyContext);
  }
  const plan = readShortFollowUp(message, rows);
  if (plan?.kind === 'ask') {
    const name = rows[plan.index]!.food_name.toLowerCase();
    const question = `How much ${name} was it in total?`;
    return { ...buildDirectResponse({ intent: 'meal_review', assistantReply: question, nextState: state, message, activeQuestion: question }), should_ask_clarification: true, clarification_question: question };
  }
  if (plan?.kind === 'which' && !state.activeQuestion && !state.lastAssistantQuestion) return askWhichFoodToResize(input);
  if (plan?.kind === 'say') {
    const sized = await run(plan.message, state);
    const after = plan.add ? await withFoods(sized.next_state, plan.add) : sized;
    if (after && sized.meal.items.length === rows.length) return after;
  }
  // "With 2 tbsp sour cream" came back as 1 tbsp.
  const amountLost = plan?.kind === 'add' && plan.foods.length === 1 && added.length === 1 && /^\d/.test(plan.foods[0]!) && added[0]!.quantity !== Number.parseFloat(plan.foods[0]!);
  if (plan?.kind === 'add' && !(plan.loose && loggedFood && !amountLost)) {
    const after = await withFoods(state, plan.foods);
    if (after) return after;
  }
  if (plan?.kind === 'replace' && !(plan.loose && loggedFood)) {
    const found = await lookUp(plan.food);
    if (found && sharesItemName(rows[plan.index]!.food_name, found.food_name) && holdsWords(found.food_name, plan.named ?? '')) {
      return finalizeResponse(buildCountChangeResponse(message, state, rows.map((row, index) => (index === plan.index ? found : row)), found), input, input.context ?? emptyContext);
    }
  }
  // "With meat sauce" is meat sauce, even when only its name is known.
  const extra = message.trim().match(/^with\s+(?:an?\s+|some\s+)?(.+)$/i)?.[1];
  if (extra && added.some((item) => /^with\s/i.test(item.food_name))) return run(`add ${extra}`, state);
  if (!response.meal.items.some((item) => namedAfterSentence(item.food_name) && !rows.some((row) => row.food_name === item.food_name))) return null;
  return buildDirectResponse({
    intent: 'meal_review',
    assistantReply: `I couldn't tell what to change, so nothing changed. The card still has ${rows.map((row) => row.food_name).join(', ')}. Say "add" and a food, or edit a row on the card.`,
    nextState: state,
    message,
  });
}

/** Looks up one row again at the amount the person just gave. Every other row stays as it is. */
async function withRestatedAmount(input: MealAssistantRunInput, run: (next: MealAssistantRunInput) => Promise<MealAssistantResponse>) {
  const { state } = input;
  const amount = isOpenCard(state) ? restatedAmount(input.message, state.currentMealItems) : null;
  // "No fries, I had a side salad instead" is a different food at its own amount.
  const trade = !amount && isOpenCard(state) && !state.editingMealId && !state.activeQuestion ? readTrade(input.message, state.currentMealItems) : null;
  const restated = amount ?? trade;
  if (!restated) return null;
  const looked = await run({ ...input, message: restated.food, typedMessage: undefined, conversationHistory: [], state: { ...state, ...emptyCard, editingMealId: null, sourceReusableMealId: null } });
  const [found] = looked.meal.items;
  const logged = state.currentMealItems[restated.index]!;
  if (looked.should_ask_clarification || looked.meal.items.length !== 1 || !(found!.calories > 0) || (trade ? found!.confidence_label === 'Needs Review' : !sharesItemName(logged.food_name, found!.food_name))) return null;
  const items = state.currentMealItems.map((item, index) => (index === restated.index ? found! : item));
  return finalizeResponse(buildCountChangeResponse(input.message, state, items, found!), input, input.context ?? emptyContext);
}

/** A message that only describes a food on the card replaces that row. */
function withDescribedFood(input: MealAssistantRunInput, response: MealAssistantResponse) {
  if (!isOpenCard(input.state) || response.should_save_meal) return response;
  const index = describedRow(input.message, input.state.currentMealItems, response.meal.items);
  if (index === null) return response;
  const found = response.meal.items.at(-1)!;
  const items = input.state.currentMealItems.map((item, position) => (position === index ? found : item));
  return finalizeResponse(buildCountChangeResponse(input.message, input.state, items, found), input, input.context ?? emptyContext);
}

/** The person read the calories off the package, so their number replaces the one we would have looked up. */
async function withStatedNumbers(typed: MealAssistantRunInput, run: (next: MealAssistantRunInput) => Promise<MealAssistantResponse>) {
  // "It had 850 calories" answers a question about the burrito, so that question is settled.
  const answer = typed.state.currentMealItems.length ? null : foodThenCalories(typed.message, typed.state.previousUserMessage);
  const input = answer ? { ...typed, state: { ...typed.state, ...emptyCard, activeQuestion: null } } : typed;
  const { state } = input;
  if ((state.currentMealItems.length && !state.saved) || state.pendingClarification || state.editingMealId) return null;
  const stated = foodWithItsNumbers(answer ?? input.message);
  if (!stated) return null;
  const looked = await run({ ...input, message: stated.food, typedMessage: undefined });
  // "A sandwich, 450 calories" needs no questions about the bread.
  const vague = looked.should_ask_clarification && !looked.meal.items.length && !/^\d/.test(stated.food) && /^(?:For the|What kind of|Which|(?:Could|Can) you)\b.*\?/.test(looked.assistant_reply)
    ? calorieOnlyItem(stated.food.replace(/^(?:an?|one|some|the)\s+/i, ''), stated.calories) : null;
  if (vague) return numbersResponse(input, { ...vague, ...stated.macros });
  const asked = looked.should_ask_clarification && /^I don't have nutrition for /.test(looked.assistant_reply);
  if (looked.should_save_meal || (!asked && (looked.should_ask_clarification || looked.meal.items.length !== 1))) return null;
  if (!asked && looked.meal.items[0]!.calories === stated.calories && !Object.keys(stated.macros).length) return looked;
  const set = await run({ ...input, message: `${stated.calories} calories`, typedMessage: undefined, state: looked.next_state });
  const [item] = set.meal.items;
  if (set.meal.items.length !== 1 || item!.calories !== stated.calories) return null;
  return numbersResponse(input, { ...item!, ...stated.macros });
}

function numbersResponse(input: MealAssistantRunInput, item: ParsedFoodItem) {
  return buildDirectFoodEstimateResponse({
    input, state: input.state, items: [{ ...item, original_user_text: input.message }], context: input.context ?? emptyContext, intent: 'new_food_item',
  });
}

const asksAboutFood = /^\s*(?:(?:hey|ok|okay|so|um|yo|wait)[,\s]+)*(?:how (?:many|much) (?:cal|cals|calories|kcals?|protein|carbs?|fat)\b|(?:what(?:'?s| is| are)? )?(?:the )?(?:cal|cals|calories|macros|protein) (?:in|for|of)\b|(?:can|should|could) i (?:eat|have)\b|(?:what if|if) i (?:eat|ate|have|had)\b)/i;

/** "How many calories in a banana" gets the number. The card stays in case they had one. */
function answerCalorieQuestion(message: string, response: MealAssistantResponse): MealAssistantResponse {
  const items = response.meal.items;
  if (!asksAboutFood.test(message) || response.intent !== 'new_food_item' || !items.length || response.should_ask_clarification || response.should_save_meal) return response;
  if (!items.every((item) => item.calories > 0)) return response;
  const totals = sumTotals(items);
  const names = items.map((item) => (item.quantity === 1 ? `1 ${formatPendingMealItemTitle(item)}` : formatPendingMealItemTitle(item)));
  const listed = names.length < 2 ? names[0]! : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  const reply = `${listed}: ${items.every((item) => item.confidence_label === 'Verified' || item.confidence_label === 'Matched') ? '' : 'about '}${Math.round(totals.calories)} calories, with ${Math.round(totals.protein)}g protein, ${Math.round(totals.carbs)}g carbs and ${Math.round(totals.fat)}g fat. Nothing is logged yet. Save it if you had it.`;
  return { ...response, assistant_reply: reply, next_state: { ...response.next_state, lastAssistantReply: reply } };
}

/**
 * Foods they added themselves, by the name they gave them: "2 pieces of moms lasagna and a salad". The rest of
 * the message is read as usual. Their own names aren't in any database, so nothing else can find them.
 */
async function withOwnFoods(input: MealAssistantRunInput, dependencies: MealAssistantDependencies, run: (next: MealAssistantRunInput) => Promise<MealAssistantResponse>) {
  const { state } = input;
  const own = (dependencies.learnedFoods ?? []).filter((food) => food.own);
  if (!own.length || state.editingMealId || state.pendingClarification || isQuestionLikeText(input.message)) return null;
  const plain = (text: string) => learnedFoodMatchKey(text.replace(/['’]/g, ''));
  const said = (input.typedMessage ?? input.message).trim().replace(/[.!\s]+$/, '');
  const adding = said.match(/^(?:(?:please\s+)?add|and|plus|also|i also had)\s+(.+)$/i)?.[1];
  if (isOpenCard(state) && !adding) return null;
  const meal = (adding ?? said).replace(/^(?:i\s+)?(?:just\s+)?(?:had|ate|drank|log)\s+/i, '').replace(/\s+(?:for|at)\s+(?:breakfast|lunch|dinner|(?:a\s+)?snack)$/i, '');
  const find = (part: string) => {
    const words = part.trim().replace(/^(half)\s+(?:of\s+)?(?:an?|my|the)\s+/i, '0.5 ').replace(/^half\s+/i, '0.5 ');
    const [, count, rest = ''] = words.match(/^(\d+(?:\.\d+)?|\d+\/\d+|an?|one|two|three|four|five|six)\s+(.+)$/i) ?? [null, null, words];
    const quantity = count ? readAmount(`${count} x`).amount.quantity : 1;
    const [, unit, named] = rest.match(/^([a-z]+)\s+of\s+(.+)$/i) ?? [null, null, rest];
    const food = own.find((each) => plain(each.foodName) === plain(named!));
    // "2 Greek yogurt" counts servings of theirs, whatever one serving is.
    return food && buildLearnedFoodItem({ name: food.foodName, brand: null, quantity, unit: unit ?? 'serving' }, [food]);
  };
  const whole = find(meal);
  const parts = whole ? [] : splitFoods(meal, pairJoiner);
  const found = parts.map(find);
  if (!whole && !found.some(Boolean)) return null;
  const others = parts.filter((_, index) => !found[index]);
  const rest = others.length ? await run({ ...input, message: others.join(', '), typedMessage: undefined, conversationHistory: [], state: { ...state, ...emptyCard, sourceReusableMealId: null } }) : null;
  if (rest && (rest.should_ask_clarification || !rest.meal.items.length)) return null;
  const left = [...(rest?.meal.items ?? [])];
  // Their food keeps its place in the list when the other parts came back one row each.
  const items = whole ? [whole] : left.length === others.length ? found.map((item) => item || left.shift()!) : [...found.filter((item): item is ParsedFoodItem => Boolean(item)), ...left];
  return finalizeResponse(buildDirectFoodEstimateResponse({ input, state, items, context: input.context ?? emptyContext, intent: adding && isOpenCard(state) ? 'add_to_current_meal' : 'new_food_item' }), input, input.context ?? emptyContext);
}

/** The person taught the app their own crackers, so the usual amount doesn't replace theirs. */
function usesOwnAmount(message: string, dependencies: MealAssistantDependencies) {
  const learned = dependencies.learnedFoods ?? dependencies.resolveItemNutrition?.learnedFoods ?? [];
  return learned.length > 0 && splitFoods(message, pairJoiner).some(part => learned.some(food => food.matchKey === learnedFoodMatchKey(readAmount(part.toLowerCase().trim()).name)));
}

const listedAmount = /^(?:\d+(?:\.\d+)?\s*|(?:an?|half|one|two|three|four|five|six|seven|eight|nine|ten)\s+)[a-z]/i;
const drinkWithAmount = /^((?:an?\s+|\d+\s+)?(?:(?:cups?|mugs?|glass(?:es)?)\s+(?:of\s+)?)?(?:(?:hot|iced|black|green|decaf)\s+)*(?:coffee|cold brew|tea|americano))\s+with\s+(\d.+)$/i;
const drinkWithExtra = /^(.*\b(?:coffee|cold brew|tea|americano))\s+with\s+((?:\d[^,]*?\s)?[a-z]+(?: [a-z]+)?)[.!\s]*$/i;
const leadingMeasure = /^(?:(?:an?|half(?:\s+an?)?|\d+(?:\.\d+)?)\s+)?(?:(?:glass|cup|mug|bottle|can|bowl|plate|bag|slice|piece)(?:es|s)?\s+(?:of\s+)?)?/i;

const cerealAndMilk = /^((?:(?:an?|one|\d+(?:\.\d+)?)\s+)?(?:(?:bowls?|cups?)\s+(?:of\s+)?)?(?:[a-z']+\s+){0,3}(?:cheerios|flakes|krispies|bran|chex|charms|loops|crunch|granola|cereal|kix|life|special k))\s+(?:with|and|in)\s+((?:\d[\d./]*\s+(?:cups?|oz)\s+(?:of\s+)?)?(?:(?:skim|whole|2%|1%|oat|almond|soy|nonfat|reduced fat)\s+)?milk)$/i;

/**
 * Without a model, "4 oz chicken breast, half an avocado, 1 cup oatmeal" could lose a food or read 4 oz as 1.
 * When every part of a list starts with its own amount and the answer doesn't hold them all, each part is
 * read alone. The list is used only if every part turns into exactly one food with real numbers.
 */
async function readListedFoods(rawInput: MealAssistantRunInput, response: MealAssistantResponse, dependencies: MealAssistantDependencies) {
  const { state } = rawInput;
  if (state.pendingClarification || state.editingMealId || (state.currentMealItems.length && !state.saved) || response.should_save_meal || isQuestionLikeText(rawInput.message)) return null;
  const text = normalizeQuantityNotation(rawInput.message)
    // A bare "salad" gets a question, so "salad with ranch" came back as the ranch alone.
    .replace(/^\s*(?:an?\s+|my\s+)?salad with\s+/i, (lead) => (response.meal.items.some((row) => /\bsalad\b/i.test(row.food_name)) ? lead : '1 side salad, '))
    .replace(/^\s*(?:for (?:breakfast|lunch|dinner|a snack)\s*[:,]?\s*)?(?:(?:i|just)\s+)*(?:(?:had|ate|drank)\s+)?/i, '');
  // "1 tbsp honey with 3 strips of bacon" measures two foods. "A hot dog with a bun" is one.
  const parts = (/^\d/.test(text) ? text.replace(text.split(/\s+with\s+/i).length > 2 ? /\s+with\s+(?=\d|half\b|an? )/gi : /\s+with\s+(?=\d|half\b|an? (?:glass|cup|side|slice|can|bottle|bowl) of\b)/gi, ', ') : text)
    .split(/\s*(?:\n|;|\+|,(?:\s*and\b)?|\band\b|&)\s*/).map((part) => part.trim()).filter(Boolean);
  const rows = response.meal.items;
  // In "coffee with 2 tbsp almond milk and 1 tsp sugar" the first part holds two amounts, and the coffee took the milk's.
  const [, ownDrink, inDrink] = parts.length > 1 && parts[0]!.match(drinkWithAmount) || [];
  if (ownDrink) parts.splice(0, 1, /^(?:\d|an?\s)/i.test(ownDrink) ? ownDrink : `1 cup ${ownDrink}`, inDrink!);
  if (parts.length > MAX_MERGED_ITEMS) return null;
  const measured = parts.every((part) => listedAmount.test(part));
  // "Cheeseburger and cheese" came back as the cheese alone. "Mac and cheese" is one row that names both.
  const bare = /^[a-z][a-z']*(?: [a-z][a-z']*){0,2}$/i;
  // "Coffee with 2 tbsp cream" came back as 2 tbsp of coffee with cream.
  const [, base, extra] = text.match(/^([a-z][a-z']*(?: [a-z][a-z']*){0,2})\s+with\s+(\d.+)$/i) ?? [];
  const mixed = base && extra && parts.length === 1 && rows.length === 1 && /\b(?:coffee|cold brew|tea|oatmeal|yogurt|cereal|toast)$/i.test(base) && (
    extra.startsWith(String(rows[0]!.quantity)) && /\bwith\b/i.test(rows[0]!.food_name)
    // "Coffee with 2 tsp sugar" came back as plain coffee.
    || !itemCoversTerm(rows, extra.replace(leadingMeasure, '').replace(/^(?:tbsps?|tsps?|packets?)\s+(?:of\s+)?/i, '')) && !/\bwith\b/i.test(rows[0]!.food_name));
  if (mixed) parts.splice(0, 1, base, extra);
  // "Honey nut cheerios with milk" came back as the milk alone, and "cheerios and milk" as almond milk.
  const [, coldCereal, itsMilk] = text.match(cerealAndMilk) ?? [];
  const cerealLost = Boolean(coldCereal && itsMilk) && (!itemCoversTerm(rows, coldCereal!) || rows.some((row) => /\balmond\b/i.test(row.food_name) && !/\balmond\b/i.test(text)) || rows.some((row) => !(row.calories > 0)));
  // "6 pierogies with sour cream" came back as the sour cream.
  const [, countedFood, onIt] = cerealLost ? [] : text.match(/^(\d{1,2}\s+(?:[a-z']+\s+)?[a-z']+s)\s+(?:with|and)\s+([a-z][a-z' ]*)$/i) ?? [];
  // "5 meatballs with marinara" was five servings of marinara.
  const oneRow = rows.some((row) => row.unit === 'serving' && Number(row.quantity) === parseInt(countedFood ?? '', 10) && Number(row.quantity) > 1 && /\bwith\b/i.test(row.food_name));
  const countLost = Boolean(countedFood && onIt) && rows.length > 0 && (oneRow || !rows.some((row) => row.calories > 0 && itemCoversTerm([row], countedFood!)));
  if (countLost) parts.splice(0, parts.length, countedFood!, onIt!);
  if (cerealLost) parts.splice(0, parts.length, coldCereal!, /^\d/.test(itsMilk!) ? itsMilk! : `1 cup ${itsMilk!}`);
  // "Milk and milk chocolate" logged almond milk, and "rice and rice cakes" lost the rice: one name sits inside the other.
  const foodsNamed = parts.map((part) => usdaFoodWords(part));
  const nested = parts.length === 2 && parts.every((part) => bare.test(part)) && foodsNamed[0]!.length > 0 && foodsNamed[1]!.length > 0
    && foodsNamed[0]!.length !== foodsNamed[1]!.length && (foodsNamed[0]!.every((word) => foodsNamed[1]!.includes(word)) || foodsNamed[1]!.every((word) => foodsNamed[0]!.includes(word)));
  const halfRead = nested || mixed || cerealLost || countLost || parts.length === 2 && rows.length === 1 && parts.every((part) => bare.test(part)) && !/\b(?:and|with)\b|&/i.test(rows[0]!.food_name)
    && parts.filter((part) => itemCoversTerm(rows, part)).length === 1;
  if (parts.length < 2) return null;
  // A comma also sets off how a food was cooked ("salmon, baked"), so an unmeasured part only counts after "and".
  if (!measured && !halfRead && (/[,;\n]/.test(text.replace(/^1 side salad, /, '')) || !(parts.some((part) => listedAmount.test(part)) && parts.every((part) => listedAmount.test(part) || /^[a-z][a-z']*(?: [a-z][a-z']*){0,2}$/i.test(part))))) return null;
  const answered = (part: string) => {
    const said = part.match(/^(\d+(?:\.\d+)?)\s*(g|grams?|oz|ounces?|tbsps?|tablespoons?|tsps?|teaspoons?|cups?)\b/i);
    return !said || rows.some((row) => row.quantity === Number(said[1]) && (normalizeQuantityUnit(row.unit) === normalizeQuantityUnit(said[2]!) || (/^(?:oz|ounces?)$/i.test(said[2]!) && /^fl oz$/i.test(row.unit))));
  };
  if (!nested && rows.length >= parts.length && rows.every((row) => row.calories > 0 || row.confidence_label !== 'Needs Review') && parts.every(answered)) return null;
  // "2 cups mac and cheese" is one food. Without an amount on each part, only an amount that went missing splits the list.
  if (!measured && !halfRead && !text.startsWith('1 side salad, ') && (rows.length < parts.length || parts.every(answered))) return null;
  // "A venison steak, 6 oz" is one food and its weight.
  if (parts.some((part) => /^(?:(?:about|around|like|roughly|maybe)\s+)*(?:\d+(?:\.\d+)?|an?|half(?: an?)?|[a-z]+)\s*(?:oz|ounces?|g|grams?|lbs?|pounds?|ml|cups?|tbsps?|tablespoons?|tsps?|teaspoons?|slices?|pieces?|servings?)$/i.test(part))) return null;
  const items: ParsedFoodItem[] = [];
  for (const part of parts) {
    const byName = nested ? usdaNamedRow(part, part) : null;
    if (byName) { items.push(byName); continue; }
    const only = { ...rawInput, message: part, typedMessage: part };
    const first = await runMealAssistant(only, { ...dependencies, classify: async (input) => classifyFallback(input), trace: createFoodPipelineTrace() });
    // "2 beers" on its own is read from USDA, not asked about.
    const named = first.meal.items.length ? null : usdaNamedRow(part, part);
    const spoken = first.meal.items.length ? null : readSpokenMeal(part) ?? (named && [named]);
    const alone = spoken?.length === 1 ? { ...first, should_ask_clarification: false, meal: { ...first.meal, items: spoken } } : first;
    const read = alone.should_ask_clarification || alone.meal.items.length !== 1 ? undefined : alone.meal.items[0]!;
    // The whole message may already hold this food at the amount given ("a glass of orange juice").
    const item = read && (read.calories > 0 || read.confidence_label !== 'Needs Review') ? read
      : rows.find((row) => row.calories > 0 && row.confidence_label !== 'Needs Review' && answered(part) && itemCoversTerm([row], part.replace(leadingMeasure, '')) && !items.includes(row));
    // "Cream" could be several things, so the coffee keeps its usual cream instead of becoming 2 tbsp of coffee.
    if (!item && mixed) return runMealAssistant({ ...rawInput, message: `${base} with ${extra!.replace(leadingMeasure, '').replace(/^\d+(?:\.\d+)?\s*(?:tbsps?|tsps?|oz|cups?|g)\s+(?:of\s+)?/i, '')}`, typedMessage: undefined }, { ...dependencies, trace: createFoodPipelineTrace() });
    if (!item) return null;
    items.push(item);
  }
  // Peanut butter cups read as peanut butter is the wrong food twice.
  if (nested && items[0]!.food_name === items[1]!.food_name) return null;
  return buildDirectFoodEstimateResponse({ input: rawInput, state, items, context: rawInput.context ?? emptyContext, intent: 'new_food_item' });
}

/** "Add 2 tbsp cream and 1 tsp sugar" resized the coffee to 1 tsp. Foods with their own amounts that aren't on the card join it. */
async function addMeasuredFoods(rawInput: MealAssistantRunInput, response: MealAssistantResponse, dependencies: MealAssistantDependencies) {
  const { state } = rawInput;
  const said = isOpenCard(state) && !state.editingMealId ? rawInput.message.match(/^\s*(?:please\s+)?(?:also\s+)?((?:add|plus|and|with)\s+(?:in\s+)?)?(\d[^?]*?)[.!\s]*$/i) : null;
  if (!said || response.should_save_meal) return null;
  // "Half and half" is one food, and neither half of it is an amount.
  const parts = said[2]!.replace(/\bhalf (?:and|&|n) half\b/gi, 'half~half').split(/\s*(?:,(?:\s*and\b)?|\+|&|\band\b)\s*/).filter(Boolean).map((part) => part.replace('half~half', 'half and half'));
  if (!said[1] && parts.length < 2) return null;
  if (parts.length > MAX_MERGED_ITEMS || !parts.some((part) => /^\S+ more /i.test(part)) && response.meal.items.length >= state.currentMealItems.length + parts.length) return null;
  const items: ParsedFoodItem[] = [];
  const unread: string[] = [];
  let card = state;
  for (const part of parts) {
    // "2 more eggs and 1 banana" counts up the eggs.
    if (/^\d+(?:\.\d+)? more [a-z]/i.test(part) && itemCoversTerm(card.currentMealItems, part.replace(/^\S+ more /i, ''))) {
      const counted = await runMealAssistant({ ...rawInput, message: part, typedMessage: part, state: card }, { ...dependencies, trace: createFoodPipelineTrace() });
      if (counted.intent !== 'quantity_change') return null;
      card = { ...card, currentMealItems: counted.meal.items };
      continue;
    }
    const food = part.replace(leadingMeasure, '').replace(/^(?:tbsps?|tablespoons?|tsps?|teaspoons?|oz|ounces?|fl oz|g|grams?|ml|scoops?|packets?)\s+(?:of\s+)?/i, '');
    if (!listedAmount.test(part) || food === part || !/[a-z]{3}/i.test(food) || /\b(?:more|extra|another|less|fewer)\b/i.test(part) || itemCoversTerm(card.currentMealItems, food)) return null;
    const alone = { ...rawInput, message: part, typedMessage: part, state: { ...state, ...emptyCard, previousUserMessage: null, lastAssistantReply: null } };
    const usable = (item?: ParsedFoodItem | null) => (item && item.calories > 0 && item.confidence_label !== 'Needs Review' ? item : null);
    const item = usable((await runMealAssistant(alone, { ...dependencies, classify: async (input) => classifyFallback(input), trace: createFoodPipelineTrace() })).meal.items[0])
      ?? usable(usdaNamedRow(part, part))
      ?? (getServerOpenAIApiKey() && !dependencies.model?.down ? usable((await runMealAssistant(alone, { ...dependencies, trace: createFoodPipelineTrace() })).meal.items[0]) : null);
    // A read that kept the amount in the name ("2 tbsp half and half") shows it twice.
    if (item) items.push({ ...item, food_name: item.food_name.toLowerCase() === part.toLowerCase() ? food.charAt(0).toUpperCase() + food.slice(1) : item.food_name });
    else unread.push(part);
  }
  if (!items.length) return null;
  const added = buildDirectFoodEstimateResponse({ input: rawInput, state: card, items, context: rawInput.context ?? emptyContext, intent: 'add_to_current_meal' });
  // "2 tbsp walnuts and 1 cup milk" added the milk and never mentioned the walnuts.
  return unread.length ? { ...added, assistant_reply: `${added.assistant_reply} I couldn't read ${unread.join(' or ')}, so that isn't counted yet. Send it with its calories to add it.` } : added;
}

/** Without a model, a message nobody could place used to replace the whole meal under review. */
function droppedLiveMeal({ message, state }: MealAssistantRunInput, response: MealAssistantResponse) {
  if (!state.currentMealItems.length || state.saved || state.pendingClarification || state.editingMealId || response.should_save_meal) return false;
  if (response.intent !== 'new_food_item' || !response.meal.items.length || startsAnotherMeal(message.toLowerCase()) || startNewRegex.test(message) || /\b(?:replace|swap|instead)\b/i.test(message)) return false;
  const after = new Set(response.meal.items.map((item) => item.food_name));
  return !state.currentMealItems.some((item) => after.has(item.food_name));
}

const isUnread = (item: ParsedFoodItem) => item.confidence_label === 'Needs Review' && !item.calories && !item.protein && !item.carbs && !item.fat;

/** Foods whose last word is another food: the beef burger, slice of toast or tablespoon of butter took their place. */
const ownKinds = /\b((?:veggie|vegetarian|black bean|turkey|chicken|salmon)(?= burgers?\b)|french(?= toast\b(?! sticks?))|(?:almond|cashew)(?= butter\b(?! (?:cups?|cookies?|crunch)))) (burger|toast|butter)(?=s?\b)/i;

function ownKindOfFood(items: ParsedFoodItem[], message: string) {
  const [phrase, kind, food] = message.match(ownKinds) ?? [];
  if (!phrase || new RegExp(`\\b${kind}`, 'i').test(message.replace(phrase, ''))) return items;
  const named = (item: ParsedFoodItem, word: string) => new RegExp(`\\b${word}s?\\b`, 'i').test(item.food_name);
  const at = items.findIndex((item) => named(item, food!) && (!named(item, kind!) || isFlatGuess(item)));
  if (at < 0) return items;
  const amount = message.match(new RegExp(`((?:\\d+(?:\\.\\d+)?|an?|one|two|three|four)\\s+(?:(?:slices?|tbsps?|tablespoons?|tsps?|teaspoons?|oz)\\s+(?:of\\s+)?)?)${phrase}`, 'i'))?.[1] ?? '';
  const trailing = message.match(new RegExp(`${phrase}\\s+((?:\\d+)\\s+(?:slices?|tbsps?))\\b`, 'i'))?.[1];
  const row = usdaNamedRow(`${trailing ? `${trailing} ` : amount || (food!.toLowerCase() === 'butter' ? '1 tbsp ' : '')}${phrase}`, message);
  if (!row || !(row.calories > 0)) return items;
  // "Salmon burger" had also logged a piece of salmon.
  return items.map((item, index) => (index === at ? row : item)).filter((item) => item === row || !named(item, kind!));
}

/** "15 g burger" came back as a whole burger, and "1 cup 2% greek yogurt" as one container. */
function lostAmount(items: ParsedFoodItem[], typed: string) {
  const { amount } = readAmount(plainAmounts(amountFirst(typed).toLowerCase()));
  if (items.length !== 1 || !amount.stated || !/^(?:g|grams?|oz|ounces?|cups?|tbsp|tablespoons?)$/.test(amount.unit ?? '') || /\b(?:and|with|plus)\b|,|&/i.test(amountFirst(typed))) return false;
  return items[0]!.quantity === 1 && !/^(?:g|grams?|oz|fl oz|ounces?|ml|cups?|tbsp|tablespoons?)$/i.test(items[0]!.unit) && !(items[0]!.normalizedGrams && MASS_UNITS.test(amount.unit!));
}

const amountFirst = (typed: string) => typed.replace(/^([a-z\d][a-z\d%' ]*?[a-z]),?\s+((?:an?|half an?|\d[\d./]*)\s*(?:cups?|oz|ounces?|g|grams?|tbsp))$/i, '$2 $1');

const MASS_UNITS = /^(?:g|grams?|oz|ounces?)$/;

/** "Half a can of black beans" had logged the whole can. */
function withPartOfPackage(input: MealAssistantRunInput, response: MealAssistantResponse) {
  const { state, message } = input;
  const said = message.match(/^\s*(?:i\s+)?(?:(?:just\s+)?(?:had|ate|drank)\s+)?(?:about\s+)?(half|0?\.5|1\/2|a (?:quarter|third)|1\/[34])\s+(?:of\s+)?(?:an?\s+|the\s+)?(can|bottle|carton|tin)\s+(?:of\s+)?[a-z][a-z' ]*[.!]*$/i);
  const [item] = response.meal.items;
  if (!said || !item || response.meal.items.length !== 1 || item.quantity !== 1 || singularUnit(item.unit.toLowerCase()) !== said[2]!.toLowerCase()
    || response.should_save_meal || state.pendingClarification || state.editingMealId || (state.currentMealItems.length && !state.saved)) return response;
  const factor = /half|5|\/2/i.test(said[1]!) ? 0.5 : /third|3/i.test(said[1]!) ? 1 / 3 : 0.25;
  const part = sourcedDishRow(message.replace(/^.*?(?=half|0?\.5|1\/)/i, ''), message) ?? { ...scaleParsedFoodItem(item, factor), quantity: Math.round(factor * 100) / 100 };
  return buildDirectFoodEstimateResponse({ input, state, items: [part], context: input.context ?? emptyContext, intent: 'new_food_item' });
}

/** "Spaghetti with meat sauce", then "2 cups": the first amount came from USDA's dish and the second from a category's average. */
function withSourcedResize(input: MealAssistantRunInput, response: MealAssistantResponse) {
  const before = input.state.currentMealItems;
  const after = response.next_state.currentMealItems;
  if (!before.length || after.length !== before.length || response.should_save_meal) return response;
  let changed = false;
  const items = after.map((item, index) => {
    const was = before[index]!;
    if (item.food_name.toLowerCase() !== was.food_name.toLowerCase() || (item.quantity === was.quantity && item.unit === was.unit) || !/^Nutrients from |^From the /.test(was.notes ?? '') || !(isFlatGuess(item) || item.source_type === 'AI_ESTIMATE')) return item;
    const sourced = buildSpokenServingItem({ name: item.food_name, brand: null, quantity: item.quantity, unit: item.unit, modifiers: [], action: 'add', estimate: null } as unknown as MealAssistantItem);
    if (!sourced) return item;
    changed = true;
    return { ...item, ...sourced, food_name: item.food_name };
  });
  if (!changed) return response;
  const redone = buildDirectFoodEstimateResponse({ input, state: { ...input.state, currentMealItems: [] }, items, context: input.context ?? emptyContext, intent: 'new_food_item' });
  return { ...redone, intent: response.intent, assistant_reply: `Updated that. About ${Math.round(sumTotals(items).calories)} calories total.`, next_state: { ...redone.next_state, editingMealId: input.state.editingMealId } };
}

/** "Cold brew" got a question and "tortilla chips" 0 calories, though USDA has both under those names. */
function withUsdaForUnread(input: MealAssistantRunInput, response: MealAssistantResponse) {
  const { state, message } = input;
  if (state.pendingClarification || state.editingMealId || (state.currentMealItems.length && !state.saved) || response.should_save_meal || isQuestionLikeText(message)) return response;
  const typed = message.replace(/^\s*(?:(?:i|just)\s+)*(?:(?:had|ate|drank)\s+)?/i, '').replace(/[.!\s]+$/, '')
    .replace(/(?:\s+(?:today|earlier|lol|tonight|yesterday|last night|this (?:morning|afternoon|evening)|(?:for|at) (?:breakfast|lunch|dinner)|as a snack))+$/i, '');
  const guessed = response.meal.items.some((item) => isUnread(item) || isFlatGuess(item));
  const wondered = !response.meal.items.length && /^(?:I don't have nutrition for |I need a recognizable food|How much |What kind of |Roughly how much |I can log |How many grams or label servings )/.test(response.assistant_reply);
  // USDA counts "2 salmon rolls" as two pieces, and "45 g cake" had found rice cakes.
  const tiny = response.meal.items.length === 1 && response.meal.items.some((item) => (/\broll$/.test(singularUnit(item.unit)) && item.calories < 60 * item.quantity) || (/^rice cakes?$/i.test(item.food_name) && !/\brice\b/i.test(message)));
  const dish = guessed || wondered || tiny ? sourcedDishRow(typed, message) : lostAmount(response.meal.items, typed) ? sourcedDishRow(amountFirst(typed), message) ?? usdaNamedRow(amountFirst(typed), message) : null;
  // "Spaghetti with meat sauce and garlic bread" is two dishes. "Mac and cheese" is one, because "mac" alone isn't a food here.
  const [only] = response.meal.items;
  const oneRowForAll = response.meal.items.length === 1 && /,|&|\band\b|\bwith\b/i.test(only!.food_name) && normalizeText(only!.food_name) === normalizeText(typed);
  // "Mac and cheese" in a list is one food.
  const pieces = (separator: RegExp) => typed.replace(/\b(mac(?:aroni)?|biscuits|pb|peanut butter|ham|eggs?) (?:and|n|&) (cheese|gravy|j|jelly)\b/gi, '$1~$2').split(separator).map((part) => part.replace('~', ' and ').trim()).filter(Boolean);
  const listed = !dish && response.meal.items.length ? pieces(/\s*(?:,|&|\band\b)\s*/i) : [];
  // "Ramen bowl, 2 egg rolls and a beer" had lost the ramen without a word.
  const missed = listed.length > response.meal.items.length ? listed.flatMap((part) => {
    const row = sourcedDishRow(part, message);
    return row && !response.meal.items.some((item) => usdaFoodWords(row.food_name).some((word) => usdaFoodWords(item.food_name).includes(word))) ? [row] : [];
  }) : [];
  if (missed.length && !guessed && !oneRowForAll) return buildDirectFoodEstimateResponse({ input, state, items: [...missed, ...response.meal.items], context: input.context ?? emptyContext, intent: 'new_food_item' });
  const parts = !dish && (guessed || wondered || oneRowForAll) ? pieces(oneRowForAll ? /\s*(?:,|&|\band\b|\bwith\b)\s*/i : /\s*(?:,|&|\band\b)\s*/i) : [];
  const read = parts.length > 1 ? parts.map((part) => sourcedDishRow(part, message) ?? usdaNamedRow(part, message)) : [dish];
  // With nothing on the card, one dish it can read is better than a question. The rest is added as Needs Review.
  const enough = /^I (?:don't have nutrition for |need a recognizable food)/.test(response.assistant_reply) && wondered ? 1 : oneRowForAll && !only!.is_trusted ? 2 : parts.length;
  // One row for "coffee with oat milk" or "bean and cheese burrito" stays unless the first food is a dish with its own numbers.
  const known = !oneRowForAll || Boolean(parts[0] && sourcedDishRow(parts[0], message));
  const dishes = parts.length > 1 && known && read.filter(Boolean).length >= enough ? read.filter(Boolean) : parts.length > 1 ? [null] : read;
  if (dishes.every((row): row is ParsedFoodItem => Boolean(row))) return buildDirectFoodEstimateResponse({ input, state, items: dishes, context: input.context ?? emptyContext, intent: 'new_food_item' });
  if (detectBrands(message).length) return response;
  const found = ownKindOfFood(response.meal.items, message).map((item) => (isUnread(item) || isFlatGuess(item) ? sourcedDishRow(item.userTextSpan ?? item.food_name, message) ?? item : item));
  const asked = !found.length && /^(?:I don't have nutrition for |I need a recognizable food)/.test(response.assistant_reply);
  const drink = message.match(drinkWithExtra);
  const said = (drink ? [drink[1]!, drink[2]!] : [message]).map((part) => part.replace(/^\s*(?:(?:i|just)\s+)*(?:(?:had|ate|drank)\s+)?/i, '').replace(/[.!\s]+$/, ''));
  const items = asked ? said.map((part) => usdaNamedRow(part, message))
    : found.map((item) => (isUnread(item) ? usdaNamedRow(item.userTextSpan ?? item.food_name, message) ?? usdaNamedRow(`${item.quantity} ${item.food_name}`, message) ?? item : item));
  if (!items.length || !items.every((item): item is ParsedFoodItem => Boolean(item)) || items.every((item, index) => item === response.meal.items[index])) return response;
  return buildDirectFoodEstimateResponse({ input, state, items, context: input.context ?? emptyContext, intent: 'new_food_item' });
}

/** A food it could read joins the meal. Anything else leaves the card alone and says so. */
function keepLiveMeal(input: MealAssistantRunInput, response: MealAssistantResponse): MealAssistantResponse {
  const { message, state } = input;
  const counted = !/\b(?:was|were|is|are)\b/i.test(message)
    && response.meal.items.every((item) => item.calories > 0 && !placeholderEstimates.has(item));
  const readable = counted && response.meal.items.every((item) => item.confidence_label !== 'Needs Review');
  // "Sorry, baked salmon" corrects the food, so the new one takes its place.
  // After "start over" there's no meal to keep.
  if (startNewRegex.test(state.previousUserMessage?.trim() ?? '')) return response;
  // So does a closer name for the only food. "Fries" after a burger is another food.
  const onlyFood = state.currentMealItems.length === 1 ? state.currentMealItems[0]! : null;
  // "The whopper" after "a burger", both counted in burgers, says which burger it was.
  const sameKind = onlyFood && response.meal.items.some((item) => sharesItemName(onlyFood.food_name, item.food_name)
    || (/^the\b/i.test(message.trim()) && item.unit === onlyFood.unit && onlyFood.food_name.toLowerCase().includes(item.unit.toLowerCase())));
  // "Chick fil a" after "chicken sandwich" names whose it was. The found row keeps its own review badge.
  if (counted && sameKind) return response;
  if (readable && /^(?:sorry|no|oops|wait|i meant)\b/i.test(message.trim())) return response;
  if (readable) {
    return buildDirectFoodEstimateResponse({ input, state, items: response.meal.items, context: input.context ?? emptyContext, intent: 'add_to_current_meal' });
  }
  const names = state.currentMealItems.map((item) => item.food_name).join(', ');
  return buildDirectResponse({
    intent: 'meal_review',
    assistantReply: `I couldn't tell what to change, so nothing changed. The card still has ${names}. Say "add" and a food, or edit a row on the card.`,
    nextState: state,
    message,
  });
}

/** "Make it 6 wings" with eggs and toast on the card is about neither of them, so neither changes. */
function resizedAnotherFood({ message, state }: MealAssistantRunInput, response: MealAssistantResponse) {
  const before = state.currentMealItems;
  const after = response.meal.items;
  return before.length > 1 && after.length === before.length
    && before.every((item, index) => item.food_name === after[index]!.food_name)
    && before.some((item, index) => item.quantity !== after[index]!.quantity)
    && namesFoodNotInMeal(parseCorrectedServing(message)?.targetText ?? message.match(/^(?:(?:no|oh|wait|sorry)[\s,]+)*(?:actually[\s,]+an?|(?:double|triple|halve|half(?: of)?) (?:the|my))\s+(.+)$/i)?.[1] ?? '', before);
}

/** "A lot of popcorn" is counted as 8 cups. Nobody said 8, so it can't be a match. */
function asGuessedAmount(response: MealAssistantResponse): MealAssistantResponse {
  const guessed = (item: ParsedFoodItem): ParsedFoodItem => (item.confidence_label === 'Matched' || item.confidence_label === 'Verified' ? { ...item, confidence_label: 'Estimated', is_trusted: false } : item);
  return { ...response, meal: { ...response.meal, items: response.meal.items.map(guessed) }, next_state: { ...response.next_state, currentMealItems: response.next_state.currentMealItems.map(guessed) } };
}

function tradedFood(message: string, rows: ParsedFoodItem[]) {
  const said = rows.length === 1 ? message.trim().match(/^(?:(?:no|oh|wait|sorry|actually)[\s,]+)*make (?:it|that) ((?:\d+|an?|one|two|three|four|five|six|seven|eight|nine|ten)\s+([a-z][a-z ]+?))[.!]*$/i) : null;
  return said && !MEASURE_UNIT.test(said[2]!.split(' ')[0]!) && !/^(?:small|medium|large|regular|big|more|of|same|whole|short|tall|grande|venti|trenta|single|double|triple|half|decaf)\b/i.test(said[2]!) && namesFoodNotInMeal(said[2]!, rows) ? said[1]! : null;
}

function askWhichFoodToResize({ message, state }: MealAssistantRunInput) {
  const question = `Which food should I change? ${state.currentMealItems.map(item => item.food_name).join(', ')}?`;
  const reply = buildDirectResponse({ intent: 'meal_review', assistantReply: question, nextState: state, message, activeQuestion: 'Which food should I change?' });
  return { ...reply, should_ask_clarification: true, clarification_question: question };
}

const MEASURE_UNIT = /^(?:g|grams?|oz|ounces?|ml|lbs?|cups?|tbsp|tsp)$/i;
const unsureTail = /,?\s*(?:\b(?:but|and)\s+)?(?:\bi\s+)?\b(?:idk|dunno|do\s*n'?t\s+(?:know|remember)|can'?t\s+remember|cant\s+remember|not\s+sure|no\s+idea|forgot)\b.*$/i;
const questionedAmount = /^(?:(?:i\s+)?(?:just\s+)?(?:had|ate|drank)\s+)?(?:(\d+(?:\.\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|some)\s+)?(?:(?:small|medium|large|big|normal|regular)\s+)?(?:(bags?|box(?:es)?|packs?|packets?|packages?|bottles?|cans?|bowls?|cups?|plates?|servings?)\s+of\s+)?(.+)$/i;

/** "Brown rice idk how much and black beans" names rice and beans. Only the uncertain clause goes. */
function withoutUncertainty(text: string) {
  const unsure = text.match(unsureTail);
  if (!unsure) return text.trim();
  const later = splitFoods(unsure[0], pairJoiner).slice(1).map(part => part.trim())
    .filter(part => usdaFoodWords(part).length && !unsureTail.test(part) && !/^(?:maybe|probably|like|about|around|it|i|but|how|what)\b/i.test(part));
  return [text.slice(0, unsure.index).trim(), ...later].filter(Boolean).join(' and ');
}

/** One food at the amount people usually have, or null when nothing on file says what that is. */
function usualAmountOf(text: string, size: string | null): ParsedFoodItem | null {
  const match = text.trim().replace(/[.!]+$/, '').match(questionedAmount);
  if (!match) return null;
  const [, countText, containerText, name] = match as unknown as [string, string?, string?, string?];
  if (!name) return null;
  const count = countText && !/^some$/i.test(countText) ? (/^\d/.test(countText) ? Number(countText) : parseCount(countText)) : 1;
  if (!(count > 0 && count <= 20)) return null;
  const container = containerText?.toLowerCase().replace(/^boxes$/, 'box').replace(/s$/, '');
  const packaged = container && packagePortion(`${count} ${size ? `${size} ` : ''}${container} of ${name}`);
  if (packaged) return packaged;
  const assumed = (item: ParsedFoodItem) => ({ ...item, is_trusted: false, confidence_label: 'Estimated' as const, original_user_text: text, userTextSpan: text });
  const bag = packagePortion(`${count} ${size ? `${size} ` : ''}bag of ${name}`);
  if (size) return bag;
  const label = snackLabel(name);
  if (label) {
    const item = scaleCatalogFood(label, label.servingQuantity * count, label.servingUnit);
    return { ...assumed(item), notes: `Used ${count === 1 ? 'one label serving' : `${count} label servings`} of ${label.canonicalName}. Change it if you had more or less.` };
  }
  if (detectBrands(name).length) return null;
  // USDA files an omelet and scrambled eggs as one food.
  const usdaName = /^(?:egg )?omelet(?:te)?s?$/i.test(name) ? 'scrambled eggs' : name;
  const found = usdaTableItemFor(usdaName, usdaName, text) ?? usdaTableItemFor(`1 serving ${usdaName}`, `1 serving ${usdaName}`, text);
  const typical = found && usdaName !== name ? { ...found, food_name: titleCaseFoodLabel(name) } : found;
  if (typical) return assumed(scaleParsedFoodItem(typical, count));
  if (bag) return bag;
  const known = householdPortions(name) ?? detectKnownFoodEstimates(name);
  if (known.length === 1 && known[0]!.calories > 0 && usdaFoodWords(name).every(word => usdaFoodWords(known[0]!.food_name).includes(word))) return assumed(scaleParsedFoodItem(known[0]!, count));
  const fallback = buildReviewableFallbackEstimate(name, [{ name, brand: null, quantity: count, unit: 'serving', modifiers: [], action: 'add' }]);
  return fallback && fallback.calories > 0 && !isPlaceholder(fallback) ? assumed({ ...fallback, food_name: titleCaseFoodLabel(name) }) : null;
}

/**
 * "Just a normal size" or "idk" after a question about an amount. The person has answered, so use the usual
 * amount, keep every other food, and never ask the same thing again or send it out to be interpreted.
 */
async function usualAmountAnswer(
  input: MealAssistantRunInput,
  read: (next: MealAssistantRunInput) => Promise<MealAssistantResponse>,
): Promise<MealAssistantResponse | null> {
  const { state, message } = input;
  if (state.saved || state.editingMealId) return null;
  const size = saysSize(message);
  // "3" after "What kind of cookies?" is how many, even though it doesn't say which.
  const count = !state.currentMealItems.length && /s$/i.test(state.currentMealText ?? state.previousUserMessage ?? '') ? message.trim().match(/^(?:(?:like|about|maybe|had|ate)\s+)*(\d{1,2}|two|three|four|five|six|seven|eight|nine|ten)[.!]?$/i)?.[1] : null;
  const amount = saysUsualAmount(message) ? null : amountOnly(message) ?? count ?? null;
  if (!size && !amount && !saysUsualAmount(message)) return null;
  const context = input.context ?? emptyContext;
  const review = (items: ParsedFoodItem[]) => finalizeResponse(buildDirectFoodEstimateResponse({
    input, state: { ...state, currentMealItems: [] }, items, context, intent: 'clarification_answer',
  }), input, context);
  const question = state.pendingClarification ?? state.lastAssistantQuestion;

  if (state.currentMealItems.length) {
    // A new size or amount is a real change to read, and "regular" can name a product ("diet or regular?").
    if (size || amount || oneServing.test(message.trim())) return null;
    // "Was it Nacho Cheese or Cool Ranch?" isn't answered by a size, so it is asked again with the meal intact.
    const choosing = Boolean(pendingChoicePhrase(state));
    if (choosing ? /\bregular\b/i.test(message) : question ? !asksAmount(question) : state.lastAssistantReply?.includes('?')) return null;
    // The other foods stay as they are; only a food still waiting for numbers needs its usual amount.
    const items = state.currentMealItems.map(item => isMissedFoodRow(item)
      ? usualAmountOf(item.userTextSpan ?? item.food_name, null) ?? usualAmountOf(`${item.quantity} ${item.food_name}`, null) : item);
    return items.every((item): item is ParsedFoodItem => Boolean(item)) ? review(items) : null;
  }
  // "2 cups" after "What kind of pasta was it?" is the only detail they have, so read 2 cups of pasta.
  const asksKind = Boolean(question) && !asksAmount(question!);
  if (!question || (asksKind && !amount)) return null;
  const text = withoutUncertainty(state.currentMealText ?? (count ? state.previousUserMessage : null) ?? '');
  if (!text) return null;
  const parts = splitFoods(text, pairJoiner).map(part => part.trim()).filter(Boolean);
  if (!amount) {
    const whole = usualAmountOf(text, size);
    const items = whole && !pairJoiner.test(` ${whole.food_name} `) ? [whole] : parts.map(part => usualAmountOf(part, size));
    if (items.length && items.every((item): item is ParsedFoodItem => Boolean(item))) return review(items);
  } else if (parts.length > 1) return null;

  // Read the food again with the answer in it, never the answer alone ("large" is not an egg).
  const food = (text.match(questionedAmount)?.[3] ?? text).replace(/\s+(?:bag|box|pack|package)$/i, '');
  // Ten pieces of Warheads are 10 Warheads. A menu with no "regular" usually has a medium.
  const pieces = amount && /s$/i.test(food) ? amount.match(/^(.+?)\s*pieces?$/i)?.[1] : null;
  for (const reworded of amount ? [...(pieces ? [`${pieces} ${food}`] : []), `${amount} ${food}`] : [`a ${size ?? 'regular'} ${food}`, ...(size ? [] : [`a medium ${food}`])]) {
    const next = await read({ ...input, message: reworded, state: { ...state, pendingClarification: null, pendingClarificationDetails: null, lastAssistantQuestion: null } });
    if (next.next_state.currentMealItems.length) return next;
  }
  const counted = count ? usualAmountOf(`${count} ${food}`, null) : null;
  if (counted) return review([counted]);
  if (asksKind) return null;
  const reply = `No problem. I don't have a usual size for ${food}. A rough guess works, like how many pieces or cups, or tell me the calories if you know them.`;
  return finalizeResponse(buildDirectResponse({
    intent: 'clarification_answer', assistantReply: reply, message, activeQuestion: reply,
    nextState: { ...state, pendingClarification: reply, pendingClarificationDetails: null, lastAssistantQuestion: reply },
  }), input, context);
}

/** "16 oz each" about two bottles is 32 oz of it, not 16. */
function totalOfEach(message: string, state: MealAssistantState) {
  if (state.currentMealItems.length && oneServing.test(message.trim())) return '1 serving';
  const each = message.trim().match(/^(?:(?:they|it|those)\s+(?:were|was|are)\s+)?(\d+(?:\.\d+)?)\s*(oz|ounces?|g|grams?|ml)\s+each[.!]?$/i);
  const item = state.currentMealItems.length === 1 && !state.saved ? state.currentMealItems[0]! : null;
  if (!each || !item || !(item.quantity > 1) || MEASURE_UNIT.test(item.unit)) return message;
  return `${Math.round(Number(each[1]) * item.quantity * 100) / 100} ${each[2]}`;
}

/** "2 cups with whole milk" after "For the cereal, what kind was it?" is the cereal and its milk, two foods. */
function cerealWithMilk(input: MealAssistantRunInput): MealAssistantRunInput | null {
  const { state } = input;
  if (state.currentMealItems.length || !/^For the cereal, what kind was it/.test(state.pendingClarification ?? '')) return null;
  const answer = input.message.trim().replace(/^(?:(?:about|around|like|maybe|just|i had|it was)\s+)+/i, '').replace(/[.!]+$/, '');
  const milky = answer.match(/^(.*?),?\s*(?:\bwith|\bw\/|\band|\bin)\s+((?:an?|half(?: an?)?|one|two|\d+(?:[./]\d+)?)\s*(?:cups?|oz|ounces?|ml|tbsp)\s+(?:of\s+)?)?((?:[a-z0-9%]+\s+)?milk)$/i);
  if (!milky) return null;
  const cereal = milky[1]!.trim();
  const named = /\b(?!(?:about|cups?|bowls?|small|medium|large|half|some|one|two)\b)[a-z]{3,}/i.test(cereal);
  return { ...input, message: `${named ? (/^(?:\d|an?\b|one\b|two\b|half\b)/i.test(cereal) ? cereal : `1 cup ${cereal}`) : `${cereal || '1 bowl'} of cereal`} and ${milky[2] ?? '0.5 cup '}${milky[3]}`, typedMessage: undefined, state: { ...state, ...emptyCard, activeQuestion: null } };
}

/** "2 slices" after "How much bread did you have?" is 2 slices of bread, not a slice of whatever comes in slices. */
function answerWithItsFood(input: MealAssistantRunInput): MealAssistantRunInput {
  const { state, message } = input;
  const food = state.pendingClarification?.match(/^(?:How much (.+) did you have\?$|What kind of (.+) was it, and about how much did you have\?$|For the (cereal), what kind was it)/)?.slice(1).find(Boolean);
  if (!food || state.currentMealItems.length || /^(?:no|nah|never ?mind|forget|cancel|skip|actually|wait|idk|not sure|i (?:don'?t|do not) know)\b/i.test(message.trim()) || isQuestionLikeText(message)) return input;
  const answer = message.trim().replace(/^(?:(?:about|around|like|maybe|just|i had|it was)\s+)+/i, '').replace(/[.!]+$/, '').replace(/\s+(?:of (?:it|them|that)|please|pls|thanks)$/i, '');
  const said = usdaFoodWords(answer);
  const kind = /^(?:What kind|For the)/.test(state.pendingClarification!);
  const namesCereal = food === 'cereal' && /\b(?!(?:kind|type|one|plain|regular|normal|cup|cups|bowl|bowls|small|medium|large|half|some)\b)[a-z]{4,}/i.test(answer);
  const complete = namesCereal || usdaFoodWords(food).some(word => said.includes(word)) || detectBrands(answer).length > 0 || (!kind && usdaFoodWords(readAmount(answer).name).some(word => isCommonFoodWord(word) && !/^(?:slice|piece|bowl|cup|plate|loaf|glass|handful|serving)s?$/.test(word)));
  return { ...input, message: complete ? answer : `${answer} ${food}`, state: { ...state, pendingClarification: null, pendingClarificationDetails: null } };
}

type FoodPart = { food: string; calories?: number; factor?: number };
const onePerson = String.raw`(?:with|w\/?)\s*(?:my|a|one|the)\s+(?!(?:friends|family|fam|kids|boys|girls|roommates|coworkers|team|cousins|parents|buddies|homies)\b)[a-z]+`;
const splitBefore = new RegExp(String.raw`^(?:(?:i|we)\s+)?(?:split|shared)\s+(.+?)\s+${onePerson}[.!]*$`, 'i');
const splitAfter = new RegExp(String.raw`^(?:(?:i|we)\s+)?(?:(?:had|ate|got|drank)\s+)?(.+?),?\s+(?:i\s+|that\s+i\s+)?(?:split|shared)\s+(?:it\s+)?${onePerson}[.!]*$`, 'i');
const severalPeople = String.raw`(?:(?:with|w\/?)\s*(?:my\s+)?(\d|one|two|three|four|five|six)\s+(?:other\s+)?(?:people|persons?|friends|others|buddies|roommates|coworkers|kids|guys|girls)|(\d|two|three|four|five|six)[\s-]*ways?|(?:between|among)\s+(?:the\s+)?(\d|two|three|four|five|six)(?:\s+(?:of\s+us|people))?)`;
const severalBefore = new RegExp(String.raw`^(?:(?:i|we)\s+)?(?:split|shared)\s+(.+?)\s+${severalPeople}[.!]*$`, 'i');
const severalAfter = new RegExp(String.raw`^(?:(?:i|we)\s+)?(?:(?:had|ate|got|drank)\s+)?(.+?),?\s+(?:(?:that\s+)?(?:i|we)\s+)?(?:split|shared)\s+(?:it\s+)?${severalPeople}[.!]*$`, 'i');
const caloriesOf = /^(?:(?:i\s+)?(?:had|ate|got)\s+)?(?:(?:about|around|like|roughly)\s+)*(\d{2,4})\s*(?:k?cals?|calories)\s+(?:worth\s+)?of\s+(.+?)[.!]*$/i;

const fractions: Record<string, number> = { third: 1 / 3, quarter: 0.25, fourth: 0.25, '1/3': 1 / 3, '1/4': 0.25, 'two thirds': 2 / 3, '2/3': 2 / 3, 'three quarters': 0.75, '3/4': 0.75 };
const fractionOf = /^(?:(?:i\s+)?(?:only\s+|just\s+)?(?:had|ate|drank)\s+)?(?:(?:about|like|maybe)\s+)?((?:an?\s+)?(?:third|quarter|fourth)|two thirds|three quarters|1\/3|1\/4|2\/3|3\/4)\s+of\s+((?:an?|my|the)\s+(?!(?:cup|pound|lb|tbsp|tablespoon|teaspoon|tsp|gallon|ounce|oz|pizza|(?:[a-z0-9-]+\s+){1,4}pizza|slice|bag|box|it|rest)\b)[a-z][a-z' ]*?)[.!]*$/i;
const eatenWhole = /\b(?:burrito|sandwich|sub|hoagie|burger|cheeseburger|wrap|gyro|quesadilla|taco|bagel|muffin|croissant|cookie|brownie|donut|doughnut|bar|avocado|apple|banana|pita|naan|pie|cake|cheesecake)$/i;
/** "A pizza" and "a cheesecake" on their own are read as one slice. Shared or cut up, they are the whole thing. */
const wholeOf = (food: string) => food.replace(/^(?:an?|one|the|my|a whole|the whole)\s+((?:(?!large|medium|small|personal|slice)[a-z]+\s+){0,2}?)(pizza|(?:[a-z]+\s+)?pie|cheesecake|cake)$/i, (all, kind: string, what: string) => (/\b(?:pot|shepherd'?s?|cottage|hand|whoopie|moon|crab|fish|rice|funnel|lava|cup|mug|pan|hot|johnny)\b/i.test(all) ? all : `8 slices of ${kind}${what}`));

/** "500 calories of pizza" and "a large fry split with my girlfriend" say how much of the food was theirs. */
function partOfTheFood(message: string): FoodPart | null {
  const text = message.trim();
  const calories = text.match(caloriesOf);
  if (calories && splitFoods(calories[2]!, pairJoiner).length === 1) return { food: calories[2]!, calories: Number(calories[1]) };
  const several = text.match(severalBefore) ?? text.match(severalAfter);
  // "With 3 people" is four eating. "3 ways" is three.
  const numbers: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };
  const numberOf = (word: string) => numbers[word.toLowerCase()] ?? Number(word);
  const eaters = several ? (several[2] ? numberOf(several[2]) + 1 : numberOf((several[3] ?? several[4])!)) : 2;
  const food = (several ?? text.match(splitBefore) ?? text.match(splitAfter))?.[1]?.trim();
  const fraction = !several && !food ? text.match(fractionOf) : null;
  // A quarter of a rotisserie chicken or a watermelon is not a quarter of one serving, and the AI reads those right.
  if (fraction && eatenWhole.test(fraction[2]!)) return { food: wholeOf(fraction[2]!), factor: fractions[fraction[1]!.toLowerCase().replace(/^an?\s+/, '')]! };
  // "Split pea soup with a roll" and "I had half" already mean something else.
  if (!food || /^(?:pea|peas|it|that|this|them)\b|\b(?:half|quarter|third)\b|\d\s*\/\s*\d/i.test(food)) return null;
  return eaters >= 2 ? { food: wholeOf(food), factor: 1 / eaters } : null;
}

function takePart(input: MealAssistantRunInput, whole: MealAssistantResponse, part: FoodPart): MealAssistantResponse | null {
  const found = whole.next_state.currentMealItems;
  const total = sumTotals(found).calories;
  if (!(total > 0) || whole.should_ask_clarification || whole.should_save_meal || (part.calories && found.length !== 1)) return null;
  const factor = part.factor ?? part.calories! / total;
  const why = part.factor === 0.5 ? 'Counted half, since you split it with one other person.' : part.factor ? (1 / part.factor) % 1 < 0.01 ? `Counted one of ${Math.round(1 / part.factor)} equal shares.` : `Counted ${Math.round(part.factor * 100)}% of it.` : `Set to the ${part.calories} calories you gave.`;
  const items = found.map((item) => ({
    ...scaleParsedFoodItem(item, factor),
    quantity: Math.round(item.quantity * factor * 100) / 100,
    ...(part.calories ? { calories: part.calories, is_trusted: false, confidence_label: 'Estimated' as const } : {}),
    notes: [item.notes, why].filter(Boolean).join(' '),
  }));
  const context = input.context ?? emptyContext;
  return finalizeResponse(buildDirectFoodEstimateResponse({ input, state: input.state, items, context, intent: 'new_food_item' }), input, context);
}

/** "Turkey/cheese sandwich" is one sandwich with both in it. */
const slashedSandwich = (message: string) => message.replace(/\b([a-z]{3,})\/([a-z]{3,})(?=\s+(?:sandwich|sub|wrap|panini|melt|burger|quesadilla|omelet(?:te)?|bagel)\b)/gi, '$1 and $2');

const emptyCard = { currentMealItems: [], currentMealText: null, pendingMeal: null, pendingClarification: null, pendingClarificationDetails: null, lastAssistantQuestion: null };

/** "Start over, i had oatmeal" clears the card and logs the oatmeal, all in one message. */
function startedOver(input: MealAssistantRunInput): MealAssistantRunInput | null {
  const { state } = input;
  if (state.editingMealId) return null;
  const rest = input.message.trim().match(/^(?:start(?:ing)? over|reset|clear (?:this|it|that)|new meal|scratch (?:that|all that|everything))\s*(?:[,.:;!-]+\s*|\s+)(?:(?:and|so|actually)\s+)*(?:i\s+(?:just\s+|only\s+)?(?:had|ate|got)\s+)?(.+)$/i)?.[1];
  if (!rest || !usdaFoodWords(rest).some(isCommonFoodWord)) return null;
  return { ...input, message: rest, state: { ...state, ...emptyCard, userCorrections: [], saved: false, sourceReusableMealId: null } };
}

/** The AI can name plain "ground turkey" after USDA's raw row. Raw meat only counts as raw when the person said so. */
function withoutRawNobodySaid(decision: MealAssistantModelOutput, { message, state }: MealAssistantRunInput): MealAssistantModelOutput {
  const said = [message, state.pendingClarification ? state.previousUserMessage : null].join(' ');
  if (/\b(?:raw|uncooked|dry|before cooking|unprepared)\b/i.test(said)) return decision;
  const plain = (item: MealAssistantItem) => {
    if (!/\b(?:beef|turkey|chicken|pork|steak|lamb|veal|bison|salmon|tilapia|cod|tuna|shrimp|fish)\b/i.test(item.name)) return item;
    // The AI's own notes repeat its name for the food ("expected item: ground turkey, raw").
    const modifiers = item.modifiers.map((note) => note.replace(/,?\s*\b(?:raw|uncooked)\b/gi, '').trim()).filter(Boolean);
    const name = withoutUnsaidRaw(item.name, modifiers);
    if (name === item.name) return item;
    return { ...item, name, modifiers, ...(item.databaseName ? { databaseName: withoutUnsaidRaw(item.databaseName, modifiers) } : {}) };
  };
  return { ...decision, items: decision.items.map(plain), operations: decision.operations?.map((operation) => ({ ...operation, items: operation.items.map(plain) })) };
}

/** "Costco muffin 690": the AI read the number as the calories, so a package of another size can't replace it. */
function readTrailingCalories(message: string, decision: MealAssistantModelOutput): ParsedFoodItem | null {
  const calories = Number(message.trim().match(/^[a-z][a-z' -]*[a-z]\s+(\d{3,4})[.!]*$/i)?.[1]);
  const [item] = decision.items;
  const estimate = item?.estimate;
  if (!calories || decision.items.length !== 1 || decision.should_ask_clarification || !estimate || Math.round(estimate.calories) !== calories) return null;
  const row = calorieOnlyItem([item.brand && !item.name.toLowerCase().includes(item.brand.toLowerCase()) ? item.brand : '', item.name].filter(Boolean).join(' '), calories);
  return row && {
    ...row, protein: estimate.protein, carbs: estimate.carbs, fat: estimate.fat, original_user_text: message,
    notes: `Set to the ${calories} calories you gave. Protein, carbs and fat are estimates.`,
  };
}

const milkWords = /^(?:(?:it was|it had|with|w\/)\s+)?((?:oat|almond|soy|coconut|whole|skim|nonfat|fat[- ]free|1%|2%|lactose[- ]free)(?:\s+milk)?)(?:\s+instead)?[.!]*$/i;
const milkDrink = /\b(?:latte|cappuccino|mocha|macchiato|coffee|cold brew|flat white|cortado|chai|matcha|hot chocolate|frappuccino)\b/i;

/** "Oat milk" after "latte" is the milk in the latte, not a cup of oat milk beside it. The drink is read again with it. */
function withItsMilk(input: MealAssistantRunInput): MealAssistantRunInput | null {
  const { state } = input;
  const milk = input.message.trim().match(milkWords)?.[1]?.toLowerCase();
  const drink = state.currentMealItems[0];
  // "With almond milk instead" after an oat milk latte takes the oat milk's place.
  const typed = drink?.userTextSpan ?? state.previousUserMessage ?? '';
  const said = typed.replace(/\s+with\s+[a-z0-9%-]+\s+milk\b|\b(?:oat|almond|soy|coconut|whole|skim|nonfat|[12]%)\s+milk\s+/i, '');
  if (!milk || !drink || state.currentMealItems.length > 1 || state.saved || state.editingMealId || !milkDrink.test(said) || /\bmilk\b/i.test(said) || splitFoods(said, pairJoiner).length > 1) return null;
  return { ...input, message: milkInItsDrink(`${said.trim()} with ${/milk$/.test(milk) ? milk : `${milk} milk`}`), state: { ...state, ...emptyCard } };
}

async function runMealClauses(rawInput: MealAssistantRunInput, dependencies: MealAssistantDependencies): Promise<MealAssistantResponse> {
  return await runPackagesApart(rawInput, dependencies) ?? runWholeMeal(rawInput, dependencies);
}

/**
 * "A bag of popcorn and a burger": the bag has a usual size on file, so only the burger needs reading.
 * When the rest turns into a question, the whole message takes the normal path instead.
 */
async function runPackagesApart(input: MealAssistantRunInput, dependencies: MealAssistantDependencies) {
  const { state } = input;
  if (state.pendingClarification || state.pendingMeal && !state.saved || state.editingMealId || (state.currentMealItems.length && !state.saved)
    || dependencies.classify || isQuestionLikeText(input.message)) return null;
  const meal = packagesInMeal(input.message);
  if (!meal) return null;
  const rest = await runWholeMeal({ ...input, message: meal.rest }, dependencies);
  if (rest.should_save_meal) return null;
  let items = rest.next_state.currentMealItems;
  if (!items.length || rest.should_ask_clarification || rest.next_state.pendingClarification) {
    // "A sandwich" alone gets a question. Beside a food that is ready, it gets its usual amount to correct.
    const usual = splitFoods(meal.rest, pairJoiner).map(part => usualAmountOf(part, null));
    if (!usual.every((item): item is ParsedFoodItem => Boolean(item))) return null;
    items = usual;
  }
  const path = dependencies.trace?.decisionPath;
  const response = finalizeResponse(buildDirectFoodEstimateResponse({
    input, state, items: meal.first ? [...meal.items, ...items] : [...items, ...meal.items],
    context: input.context ?? emptyContext, intent: 'new_food_item',
  }), input, input.context ?? emptyContext);
  if (dependencies.trace) dependencies.trace.decisionPath = path;
  return response;
}

async function runWholeMeal(rawInput: MealAssistantRunInput, dependencies: MealAssistantDependencies): Promise<MealAssistantResponse> {
  const response = await runMealAssistantTurn(rawInput, dependencies);
  const originalPath = dependencies.trace?.decisionPath ?? `shortcut:${response.intent}` as const;
  if (dependencies.trace) dependencies.trace.decisionPath = originalPath;
  const unresolved = unresolvedFoodParts(rawInput, response, originalPath === 'model');
  if (!unresolved) return response;
  const { parts, dropped } = unresolved;
  const before = rawInput.state.saved ? 0 : rawInput.state.currentMealItems.length;
  let split: MealAssistantResponse | null = null;
  const original = () => {
    if (dependencies.trace) dependencies.trace.decisionPath = originalPath;
    return response;
  };
  let splitPath: FoodPipelineTrace['decisionPath'] = 'shortcut:resolved_clauses';
  let skipped = 0;
  for (const part of parts) {
    const next = await runMealAssistantTurn(split ? { ...rawInput, message: `add ${part}`, state: split.next_state } : { ...rawInput, message: part }, dependencies);
    const grew = next.next_state.currentMealItems.length > (split ? split.next_state.currentMealItems.length : before);
    if (grew) {
      split = next;
      const path = dependencies.trace?.decisionPath;
      if (path === 'model' || (path === 'fallback' && splitPath !== 'model')) splitPath = path;
    }
    else if (part.split(' ').every(word => isCommonFoodWord(word))) skipped += 1;
    else return original();
  }
  if (!split) return original();
  const added = split.next_state.currentMealItems.slice(before);
  // A placeholder row for a named food beats a food that silently went missing or shared one made-up row.
  if (added.length < parts.length - skipped || added.some(item => joinedName(item) || (!dropped && placeholderNamed(item)))) return original();
  if (dependencies.trace) dependencies.trace.decisionPath = splitPath;
  // The person sent one message, so the reply reads as one: "Reviewing A and B", not "Added B".
  const reply = split.assistant_reply.replace(/^Added [^.]*\.\s+(?=(?:Reviewing|Ready to review)\b)/, '');
  return reply === split.assistant_reply ? split : { ...split, assistant_reply: reply };
}

/**
 * Without a model, a food the known-food lists miss was given a flat category guess, folded into
 * another food's name or dropped. When USDA's own table reads every part of the message, its records
 * replace those guesses. A row the first answer already found for the same food and amount stays,
 * a menu order is left alone, and so is everything a model named.
 */
function preferUsdaOverGuess(input: MealAssistantRunInput, response: MealAssistantResponse, isGuess = isFlatGuess) {
  const { state } = input;
  const found = response.meal.items;
  if (state.currentMealItems.length && !state.saved) return addUsdaOverGuess(input, response);
  if (state.pendingClarification || state.editingMealId || (state.currentMealItems.length && !state.saved)) return response;
  // Asking what a food is most like helps only when USDA doesn't have it either.
  const asksWhatItIs = response.should_ask_clarification && !/^I don't have nutrition for /.test(response.assistant_reply);
  if (response.should_save_meal || asksWhatItIs || isQuestionLikeText(input.message) || messageHasRestaurantCue(normalizeFoodText(input.message)) || detectBrands(input.message).length) return response;
  if (found.some(item => isLearnedFoodItem(item) || ((item.source_type === 'OFFICIAL_RESTAURANT' || item.brand) && !brandNotSaid(item.catalog_food_id, input.message)))) return response;
  const foods = readSpokenMeal(input.message);
  if (!foods) return response;
  // Each row answers one food, the one it shares the most words with: white rice never stands in for the brown rice beside it.
  const left = found.filter(item => !isGuess(item) && !brandNotSaid(item.catalog_food_id, input.message));
  const shared = (item: ParsedFoodItem, food: ParsedFoodItem) => usdaFoodWords(food.food_name).filter(word => usdaFoodWords(item.food_name).includes(word)).length;
  const kept = foods.map(food => {
    const best = left.filter(item => answersSpokenFood(item, food)).sort((a, b) => shared(b, food) - shared(a, food))[0];
    if (best) left.splice(left.indexOf(best), 1);
    return best;
  });
  if (found.length === foods.length && kept.every(Boolean)) return response;
  const items = foods.map((food, index) => kept[index] ?? food);
  return buildDirectFoodEstimateResponse({ input, state, items, context: input.context ?? emptyContext, intent: 'new_food_item' });
}

/**
 * The model reads the meal, and its calories are the last resort. When USDA's table or the chain's own
 * menu reads every food in the message, those records replace the model's guesses. The model still
 * decides how many foods there are, and a reading far from its estimate ("cooked buckwheat" read as dry)
 * is treated as the wrong record.
 */
function preferRecordsOverModelGuess(input: MealAssistantRunInput, response: MealAssistantResponse) {
  const found = response.meal.items;
  if (response.intent !== 'new_food_item' || response.should_ask_clarification) return response;
  const preferred = preferMenuOverGuess(input, preferUsdaOverGuess(input, response, item => item.source_type === 'AI_ESTIMATE'));
  const rows = preferred.meal.items;
  if (preferred === response || rows.length !== found.length) return response;
  // "Crab rangoon" and "philly cheesesteak" name no chain, so one chain's row can't replace the food already found.
  if (rows.some(row => brandNotSaid(row.catalog_food_id, input.message))) return response;
  const agrees = rows.every((row, index) => {
    const guess = found[index]!;
    // "Steak and eggs" is not one egg, and "sausage links" is not one link. The AI's count stays.
    const several = row.quantity === 1 && guess.quantity > 1 && guess.quantity <= 12 && /s$/i.test(row.food_name) && !/^(?:g|grams?|oz|ounces?|ml|cups?|tbsp|tsp|servings?)$/i.test(guess.unit);
    return !several && sharesItemName(guess.food_name, row.food_name)
      && (guess.calories <= 0 || Math.max(row.calories, guess.calories) <= 3 * Math.min(row.calories, guess.calories));
  });
  return agrees ? preferred : response;
}

/** "Add cheese and crackers" to a meal under review: USDA's rows, when the first answer added nothing it could count. */
function addUsdaOverGuess(input: MealAssistantRunInput, response: MealAssistantResponse) {
  const { state } = input;
  const said = input.message.trim().match(/^(?:please )?(?:add|and|plus|also(?: (?:had|ate|add))?|i also (?:had|ate))\s+(.+)$/i)?.[1];
  if (!said || state.pendingClarification || state.editingMealId || response.should_save_meal || isQuestionLikeText(input.message)
      || messageHasRestaurantCue(normalizeFoodText(said)) || detectBrands(said).length) return response;
  const before = state.currentMealItems;
  const after = response.meal.items;
  if (after.length < before.length || before.some((item, index) => item.food_name !== after[index]!.food_name || item.calories !== after[index]!.calories)) return response;
  if (!after.slice(before.length).every(isFlatGuess)) return response;
  const items = readSpokenMeal(said);
  return items ? buildDirectFoodEstimateResponse({ input, state, items, context: input.context ?? emptyContext, intent: 'add_to_current_meal' }) : response;
}

/** A chain order whose every item is on that chain's menu uses the menu, not a burger's average for "burger king fries". */
function preferMenuOverGuess(input: MealAssistantRunInput, response: MealAssistantResponse) {
  const { state } = input;
  if (state.pendingClarification || state.editingMealId || (state.currentMealItems.length && !state.saved)) return response;
  if (response.should_save_meal || isQuestionLikeText(input.message) || response.meal.items.some(isLearnedFoodItem)) return response;
  const items = readSpokenOrder(input.message);
  if (!items) return response;
  return menuBeats(items, response.meal.items) ? buildDirectFoodEstimateResponse({ input, state, items, context: input.context ?? emptyContext, intent: 'new_food_item' }) : response;
}

/** True when the first answer guessed a menu item, lost or repeated one, or has another size of it. */
export function menuBeats(menu: ParsedFoodItem[], found: ParsedFoodItem[]) {
  if (found.length !== menu.length || found.some(isFlatGuess)) return true;
  return menu.some((item, index) => {
    const had = found[index]!;
    // "Burger" for "burger king onion rings" came from the chain's name.
    if (!sharesItemName(had.food_name, item.food_name)) return true;
    if (item.confidence_label !== 'Verified') return false;
    // The published number for exactly what was said beats any guess, however close, and another size of it.
    return had.source_type === 'AI_ESTIMATE' || had.confidence_label === 'Needs Review'
      || (had.food_name !== item.food_name && Math.abs(had.calories - item.calories) > 0.1 * item.calories);
  });
}

/**
 * Without a model, an average wrap answered for "flombo wraps" and a flat 300 kcal for "soup". Neither is
 * the food the person had, so ask about it. In a longer meal the other foods stay and it goes uncounted.
 */
function askInsteadOfGuessing(input: MealAssistantRunInput, response: MealAssistantResponse) {
  const { state } = input;
  const items = withoutRepeatedSizes(response.meal.items, input.message);
  if (state.pendingClarification || state.editingMealId || (state.currentMealItems.length && !state.saved)) return response;
  // "Bread" is a food. What's missing is how much.
  const { name: only, amount } = readAmount(input.message.toLowerCase());
  if (!items.length && /^(?:drinks?|food|snacks?|meals?|breakfast|lunch|dinner|dessert)$/.test(only)) return response;
  if (!items.length && response.assistant_reply.startsWith('I need a recognizable food') && only.split(' ').length <= 3 && namesAFood(only) && only.split(' ').every(word => everydayFoodWords().has(singularFood(word)))) {
    return buildInitialClarificationResponse(input, amount.stated ? unknownFoodQuestion(only) : `How much ${only} did you have?`);
  }
  // "Pork schnitzel": a food word beside one we don't know is still a food to ask about.
  if (!items.length && response.assistant_reply.startsWith('I need a recognizable food') && !isQuestionLikeText(input.message) && only.split(' ').length <= 5 && usdaFoodWords(only).some(isFoodWord)) {
    return buildInitialClarificationResponse(input, unknownFoodQuestion(nameSaid(input.message)));
  }
  // "I can log lemon tart, but I need more detail" gave no way to answer.
  if (!items.length && response.assistant_reply.startsWith('I can log ') && usdaFoodWords(only).some(word => everydayFoodWords().has(word))) return buildInitialClarificationResponse(input, unknownFoodQuestion(nameSaid(input.message)));
  if (!items.length) return response;
  // "Yes" after a save and "same shake" talk about a meal already on the card.
  if ((response.intent !== 'new_food_item' && state.currentMealItems.length) || items.every(item => state.currentMealItems.some(had => had.food_name === item.food_name))) return response;
  if (response.should_save_meal || response.should_ask_clarification) return response;
  const otherSize = sizeNotOnFile(input.message);
  if (otherSize && items.every(item => item.catalog_food_id === otherSize.food.id || isFlatGuess(item))) {
    const { food, size } = otherSize;
    return buildInitialClarificationResponse(input, unknownFoodQuestion(`${food.canonicalName} (${size})`).replace(' yet.', `, only the ${food.servingUnit} at ${food.calories} calories.`));
  }
  const parts = splitFoods(input.message, pairJoiner);
  let changed = items.length < response.meal.items.length;
  const checked = items.map(item => {
    const otherBrand = !isLearnedFoodItem(item) && brandNotSaid(item.catalog_food_id, input.message);
    if (!otherBrand && (item.source_type !== 'AI_ESTIMATE' || item.brand || item.provider_used === 'user_correction')) return item;
    const words = usdaFoodWords(item.food_name);
    const about = (row: ParsedFoodItem, part: string) => usdaFoodWords(part).some(word => usdaFoodWords(row.food_name).includes(word));
    const part = parts.find(part => usdaFoodWords(part).some(word => words.includes(word)))
      ?? parts.find(part => !items.some(row => about(row, part))) ?? input.message;
    // In "eggs bacon toast coffee" the other three words are the other three rows, not a longer name for the eggs.
    const elsewhere = /\bbutter\s+(?!and\b|on\b)[a-z]/i.test(part) ? [] : items.filter(row => row !== item && !words.some(word => usdaFoodWords(row.food_name).includes(word)) && about(row, part)).flatMap(row => usdaFoodWords(row.food_name));
    const said = elsewhere.length ? part.split(/\s+/).filter(word => !usdaFoodWords(word).some(each => elsewhere.includes(each))).join(' ') || part : part;
    const name = unknownNameIn(said);
    // A list of named foods that answers for "Daisy cottage cheese" knows that name. A category average doesn't.
    const unheardOf = name && (isFlatGuess(item) || !answersToName(item.food_name, name));
    // "Soup" at 300 kcal is a number for nothing in particular. "Kimchi fried rice" at least names one dish.
    const onlyKind = isPlaceholder(item) && !item.food_name.trim().includes(' ');
    const lostWord = !otherBrand && !/[?\n]/.test(input.message) && saysAnotherDish(item, said);
    if (!otherBrand && !unheardOf && !lostWord && !guessedFromChainName(item, items.length === 1 ? input.message : said) && !onlyKind) return item;
    changed = true;
    // "A coke" is a can of cola in the everyday list, not one chain's fountain drink.
    const known = otherBrand ? detectKnownFoodEstimates(said) : [];
    if (known.length === 1 && about(known[0]!, said) && !brandNotSaid(known[0]!.catalog_food_id, said)) return known[0]!;
    const labeled = namedLabelRow(said);
    if (labeled) return labeled;
    return notCountedRow(nameSaid(part) || item.food_name, part, input.message, otherBrand ? undefined : { quantity: item.quantity, unit: item.unit });
  });
  // "Beef bulgogi with rice" logged only the rice, and the bread beside a soup had been read as a bread bowl.
  const about = (row: ParsedFoodItem, part: string) => usdaFoodWords(part).some(word => usdaFoodWords(`${row.food_name} ${row.userTextSpan ?? ''}`).includes(word));
  for (const part of parts) {
    const lost = items.length < response.meal.items.length ? usdaFoodWords(part).some(word => everydayFoodWords().has(word)) : !/[?\n]/.test(input.message) && unheardOfDish(part);
    if (!lost || saysNothingEaten(part) || checked.some(row => about(row, part))) continue;
    checked.push(namedLabelRow(part) ?? notCountedRow(nameSaid(part), part, input.message));
    changed = true;
  }
  // "A Whopper with a Coke": the drink after "with" is its own food, not a topping, and neither one hides the other.
  const [, dish, drink] = input.message.toLowerCase().match(/^(.+?) with ((?:an?|\d+|two|three) [a-z .']+?)[.!]?$/) ?? [];
  if (dish && drink && drinkLabel(readAmount(drink).name)) {
    const label = drinkLabel(readAmount(drink).name)!;
    const isDrink = (row: ParsedFoodItem) => row.catalog_food_id === label.id || row.food_name === label.canonicalName || about(row, drink);
    // "Chicken wrap with a large Dr Pepper" as one row is the wrap's estimate under both names.
    const merged = checked.findIndex(row => row.source_type === 'AI_ESTIMATE' && row.food_name.toLowerCase().endsWith(` with ${drink}`));
    if (merged >= 0) checked[merged] = { ...checked[merged]!, food_name: titleCaseFoodLabel(nameSaid(dish)) };
    if (!checked.some(isDrink)) { checked.push(namedLabelRow(drink) ?? notCountedRow(nameSaid(drink), drink, input.message)); changed = true; }
    if (checked.every(isDrink) && !about(checked[0]!, dish)) { checked.unshift(notCountedRow(nameSaid(dish), dish, input.message)); changed = true; }
  }
  if (!changed) return response;
  if (items.length === 1 && checked.length === 1 && isMissedFoodRow(checked[0]!)) return buildInitialClarificationResponse(input, unknownFoodQuestion(checked[0]!.food_name));
  return buildDirectFoodEstimateResponse({ input, state, items: checked, context: input.context ?? emptyContext, intent: 'new_food_item' });
}

/** The food without its amount. "Taco" in "Taco Bell tacos" is the chain, not a unit. */
function nameSaid(text: string) {
  const { name } = readAmount(text.toLowerCase());
  return withoutPackage(detectBrands(name).length === detectBrands(text).length ? name : text);
}

/** "Broccoli cheddar soup and bread" came back as the soup in a bowl and again in a bread bowl. One soup was named. */
function withoutRepeatedSizes(items: ParsedFoodItem[], message: string) {
  const base = (item: ParsedFoodItem) => (item.source_type === 'OFFICIAL_RESTAURANT' && item.food_name.includes(', ') ? item.food_name.split(', ')[0]!.toLowerCase() : null);
  const said = message.toLowerCase();
  return items.filter((item, index) => {
    const name = base(item);
    const first = items.findIndex(other => base(other) === name);
    return !name || first === index || said.includes(item.food_name.split(', ')[1]!.toLowerCase());
  });
}

/** "Burger King fries" got a burger's calories because the chain's own name says burger. */
function guessedFromChainName(item: ParsedFoodItem, said: string) {
  const chains = detectBrands(said).filter(brand => brand.kind === 'restaurant');
  if (!chains.length) return false;
  const names = chains.flatMap(chain => [chain.canonical, ...chain.aliases]).map(name => normalizeBrandText(name)).sort((a, b) => b.length - a.length);
  const food = names.reduce((text, name) => text.replaceAll(name, ' '), normalizeBrandText(said)).trim();
  // "Taco Bell burrito" is not a taco.
  const own = usdaFoodWords(item.food_name);
  const left = usdaFoodWords(food);
  if (own.length && left.length && !item.catalog_food_id && own.every(word => !left.includes(word) && names.some(name => usdaFoodWords(name).includes(word)))) return true;
  if (!isFlatGuess(item)) return false;
  const guess = inferFallbackNutrition(food);
  return 'unmatched' in guess || guess.calories !== inferFallbackNutrition(normalizeBrandText(said).trim()).calories;
}

/** The flat dish-sized numbers a fallback row carries when no kind of food matched its name. */
function isPlaceholder(item: ParsedFoodItem) {
  const { calories, protein, carbs, fat } = unmatchedFallbackNutrition;
  return isFlatGuess(item) && item.calories === calories && item.protein === protein && item.carbs === carbs && item.fat === fat;
}

/** Rows with no food behind the number: a category's calories, a dish-sized placeholder or an uncounted food. */
function isFlatGuess(item: ParsedFoodItem) {
  // "1 egg" of fried egg is priced per egg, not per dish.
  const pricedEach = !/^(?:small|medium|large|regular|serving)$/.test(item.unit) && normalizeText(item.food_name).split(' ').at(-1) === normalizeText(item.unit);
  return !pricedEach && /\b(?:Reviewable fallback estimate|placeholder|Not counted)\b/i.test(item.notes ?? '');
}

const pairJoiner = /\s*(?:,|\s(?:and|&|\+|w\/|with|plus|then)\s)\s*/i;

function joinedName(item: ParsedFoodItem) {
  return pairJoiner.test(` ${item.food_name.toLowerCase()} `.replace(/\s+/g, ' ')) && item.source_type === 'AI_ESTIMATE';
}

function placeholderNamed(item: ParsedFoodItem) {
  return /\bplaceholder\b/i.test(item.notes ?? '') || isMissedFoodRow(item);
}

/** The model read "spaghetti and meat sauce" or "scone, blueberry" as one food, and its row names every part. */
function oneRowNamesAll(items: ParsedFoodItem[], said: string[]) {
  // The roll in "bacon egg and cheese on a roll" is already in the sandwich.
  const parts = /\b(?:sandwich|burger|hoagie|sub|wrap|blt)\b/i.test(items[0]?.food_name ?? '')
    ? said.map(part => part.replace(/\s+(?:on|in) (?:an? |the )?(?:[a-z]+ ){0,2}(?:roll|bun|bagel|bread|toast|biscuit|croissant|muffin|wrap|rye|sourdough|pita)$/, '')) : said;
  const name = normalizeText(items[0]?.food_name ?? '');
  // One dish that lists what's in it. "Fried rice and egg rolls" is still two foods.
  const dish = /\b(?:sandwich|hoagie|sub|wrap|toast|omelett?e?|smoothie|scramble|quesadilla|parfait|biscuits and gravy|chicken and waffles)$/i.test(items[0]?.food_name ?? '')
    || /^(?:[a-z]+ ){0,2}(?:sandwich|hoagie|sub|wrap|toast|omelett?e?|smoothie|scramble|quesadilla|parfait|salad|bowl|pizza|bagel) with /i.test(items[0]?.food_name ?? '');
  return items.length === 1 && items[0]!.calories > 0 && !placeholderNamed(items[0]!) && (dish || !/\s(?:and|&|\+|plus)\s/i.test(items[0]!.food_name.replace(/\b(?:mac|cheese|steak|sauce)\b.*$/i, '')))
    && parts.every(part => normalizeText(part).split(' ').filter(word => word.length >= 3 && isCommonFoodWord(word))
      .every(word => name.includes(word.replace(/(?:ies|es|y|s)$/, ''))));
}

function unresolvedFoodParts(input: MealAssistantRunInput, response: MealAssistantResponse, byModel: boolean) {
  const state = input.state;
  if (state.pendingClarification || (state.currentMealItems.length && !state.saved)) return null;
  if (response.should_ask_clarification || response.should_save_meal) return null;
  const text = stripEmotionalPreface(input.message).toLowerCase().replace(/\s+/g, ' ').trim();
  // A restaurant build ("chipotle bowl, chicken, rice and guac") is one order with its own builder.
  if (messageHasRestaurantCue(text)) return null;
  // "peanut butter and jelly sandwich" or "mac and cheese" is one food: don't split inside it.
  // "Didn't eat the fries, just the burger" is one food. Split again, the fries came back at 320 calories.
  const parts = splitFoods(text, pairJoiner).map(part => part.trim()).filter(part => part && !foodLeftOut(part));
  if (parts.length < 2 || parts.length > 4 || parts.some(part => part.length < 3 || !(hasReviewableFoodSignal(part) || part.split(' ').some(word => word.length >= 3 && isCommonFoodWord(word))))) return null;
  const items = response.next_state.currentMealItems;
  if (!items.length || (byModel && oneRowNamesAll(items, parts))) return null;
  // A dish that swallowed its fillings names them in its note.
  const names = items.map(item => normalizeText(`${item.food_name} ${item.notes?.match(/Includes the [^.]+\./)?.[0] ?? ''}`)).join(' ');
  const partMissing = parts.some(part => !normalizeText(part).split(' ')
    .filter(word => word.length >= 3 && isCommonFoodWord(word)).some(word => names.includes(word.replace(/(?:es|s)$/, ''))));
  // A fallback row named after the whole sentence ("Fried Rice And Egg Rolls") is two foods under one estimate.
  // "and", "&", "+" or a comma inside one estimated row's name always joins two foods; "with" only does on a fallback estimate.
  const blob = items.length === 1 && joinedName(items[0]!) && (
    /\s(?:and|&|\+|plus)\s|,/i.test(items[0]!.food_name) || (/\b(?:placeholder|Reviewable fallback estimate)\b/i.test(items[0]!.notes ?? '') || isMissedFoodRow(items[0]!)));
  const dropped = blob || (items.length < parts.length && partMissing);
  // A food waiting on one detail was already looked up. Reading it again would only repeat the question.
  return dropped || items.some(item => placeholderNamed(item) && !/\bDetail needed:/.test(item.notes ?? '')) ? { parts, dropped } : null;
}

async function runMealAssistantTurn(
  rawInput: MealAssistantRunInput,
  dependencies: MealAssistantDependencies = {},
): Promise<MealAssistantResponse> {
  const expandedEmoji = expandFoodEmoji(rawInput.message);
  const input: MealAssistantRunInput = { ...rawInput, message: asAdditionToLiveMeal(canonicalFollowUp(expandFoodShorthand(expandedEmoji), rawInput.state), rawInput.state) };
  const modelDown = Boolean(dependencies.model?.down);
  const classify = dependencies.classify ?? (modelDown ? classifyWithoutModel : classifyWithModel);
  const trace = dependencies.trace ?? createFoodPipelineTrace();
  trace.decisionPath = undefined;
  const context = input.context ?? emptyContext;
  const memoryMealToSearchMeal = (meal: MealAssistantMemoryMeal) => ({
    id: meal.id,
    title: meal.title,
    rawText: meal.rawText,
    mealType: meal.mealType,
    lastUsedAt: meal.lastUsedAt ?? meal.createdAt ?? meal.date ?? null,
    totalCalories: meal.totalCalories,
    totalProtein: meal.items.reduce((sum, item) => sum + item.protein, 0),
    itemCount: meal.items.length,
    trustedCount: meal.items.filter((item) => item.is_trusted !== false && item.source_type !== 'AI_ESTIMATE').length,
    confidenceScore: meal.confidenceScore,
    items: meal.items,
  });
  const baseResolveItemNutrition = dependencies.resolveItemNutrition ?? ((args: Parameters<typeof defaultResolveItemNutrition>[0]) => defaultResolveItemNutrition({
    ...args,
    trace,
    userData: {
      favoriteMeals: context.favoriteMeals.map(memoryMealToSearchMeal),
      recentMeals: context.recentMeals.map(memoryMealToSearchMeal),
    },
  }));
  // Limit sharing to identical reads in this turn. Never cache a failed lookup or share across people.
  const lookups = new Map<string, ReturnType<NutritionResolver>>();
  const resolveItemNutrition: NutritionResolver = Object.assign(
    async (args: Parameters<NutritionResolver>[0]) => {
      const key = JSON.stringify([args.mealType, args.item]);
      const existing = lookups.get(key);
      if (existing) return structuredClone(await existing);
      const pending = baseResolveItemNutrition(args);
      lookups.set(key, pending);
      try {
        const result = await pending;
        if (!result) lookups.delete(key);
        return structuredClone(result);
      } catch (error) {
        lookups.delete(key);
        throw error;
      }
    },
    { learnedFoods: dependencies.learnedFoods ?? dependencies.resolveItemNutrition?.learnedFoods ?? [] },
  );
  const saveMeal = dependencies.saveMeal ?? defaultSaveMeal;
  const generateAssistantReply = dependencies.generateAssistantReply ?? (modelDown ? async () => null : generateAssistantReplyWithModel);
  const mixedIntent = splitMixedIntentMessage(input.message);
  const workingInput: MealAssistantRunInput = mixedIntent.foodMessage
    ? {
        ...input,
        message: mixedIntent.foodMessage,
      }
    : input;
  const state = migratePendingMealState({ ...workingInput.state });
  const statefulWorkingInput: MealAssistantRunInput = { ...workingInput, state };
  const shouldUseModelIntentFirst = Boolean(getServerOpenAIApiKey()) && !dependencies.classify && !modelDown;
  const normalizedWorkingMessage = stripEmotionalPreface(workingInput.message).toLowerCase();

  // "-3 eggs" or "0 cookies" can't be logged as written; ask instead of guessing.
  const invalidAmount = state.pendingClarification ? null : invalidAmountQuestion(workingInput.message);
  if (invalidAmount && isOpenCard(state)) return finalizeResponse(buildDirectResponse({ intent: 'correction', assistantReply: invalidAmount, nextState: state, message: workingInput.message }), workingInput, context);
  if (invalidAmount) {
    return finalizeResponse(buildInitialClarificationResponse(statefulWorkingInput, invalidAmount), workingInput, context);
  }

  const weighed = !state.currentMealItems.length && !state.pendingClarification && !state.editingMealId
    && !mixedIntent.followUpMessage && exactWeight(rawInput.message);
  if (weighed) return finalizeResponse(buildDirectFoodEstimateResponse({
    input: statefulWorkingInput, state, items: [weighed], context,
  }), workingInput, context);

  const appendHousehold = shouldAppendToCurrentMeal(rawInput.message, state);
  const household = !state.pendingClarification && !state.saved && !mixedIntent.followUpMessage
    && householdPortions(rawInput.message, appendHousehold ? [] : state.currentMealItems);
  if (household) return finalizeResponse(buildDirectFoodEstimateResponse({
    input: statefulWorkingInput, state, items: household, context,
    intent: appendHousehold ? 'add_to_current_meal' : state.currentMealItems.length ? 'quantity_change' : 'new_food_item',
  }), workingInput, context);

  // "140 calories" answering "I don't have nutrition for X yet": log X with the calories the person gave.
  const openQuestion = state.pendingClarification ?? (state.currentMealItems.length ? null : state.lastAssistantQuestion ?? state.lastAssistantReply);
  const unknownFoodAnswer = openQuestion ? statedCaloriesAnswer(openQuestion, workingInput.message) : null;
  if (unknownFoodAnswer) {
    return finalizeResponse(buildDirectFoodEstimateResponse({
      input: statefulWorkingInput,
      state: { ...state, currentMealItems: [], saved: false },
      items: [unknownFoodAnswer],
      intent: 'new_food_item',
      context,
    }), workingInput, context);
  }

  // "140 calories" on a live meal is that food's calories, never a count of 140.
  const calorieEdit = state.currentMealItems.length && !state.saved && !state.pendingClarification
    ? buildStatedCaloriesEdit(statefulWorkingInput, state.currentMealItems)
    : null;
  if (calorieEdit) return finalizeResponse(calorieEdit, workingInput, context);

  if (!state.pendingMeal && !state.pendingClarification && !state.editingMealId && !state.currentMealItems.length) {
    const text = rawInput.message;
    const unsureQuestion = uncertaintyQuestion(text);
    if (unsureQuestion) {
      // "How much" here isn't a second question, so keep the foods named after it.
      return finalizeResponse(buildInitialClarificationResponse({ ...statefulWorkingInput, message: text }, unsureQuestion), workingInput, context);
    }
    if (!mixedIntent.followUpMessage && !/[?;,+]/.test(text)) {
      const description = mealDescription(text);
      const namedContainer = /^(?:\d+|one|two|three|an?) cans? of [a-z ]+$/i.test(description);
      const choice = namedContainer ? usdaAskItem(description) : null;
      if (choice) return finalizeResponse(buildDirectFoodEstimateResponse({
        input: statefulWorkingInput, state, items: [choice], context, intent: 'new_food_item',
      }), workingInput, context);
    }
    if (needsBagSize(text)) {
      return finalizeResponse(buildInitialClarificationResponse(statefulWorkingInput, 'About how many pieces or grams were in the bag of Warheads?'), workingInput, context);
    }
    const usual = text.trim().match(/^(?:log |i (?:had|ate) )?(?:(one|two|three|[1-9]) (?:of )?)?my (?:usual|normal|regular|favorite) ([a-z][a-z '-]{1,70})[.!]?$/i);
    if (usual) {
      const key = learnedFoodMatchKey(usual[2]);
      const saved = resolveItemNutrition.learnedFoods?.filter(food => food.matchKey === key);
      if (saved?.length === 1 && !/\b(?:without|except|instead|extra|no|and|with)\b/i.test(usual[2])) {
        const food = saved[0];
        const item = buildLearnedFoodItem({ name: usual[2], brand: null, quantity: food.quantity * parseCount(usual[1] ?? 'one'), unit: food.unit }, saved);
        if (item) return finalizeResponse(buildDirectFoodEstimateResponse({ input: statefulWorkingInput, state, items: [item], context }), workingInput, context);
      }
    }
    // Prefer an exact, measured USDA preparation over a generic fallback portion.
    // A reviewed USDA name ("light tuna in water") is as exact as a stated preparation.
    if (!mixedIntent.followUpMessage && !/[?+,;]|\b(?:and|with|plus)\b/i.test(text)
        && (/\b(?:raw|cooked|boiled|steamed|roasted|baked|fried|dried)\b/i.test(text) || isReviewedUsdaName(readAmount(text).name))) {
      const lookup = measuredLookupText(text);
      const measured = usdaTableItemFor(lookup, lookup, text);
      const reference = measured && preparedReference(lookup);
      if (measured?.confidence_label === 'Matched' && !findCatalogFoodMatch(measured.food_name)
          && (reference || (!portionReference(lookup) && !weighedFoods(text)))) {
        return finalizeResponse(buildDirectFoodEstimateResponse({
          input: statefulWorkingInput, state, items: [reference || measured], context, intent: 'new_food_item',
        }), workingInput, context);
      }
    }
    // A complete counted order has an authoritative serving already.
    // Only exact official rows bypass classification. Keep customizations,
    // mixed orders and historical menu estimates on the normal path.
    const packaged = !mixedIntent.followUpMessage && (statedCaloriePack(text) ?? explicitPackagedPortion(text) ?? countedDrinks(text));
    const exactOrderItems = packaged ? [packaged] : !mixedIntent.followUpMessage
      && (packagedFoods(text) ?? countedMenuWithMeasuredSides(text) ?? exactRestaurantMeal(text) ?? restaurantOrderWithMeasuredSide(text));
    if (exactOrderItems) {
      trace.decisionPath = 'shortcut:exact_order';
      return finalizeResponse(buildDirectFoodEstimateResponse({
        input: statefulWorkingInput, state, items: exactOrderItems, context, intent: 'new_food_item',
      }), workingInput, context);
    }
    const exactPortion = !mixedIntent.followUpMessage && (exactRestaurantPortion(text) || exactRestaurantPortion(mealDescription(text)));
    const countedOrder = exactPortion || (!mixedIntent.followUpMessage && exactMenuPortion(text));
    if (countedOrder && countedOrder.source_type === 'OFFICIAL_RESTAURANT' && (exactPortion || countedOrder.quantity > 1)) {
      return finalizeResponse(buildDirectFoodEstimateResponse({
        input: statefulWorkingInput, state, items: [countedOrder], context, intent: 'new_food_item',
      }), workingInput, context);
    }
    const weighed = !mixedIntent.followUpMessage && weighedFoods(text, 'direct');
    if (weighed) return finalizeResponse(buildDirectFoodEstimateResponse({
      input: statefulWorkingInput, state, items: weighed, context, intent: 'new_food_item',
    }), workingInput, context);
    // Keep a weighed product intact before the mixed-food parser splits flavor words like "cookies and cream".
    const labelText = text.includes('?') ? '' : text.trim()
      .replace(/^(?:log |i (?:had|ate) )/i, '')
      .replace(/^(?:add|(?:my )?(?:breakfast|lunch|dinner|snack) was)\s+(?=\d+(?:\.\d+)?\s*(?:g|grams?|oz)\b)/i, '')
      .replace(/^(\d+(?:\.\d+)?)(g|grams?|oz)\b/i, '$1 $2')
      .replace(/[.!]$/, '');
    const labelQuestion = /^one birthday cake$/i.test(labelText) && !snackLabel(labelText)
      ? 'Do you mean a birthday cake or a ONE protein bar?'
      : snackLabelQuestion(labelText);
    if (labelQuestion) {
      return finalizeResponse(buildInitialClarificationResponse(statefulWorkingInput, labelQuestion), workingInput, context);
    }
    const portion = labelText.match(/^(\d+(?:\.\d+)?|one|two|three|an|a)\s+(?:(g|grams?|oz|pieces?|bars?|cookies?|chips?|crackers?|cakes?|donuts?|bags?|packs?|sleeves?|servings?|cans?)\s+(?:of )?)?(.+)$/i);
    const packageSize = labelText.match(/^(.+?) (?:king size|share size|family size|bag|sleeve|pack)$/i);
    if (packageSize && snackLabel(packageSize[1].replace(/^(?:a|one|1) /i, ''))) {
      return finalizeResponse(buildInitialClarificationResponse(statefulWorkingInput, 'How many grams did you have from that package?'), workingInput, context);
    }
    const exact = snackLabel(labelText);
    const label = exact ?? (portion && snackLabel(portion[3]));
    if (label) {
      const unit = !exact && portion?.[2]?.toLowerCase().replace(/s$/, '').replace(/^gram$/, 'g');
      const count = !exact && portion ? (/^\d/.test(portion[1]) ? Number(portion[1]) : parseCount(portion[1])) : 1;
      const weight = unit === 'g' || unit === 'oz';
      const article = !unit && portion && /^(?:an|a)$/i.test(portion[1]) && label.servingUnit === 'serving';
      const serving = unit === 'serving' || Boolean(exact || article);
      if (!serving && !weight && ((unit && unit !== label.servingUnit) || label.servingUnit === 'serving')) {
        return finalizeResponse(buildInitialClarificationResponse(statefulWorkingInput, 'How many grams or label servings of ' + label.canonicalName + ' did you have?'), workingInput, context);
      }
      if (count > 0 && count <= (weight ? 1000 : 50)) {
        const item = scaleCatalogFood(label, serving ? label.servingQuantity * count : count, weight ? unit : label.servingUnit);
        if (exact || article || (!unit && (label.servingQuantity > 1 || (label.servingUnit === 'can' && label.calories > 0)))) {
          item.confidence_label = 'Estimated';
          item.is_trusted = false;
          item.notes = 'Assumed ' + item.quantity + ' ' + item.unit + (item.quantity === 1 ? '' : 's') + ' of ' + label.canonicalName + '.';
        }
        return finalizeResponse(buildDirectFoodEstimateResponse({ input: statefulWorkingInput, state, items: [item], context }), workingInput, context);
      }
    }
    const candy = countedCandy(text, parseCount);
    const food = candy && findCatalogFoodById(candy.warheads ? 'warheads_extreme_sour' : 'snickers_fun_size');
    const product = candy && food ? scaleCatalogFood(food, candy.quantity, food.servingUnit) : dominosSlice(text, parseCount);
    if (product) {
      if (candy?.assumed) {
        product.confidence_label = 'Estimated';
        product.is_trusted = false;
        product.notes = 'Assumed Warheads Extreme Sour Hard Candy, 4 g per piece.';
      }
      return finalizeResponse(buildDirectFoodEstimateResponse({ input: statefulWorkingInput, state, items: [product], context }), workingInput, context);
    }
  }

  if (state.pendingMeal && isPendingMealExpired(state.pendingMeal)) {
    return finalizeResponse(buildDirectResponse({
      intent: 'meal_review',
      assistantReply: buildStalePendingReply(),
      nextState: markPendingMealStale(state),
      message: workingInput.message,
    }), workingInput, context);
  }

  if (isPendingDiscardMessage(workingInput.message) && hasActivePendingMeal(state)) {
    return finalizeResponse(buildDirectResponse({
      intent: 'delete_command',
      assistantReply: 'Discarded that pending meal. Send the food again when you are ready.',
      nextState: discardPendingMeal(state),
      message: workingInput.message,
    }), workingInput, context);
  }

  if (isSoftCancelKeepMessage(workingInput.message) && (hasActivePendingMeal(state) || state.currentMealItems.length)) {
    return finalizeResponse(buildDirectResponse({
      intent: 'casual_message',
      assistantReply: /^(?:undo|go back)/i.test(workingInput.message.trim())
        ? 'Nothing changed - this meal is still here. Tell me what to remove or change, or save it when it looks right.'
        : 'No problem - I still have this meal here. Tell me what to remove or change, or save it when it looks right.',
      nextState: {
        ...state,
        currentMealItems: [...state.currentMealItems],
        currentMealText: state.currentMealText ?? (state.currentMealItems.length ? buildMealTextFromItems(state.currentMealItems) : null),
        confidenceScore: state.confidenceScore ?? getConfidenceScore(state.currentMealItems),
        pendingClarification: null,
        lastAssistantQuestion: null,
      },
      message: workingInput.message,
    }), workingInput, context);
  }

  // The answer to "Was it A, B, or something else?": the person picked one of the offered choices.
  // Swap only the questioned food, keep its amount, and leave every other food as it was.
  const picked = !state.saved && !state.editingMealId ? pickedChoice(state, rawInput.message) : null;
  if (picked) {
    const { index, item: questioned, label } = picked;
    const amount = [formatDisplayQuantity(questioned.quantity), questioned.unit && questioned.unit !== 'serving' && !questioned.food_name.toLowerCase().includes(questioned.unit.toLowerCase().replace(/s$/, '')) ? questioned.unit : ''].filter(Boolean).join(' ');
    const resolved = (await resolveNutritionEstimate({ text: `${amount} ${label}`.trim(), mealType: state.mealType }))?.items;
    const answer = resolved?.length === 1 && !isUncertainIdentity(resolved[0]!) && resolved[0]!.source_type !== 'AI_ESTIMATE' ? resolved[0]! : null;
    if (answer) {
      const items = state.currentMealItems.map((item, position) => position === index ? { ...answer, food_name: label, unit: questioned.unit, original_user_text: questioned.original_user_text } : item);
      return finalizeResponse(buildDirectFoodEstimateResponse({
        input: statefulWorkingInput, state: { ...state, pendingClarification: null }, items, context, intent: 'clarification_answer',
      }), workingInput, context);
    }
  }

  // Resolve relative servings before reading half as an absolute quantity.
  const canEdit = state.currentMealItems.length && !state.saved && !state.pendingClarification;
  const amountEdit = canEdit ? namedAmountEdit(rawInput.message, state.currentMealItems) ?? namedAmountEdit(rawInput.typedMessage ?? '', state.currentMealItems) : null;
  if (amountEdit) {
    const logged = state.currentMealItems[amountEdit.index]!;
    // The record behind the row gives the exact number; without one, the row scales from its own.
    const fromRecord = 'factor' in amountEdit.change && logged.nutrition_basis
      ? scaleSelectedItemToServing(logged, Math.round(logged.quantity * amountEdit.change.factor * 100) / 100, logged.unit) : null;
    const resized = fromRecord ?? applyCountCorrection(logged, amountEdit.change);
    const updated = resized && !fromRecord && 'factor' in amountEdit.change ? { ...resized, calories: Math.round(logged.calories * amountEdit.change.factor * 100) / 100 } : resized;
    if (updated) return finalizeResponse(buildCountChangeResponse(rawInput.message, state,
      state.currentMealItems.map((item, index) => (index === amountEdit.index ? updated : item)), updated), workingInput, context);
  }
  const relativeEdit = canEdit ? parsePortionCorrection(rawInput.message) : null;
  if (canEdit && (mealFraction(rawInput.message) || parseNamedCountCorrection(rawInput.message)) || relativeEdit && ('factor' in relativeEdit
    // "Had 4 more" with only a beer on the card. The AI's own answer added a second row of 5 beside it.
    || 'add' in relativeEdit && !relativeEdit.target && state.currentMealItems.length === 1)) {
    const relative = buildCountOnlyCorrectionReply({ ...statefulWorkingInput, message: rawInput.message }, state.currentMealItems);
    if (relative) return relative;
  }

  function measuredFollowUp() {
    if (state.saved || state.editingMealId || mixedIntent.followUpMessage) return null;
    const revised = !state.pendingClarification && revisePortion(state.currentMealItems, rawInput.message);
    if (revised) return finalizeResponse(buildDirectFoodEstimateResponse({
      input: statefulWorkingInput, state, items: revised, context, intent: 'clarification_answer',
    }), workingInput, context);
    if (state.currentMealItems.length > 1) return null;
    const current = state.currentMealItems[0];
    const previous = current?.food_name ?? state.previousUserMessage ?? '';
    // Keep database-backed corrections on their existing resolver path.
    const swapped = current?.confidence_label === 'Estimated' && !state.pendingClarification ? portionSwap(current, rawInput.message) : null;
    const refined = !swapped && (!current || (current.quantity === 1 && !current.brand && (current.confidence_label === 'Estimated' || current.source_type === 'GENERIC_REFERENCE'))) ? specificPortion(previous, rawInput.message) : null;
    const item = swapped ?? refined;
    if (!item) return null;
    return finalizeResponse(buildDirectFoodEstimateResponse({
      input: statefulWorkingInput, state, items: [item], context, intent: 'clarification_answer',
    }), workingInput, context);
  }

  if (!state.saved && !state.editingMealId && !state.pendingClarification && !mixedIntent.followUpMessage && state.currentMealItems.length) {
    const weightEdit = replaceWeight(state.currentMealItems, rawInput.message);
    const edit = weightEdit ?? customizeOrder(state.currentMealItems, rawInput.message) ?? editPortions(state.currentMealItems, rawInput.message);
    if (edit === 'ask') {
      const question = 'Which food should I change, and what should the new serving be?';
      const reply = buildDirectResponse({ intent: 'meal_review', assistantReply: question, nextState: state,
        message: rawInput.message, activeQuestion: question });
      return { ...reply, should_ask_clarification: true, clarification_question: question };
    }
    if (edit) return finalizeResponse(buildDirectFoodEstimateResponse({
      input: statefulWorkingInput, state, items: edit, context, intent: weightEdit ? 'quantity_change' : 'clarification_answer',
    }), workingInput, context);
  }

  if (!dependencies.classify && !shouldUseModelIntentFirst) {
    const followUp = measuredFollowUp();
    if (followUp) return followUp;
  }

  if (state.currentMealItems.length && !state.saved && !state.pendingClarification) {
    const ordinal = state.draftId && workingInput.message.trim().match(/^(?:the )?(first|second|third|last) one was (.+)$/i);
    if (ordinal && parseSizeOnlyCorrection('it was ' + ordinal[2])) {
      const position = ordinal[1].toLowerCase();
      const index = position === 'last' ? state.currentMealItems.length - 1 : ['first', 'second', 'third'].indexOf(position);
      if (state.currentMealItems[index]) {
        const sized = await buildSizeOnlyCorrectionReply({ ...statefulWorkingInput, message: 'it was ' + ordinal[2] }, state.currentMealItems, index, resolveItemNutrition);
        if (sized) return finalizeResponse(sized, workingInput, context);
      }
      return buildDirectResponse({
        intent: 'meal_review', assistantReply: 'Which food should I resize? ' + state.currentMealItems.map(item => item.food_name).join(', ') + '?',
        nextState: state, message: workingInput.message, activeQuestion: 'Which food should I resize?',
      });
    }
    const countCorrection = buildCountOnlyCorrectionReply(statefulWorkingInput, state.currentMealItems);
    if (countCorrection) return countCorrection;
  }

  if (startNewRegex.test(workingInput.message.trim())) {
    return finalizeResponse(buildDirectResponse({
      intent: 'start_new_meal',
      assistantReply: 'Okay, starting fresh. What did you eat?',
      nextState: {
        ...state,
        currentMealItems: [],
        currentMealText: null,
        pendingMeal: null,
        pendingClarification: null,
        pendingClarificationDetails: null,
        lastAssistantQuestion: null,
        userCorrections: [],
        saved: false,
        confidenceScore: 0.82,
        sourceReusableMealId: null,
        editingMealId: null,
      },
      message: workingInput.message,
    }), workingInput, context);
  }

  const alreadySavedSaveCommand = isBareSaveCommand(workingInput.message, true)
    && (state.saved || state.pendingMeal?.status === 'saved' || /\balready saved\b/i.test(state.lastAssistantReply ?? ''));
  if (alreadySavedSaveCommand) {
    const savedItems = state.currentMealItems.length ? state.currentMealItems : state.pendingMeal?.items ?? [];
    return finalizeResponse(buildDirectResponse({
      intent: 'save_meal',
      assistantReply: 'Already saved. Send the next meal whenever you are ready.',
      nextState: {
        ...state,
        currentMealItems: [...savedItems],
        currentMealText: state.currentMealText ?? (savedItems.length ? buildMealTextFromItems(savedItems) : null),
        saved: true,
        pendingClarification: null,
        lastAssistantQuestion: null,
      },
      message: workingInput.message,
    }), workingInput, context);
  }

  const saveOnlyCommand = isBareSaveCommand(
    workingInput.message,
    hasActivePendingMeal(state) || state.saved || state.pendingMeal?.status === 'saved',
  )
    && !extractExplicitFoodLogCommand(workingInput.message)
    && !/\b(?:add|remove|delete|make|change|update|actually|instead|no\s+\w+|without)\b/i.test(normalizedWorkingMessage);
  if (saveOnlyCommand) {
    if ((state.saved && state.currentMealItems.length) || state.pendingMeal?.status === 'saved') {
      const savedItems = state.currentMealItems.length ? state.currentMealItems : state.pendingMeal?.items ?? [];
      return finalizeResponse(buildDirectResponse({
        intent: 'save_meal',
        assistantReply: 'Already saved. Send the next meal whenever you are ready.',
        nextState: {
          ...state,
          currentMealItems: [...savedItems],
          currentMealText: state.currentMealText ?? (savedItems.length ? buildMealTextFromItems(savedItems) : null),
          saved: true,
          pendingClarification: null,
          lastAssistantQuestion: null,
        },
        message: workingInput.message,
      }), workingInput, context);
    }

    const activePendingMeal = getActivePendingMeal(state);
    const saveItems = activePendingMeal?.items.length ? activePendingMeal.items : state.currentMealItems;
    const saveAttempt = saveItems.length
      ? await attemptPendingMealSave({ state, items: saveItems, saveMeal })
      : null;

    return finalizeResponse(buildDirectResponse({
      intent: 'save_meal',
      assistantReply: saveItems.length
        ? saveAttempt?.assistantReply ?? 'Saved. Ready for the next one?'
        : 'There is not a meal to save yet. Send the meal whenever you are ready.',
      nextState: saveAttempt?.nextState ?? state,
      message: workingInput.message,
      shouldSaveMeal: Boolean(saveAttempt?.saved),
    }), workingInput, context);
  }

  const earlyRecommendationReply = !dependencies.classify && !extractExplicitFoodLogCommand(workingInput.message)
    ? buildRecommendationReply({ ...workingInput, state }, context)
    : null;
  if (earlyRecommendationReply) {
    return finalizeResponse(buildDirectResponse({
      intent: 'recommendation_request',
      assistantReply: earlyRecommendationReply,
      nextState: {
        ...state,
        currentMealItems: [...state.currentMealItems],
        currentMealText: state.currentMealText ?? (state.currentMealItems.length ? buildMealTextFromItems(state.currentMealItems) : null),
        confidenceScore: state.confidenceScore ?? getConfidenceScore(state.currentMealItems),
      },
      message: workingInput.message,
      activeQuestion: workingInput.message,
    }), workingInput, context);
  }

  const mealTypeCorrection = extractMealTypeCorrection(workingInput.message);
  if (
    mealTypeCorrection
    && !recommendationRegex.test(normalizedWorkingMessage)
    && !dinnerSuggestionRegex.test(normalizedWorkingMessage)
    && !snackSuggestionRegex.test(normalizedWorkingMessage)
    && (
      hasActivePendingMeal(state)
      || (state.currentMealItems.length && !state.saved)
      || /^(?:actually|make that|change that|switch|it was|that was|for)?\s*(?:breakfast|lunch|dinner|snack)[.! ]*$/i.test(workingInput.message.trim())
    )
  ) {
    if (hasActivePendingMeal(state) || (state.currentMealItems.length && !state.saved)) {
      const nextState = updatePendingMealType(state, mealTypeCorrection);
      const pendingReply = buildPendingMealMacroReply(nextState);
      return finalizeResponse(buildDirectResponse({
        intent: 'correction',
        assistantReply: pendingReply
          ? `I updated that to ${mealTypeCorrection}. ${pendingReply}`
          : `I updated that to ${mealTypeCorrection}.`,
        nextState,
        message: workingInput.message,
      }), workingInput, context);
    }

    return finalizeResponse(buildDirectResponse({
      intent: 'correction',
      assistantReply: `I do not have a meal to update yet. What food should I log for ${mealTypeCorrection}?`,
      nextState: {
        ...state,
        mealType: mealTypeCorrection,
        currentMealItems: [],
        currentMealText: null,
        saved: false,
      },
      message: workingInput.message,
    }), workingInput, context);
  }

  const hasMealStateForMacro = hasActivePendingMeal(state)
    || state.pendingMeal?.status === 'saved'
    || (state.saved && state.currentMealItems.length > 0);
  if (isMacroRequestMessage(workingInput.message, hasMealStateForMacro)) {
    const pendingReply = buildPendingMealMacroReply(state);
    const savedReply = pendingReply ? null : buildSavedMealMacroReply(state);
    return finalizeResponse(buildDirectResponse({
      intent: 'macro_question',
      assistantReply: pendingReply ?? savedReply ?? buildNoMealMacroReply(),
      nextState: state,
      message: workingInput.message,
      activeQuestion: workingInput.message,
    }), workingInput, context);
  }

  if (state.currentMealItems.length && !state.saved && !state.pendingClarification) {
    const removal = resolveRemoval(workingInput.message, state.currentMealItems);
    if (removal) return finalizeResponse(buildRemovalReply(removal, workingInput.message, state), workingInput, context);
  }

  if (isIrrelevantModifierRemoval(workingInput.message, state)) {
    return finalizeResponse(buildDirectResponse({
      intent: 'correction',
      assistantReply: buildIrrelevantModifierReply(workingInput.message, state),
      nextState: state,
      message: workingInput.message,
    }), workingInput, context);
  }

  if (state.pendingClarification && isClarificationMetaQuestion(workingInput.message)) {
    return finalizeResponse(buildDirectResponse({
      intent: 'clarification_meta_question',
      assistantReply: buildClarificationMetaReply(state),
      nextState: {
        ...state,
        currentMealItems: [...state.currentMealItems],
        currentMealText: state.currentMealText ?? (state.currentMealItems.length ? buildMealTextFromItems(state.currentMealItems) : null),
        confidenceScore: state.confidenceScore ?? getConfidenceScore(state.currentMealItems),
        pendingClarification: state.pendingClarification,
        lastAssistantQuestion: state.lastAssistantQuestion ?? state.pendingClarification,
        saved: false,
      },
      message: workingInput.message,
      activeQuestion: state.pendingClarification,
    }), workingInput, context);
  }

  if (state.pendingClarification) {
    const structuredClarification = parseStructuredClarificationReply(workingInput.message, state);
    if (structuredClarification) {
      if (structuredClarification.item) {
        const resolvedClarification = await resolveAssistantItemsWithClarification(
          [structuredClarification.item],
          state.mealType,
          resolveItemNutrition,
          workingInput.message,
          { fallbackOnItemClarification: true, forceFoodItems: true },
        );
        if (resolvedClarification.items.length) {
          return finalizeResponse(buildDirectFoodEstimateResponse({
            input: workingInput,
            state: {
              ...state,
              pendingClarification: null,
              pendingClarificationDetails: null,
            },
            items: resolvedClarification.items,
            intent: 'clarification_answer',
            followUpMessage: mixedIntent.followUpMessage,
            context,
          }), workingInput, context);
        }
      } else if (structuredClarification.question) {
        const nextState: MealAssistantState = {
          ...state,
          pendingClarification: structuredClarification.question,
          pendingClarificationDetails: structuredClarification.details,
          lastAssistantQuestion: structuredClarification.question,
          saved: false,
        };
        return finalizeResponse(buildDirectResponse({
          intent: 'clarification_answer',
          assistantReply: structuredClarification.question,
          nextState,
          message: workingInput.message,
          activeQuestion: structuredClarification.question,
        }), workingInput, context);
      }
    }

    const clarificationAnswerItems = buildStructuredClarificationAnswerItems(workingInput.message, state);
    if (clarificationAnswerItems.length) {
      return finalizeResponse(buildDirectFoodEstimateResponse({
        input: workingInput,
        state,
        items: clarificationAnswerItems,
        intent: 'clarification_answer',
        followUpMessage: mixedIntent.followUpMessage,
        context,
      }), workingInput, context);
    }

    const trustedClarificationItems = messageNeedsForcedTrustedCatalogMatch(workingInput.message)
      ? detectKnownFoodEstimatesWithTrustedRestaurantFallback(workingInput.message, state.mealType)
      : [];
    if (trustedClarificationItems.length && trustedClarificationItems.some((item) => item.is_trusted && item.source_type !== 'AI_ESTIMATE')) {
      const hydratedItems = await hydrateKnownEstimatesWithProviders(trustedClarificationItems, state.mealType, rawInput.message);
      return finalizeResponse(buildDirectFoodEstimateResponse({
        input: workingInput,
        state,
        items: hydratedItems,
        intent: 'clarification_answer',
        followUpMessage: mixedIntent.followUpMessage,
        context,
      }), workingInput, context);
    }
  }

  if (state.currentMealItems.length && !state.saved) {
    const identityFollowUp = await buildFoodIdentityFollowUpReply(statefulWorkingInput, state.currentMealItems, resolveItemNutrition);
    if (identityFollowUp) return finalizeResponse(identityFollowUp, workingInput, context);
  }

  if (state.currentMealItems.length && !state.saved && parseSizeOnlyCorrection(workingInput.message)) {
    const sizeCorrection = await buildSizeOnlyCorrectionReply(statefulWorkingInput, state.currentMealItems, state.currentMealItems.length - 1, resolveItemNutrition);
    if (sizeCorrection) return finalizeResponse(sizeCorrection, workingInput, context);
  }

  if (state.currentMealItems.length && !state.saved) {
    const unresolvedCorrection = unresolvedServingCorrectionReply(workingInput.message, state.currentMealItems);
    if (unresolvedCorrection) {
      return finalizeResponse(buildDirectResponse({
        intent: 'meal_review',
        assistantReply: unresolvedCorrection,
        nextState: state,
        message: workingInput.message,
      }), workingInput, context);
    }
    const mutationOperations = extractHeuristicMutationOperations(workingInput.message, state);
    const servingEdit = mutationOperations.length <= 1
      ? findIdentityServingEdit(workingInput.message, state.currentMealItems)
      : null;
    if (servingEdit) {
      const target = state.currentMealItems[servingEdit.targetIndex];
      const scaled = target
        ? scaleSelectedItemToServing(target, servingEdit.quantity, servingEdit.unit)
        : null;
      if (target && scaled) {
        const nextItems = state.currentMealItems.map((item, index) => (
          index === servingEdit.targetIndex
            ? {
                ...scaled,
                notes: [
                  scaled.notes,
                  `Serving changed to ${formatDisplayQuantity(servingEdit.quantity)} ${formatUnitForQuantity(servingEdit.unit ?? scaled.unit, servingEdit.quantity)} without changing the selected food identity or source.`,
                ].filter(Boolean).join(' '),
              }
            : item
        ));
        const baseState: MealAssistantState = {
          ...state,
          currentMealItems: nextItems,
          currentMealText: buildMealTextFromItems(nextItems),
          userCorrections: [...state.userCorrections, workingInput.message],
          confidenceScore: getConfidenceScore(nextItems),
          pendingClarification: null,
          pendingClarificationDetails: null,
          lastAssistantQuestion: null,
          saved: false,
        };
        const nextState = createReadyPendingMeal({
          state: baseState,
          items: nextItems,
          rawText: baseState.currentMealText,
          replace: true,
        });
        return finalizeResponse(buildDirectResponse({
          intent: 'quantity_change',
          assistantReply: buildPendingReviewReply(nextState) ?? `Updated ${scaled.food_name} for review.`,
          nextState,
          message: workingInput.message,
        }), workingInput, context);
      }
    }
  }

  if (state.currentMealItems.length && !state.saved) {
    const refinement = findVariantRefinement(workingInput.message, state.currentMealItems);
    if (refinement) {
      const target = state.currentMealItems[refinement.targetIndex]!;
      let lookedUp: ParsedMealResponse | null = null;
      try {
        lookedUp = await resolveItemNutrition({
          item: { name: refinement.query, brand: refinement.brand, quantity: target.quantity, unit: target.unit ?? null, modifiers: [], action: 'replace' },
          mealType: state.mealType,
        });
      } catch {
        lookedUp = null;
      }
      const record = lookedUp?.items.length === 1 && !lookedUp.needs_clarification ? lookedUp.items[0]! : null;
      // Only a record that is exactly that version replaces the item; otherwise the parser handles the message.
      const refinementWords = normalizeBrandText(refinement.query).trim().split(' ');
      const recordWords = new Set(normalizeBrandText(record?.food_name ?? '').trim().split(' '));
      // A version of the same product sits near it: not a third or triple the calories, and the label adds up.
      const plausible = record && target.calories > 0
        ? record.calories >= target.calories * 0.5 && record.calories <= target.calories * 2 && !hasImpossibleMacros(record)
        : Boolean(record);
      if (record && plausible && record.source_type !== 'AI_ESTIMATE'
        && checkIdentity({ query: refinement.query, recordName: record.food_name }).verdict === 'exact'
        && refinementWords.every((word) => recordWords.has(word) || recordWords.has(`${word}s`) || recordWords.has(word.replace(/s$/, '')))) {
        const nextItems = state.currentMealItems.map((item, index) => (index === refinement.targetIndex ? record : item));
        const baseState: MealAssistantState = {
          ...state,
          currentMealItems: nextItems,
          currentMealText: buildMealTextFromItems(nextItems),
          userCorrections: [...state.userCorrections, workingInput.message],
          confidenceScore: getConfidenceScore(nextItems),
          pendingClarification: null,
          pendingClarificationDetails: null,
          lastAssistantQuestion: null,
          saved: false,
        };
        const nextState = createReadyPendingMeal({ state: baseState, items: nextItems, rawText: baseState.currentMealText, replace: true });
        return finalizeResponse(buildDirectResponse({
          intent: 'correction',
          assistantReply: `Got it, I switched that to ${record.food_name} (${Math.round(record.calories)} calories).`,
          nextState,
          message: workingInput.message,
        }), workingInput, context);
      }
      // No exact record for that version: the logged item is no longer the food the person means, so it
      // can't stay Verified or Matched. Flag it for the person to pick the exact product. A longer answer
      // ("no the chocolate chip quest cookie") names a food of its own, so the correction handlers take it.
      if (refinement.words.length <= 2) {
        const flagged: ParsedFoodItem = {
          ...target,
          review_status: 'required',
          confidence_label: 'Needs Review',
          is_trusted: false,
          notes: [target.notes, `You said "${workingInput.message.trim()}". Pick the exact product before saving.`].filter(Boolean).join(' '),
        };
        const flaggedItems = state.currentMealItems.map((item, index) => (index === refinement.targetIndex ? flagged : item));
        const flaggedState = createReadyPendingMeal({
          state: { ...state, currentMealItems: flaggedItems, currentMealText: buildMealTextFromItems(flaggedItems), userCorrections: [...state.userCorrections, workingInput.message], pendingClarification: null, pendingClarificationDetails: null, lastAssistantQuestion: null, saved: false },
          items: flaggedItems,
          rawText: buildMealTextFromItems(flaggedItems),
          replace: true,
        });
        return finalizeResponse(buildDirectResponse({
          intent: 'correction',
          assistantReply: `I couldn't find that exact ${refinement.brand} in the database. Tap "Not right?" on it to pick the exact product before saving.`,
          nextState: flaggedState,
          message: workingInput.message,
        }), workingInput, context);
      }
    }

    const sizeCue = findPortionSizeUpCue(workingInput.message, state.currentMealItems);
    if (sizeCue) {
      const nextItems = state.currentMealItems.map((item, index) => (
        sizeCue.targetIndex === null || sizeCue.targetIndex === index ? scaleItemForPortionCue(item, sizeCue.factor) : item
      ));
      const resized = sizeCue.targetIndex === null ? nextItems : [nextItems[sizeCue.targetIndex]];
      const resizedLabel = sizeCue.targetIndex === null && nextItems.length > 1
        ? 'the whole plate'
        : resized.map((item) => item.food_name).join(' and ');
      const totalCalories = Math.round(sumTotals(nextItems).calories);
      const baseState: MealAssistantState = {
        ...state,
        currentMealItems: nextItems,
        currentMealText: buildMealTextFromItems(nextItems),
        userCorrections: [...state.userCorrections, workingInput.message],
        confidenceScore: getConfidenceScore(nextItems),
        pendingClarification: null,
        pendingClarificationDetails: null,
        lastAssistantQuestion: null,
        saved: false,
      };
      const nextState = createReadyPendingMeal({
        state: baseState,
        items: nextItems,
        rawText: baseState.currentMealText,
        replace: true,
      });
      return finalizeResponse(buildDirectResponse({
        intent: 'quantity_change',
        assistantReply: `Got it, a bigger portion. I bumped up ${resizedLabel}, so it's about ${totalCalories.toLocaleString('en-US')} calories now.`,
        nextState,
        message: workingInput.message,
      }), workingInput, context);
    }
  }

  if (state.currentMealItems.length && !state.saved) {
    const correctionReplacement = parseCorrectionFoodReplacement(workingInput.message);
    if (correctionReplacement && shouldUseDirectCorrectionReplacement(correctionReplacement.foodText, state)) {
      const replacementItems = await resolveFoodTextForMealMutation({
        foodText: correctionReplacement.foodText,
        state,
        resolveItemNutrition,
        action: 'replace',
        quantity: correctionReplacement.quantity,
        unit: correctionReplacement.unit,
      });
      if (replacementItems.length && hasHighPriorityBrandedCatalogMatch(replacementItems)) {
        const targetIndex = findContextualItemIndex(workingInput.message, state.currentMealItems);
        const resolvedIndex = targetIndex >= 0 ? targetIndex : Math.max(0, state.currentMealItems.length - 1);
        const currentItems = cloneParsedItems(state.currentMealItems);
        const nextItems = [
          ...currentItems.slice(0, resolvedIndex),
          ...replacementItems,
          ...currentItems.slice(resolvedIndex + 1),
        ];
        return finalizeResponse(buildDirectResponse({
          intent: 'correction',
          assistantReply: `Fixed it - changed that to ${replacementItems.map((item) => formatParsedItemLabel(item)).join(' and ')}. About ${Math.round(sumTotals(nextItems).calories)} calories total.`,
          nextState: {
            ...state,
            currentMealItems: nextItems,
            userCorrections: [...state.userCorrections, workingInput.message],
            currentMealText: buildMealTextFromItems(nextItems),
            confidenceScore: getConfidenceScore(nextItems),
            saved: false,
            pendingClarification: null,
            lastAssistantQuestion: null,
          },
          message: workingInput.message,
        }), workingInput, context);
      }
    }
  }

  if (
    state.currentMealItems.length &&
    !state.saved &&
    (parseSwapReplacement(workingInput.message) || parseCorrectionFoodReplacement(workingInput.message) || /\b(?:make|change|update|remove|delete)\b/i.test(workingInput.message))
  ) {
      const deterministicSwapReply = await buildAdaptiveMealMutationReply(statefulWorkingInput, resolveItemNutrition, saveMeal);
    if (deterministicSwapReply) {
      return finalizeResponse(deterministicSwapReply, workingInput, context);
    }
  }

  // When parsing is unavailable, bind a measured side to its own serving instead
  // of passing its count to the restaurant lookup or guessing a whole meal.
  function measuredFallback() {
    const emoji = expandedEmoji !== rawInput.message;
    const message = emoji ? expandedEmoji.replace(/ for (?:breakfast|lunch|dinner)$/i, '')
      .replace(/\b(cups?) of coffee\b/gi, '$1 black coffee') : expandedEmoji;
    const text = tidyMealChatter(message).replace(/\boj\b/gi, 'orange juice')
      .replace(/\bcold brew (?:with )?no sweetener\b/gi, 'unsweetened cold brew')
      .replace(/\b(?:a )?bowl of (cap'? ?n crunch(?: cereal)?),?\s+(\d+(?:\.\d+)? cups?) (?:with )?no milk\b/gi, '$2 $1');
    // Meal names can also be menu words. Preserve them when trimming
    // conversational context would truncate an order like "Big Breakfast".
    const keepMenuName = /\b(?:breakfast|lunch|dinner)$/i.test(message.trim()) &&
      !/\bfor (?:breakfast|lunch|dinner)$/i.test(message.trim()) && messageHasRestaurantCue(message);
    const fragments = mealFragments(keepMenuName ? message : text);
    if (!state.currentMealItems.length && !state.pendingClarification && !state.saved && !state.editingMealId) {
      const weighed = !mixedIntent.followUpMessage && weighedFoods(rawInput.message);
      if (weighed) return finalizeResponse(buildDirectFoodEstimateResponse({
        input: statefulWorkingInput, state, items: weighed, context, intent: 'new_food_item',
      }), workingInput, context);
      const order = !mixedIntent.followUpMessage && exactMenuPortion(rawInput.message);
      if (order) return finalizeResponse(buildDirectFoodEstimateResponse({
        input: statefulWorkingInput, state, items: [order], context, intent: 'new_food_item',
      }), workingInput, context);
      const question = uncertainOrder(rawInput.message);
      if (question) return buildInitialClarificationResponse(statefulWorkingInput, question);
    }
    // A complete reference for a customized restaurant order can carry the
    // exclusion itself. Never drop a negation to get a match.
    if (!state.pendingClarification && !state.editingMealId && !mixedIntent.followUpMessage &&
        !state.currentMealItems.length && /\b(?:without|no|skip|hold the|whopper with cheese|with skin|original recipe|with egg|on white|thin (?:and crispy|crust)|hand tossed|double whopper|cheese biscuit|mcgriddle|skin on)\b/i.test(fragments)) {
      const order = measuredItem(fragments, true);
      if (order?.source_name?.startsWith('USDA FoodData Central SR Legacy')) {
        return finalizeResponse(buildDirectFoodEstimateResponse({
          input: statefulWorkingInput, state, items: [order], context, intent: 'new_food_item',
        }), workingInput, context);
      }
    }
    if (state.pendingClarification || state.editingMealId || mixedIntent.followUpMessage ||
        /[?]|\b(?:instead|without|remove|replace|change|actually|save|delete|not|skip|minus|no|should|could|would|how|what|can i|did i|compare|versus|or)\b/i.test(fragments)) return null;
    const active = state.currentMealItems.length > 0;
    if (!active && !state.saved && !state.pendingMeal) {
      const vagueMeal = /\b(?:buffet|potluck|dining hall|special at|sample at|thanksgiving plate)\b/i;
      const personalRecipe = /\b(?:homemade|my own|lasagna|pot roast|shepherd'?s pie|gumbo|jambalaya|bbq ribs|birthday cake)\b/i;
      const unknownRecipe = !hasReviewableFoodSignal(fragments) || /\b(?:sourdough|protein balls?|trail mix|beef stew|birthday cake)\b/i.test(fragments);
      const portionGiven = /\d|\b(?:half|quarter|one|two|three|four|five|six|seven|eight|nine|ten|small|medium|large|cups?|slices?|pieces?|oz|grams?|tbsp)\b/i;
      if (!portionGiven.test(fragments)) {
        if (vagueMeal.test(fragments)) return finalizeResponse(buildInitialClarificationResponse(statefulWorkingInput,
          'What foods did you have and roughly how much of each?'), workingInput, context);
        if (unknownRecipe && personalRecipe.test(fragments)) return finalizeResponse(buildInitialClarificationResponse(statefulWorkingInput,
          'Roughly how much did you have, in cups, pieces or grams?'), workingInput, context);
      }
    }
    const addition = /^(?:also had|(?:also )?add|oh and|and|plus|also)\s+/i;
    const append = active ? addition.test(fragments) : /^(?:also )?add\s+/i.test(fragments);
    if (active && (!append || state.saved)) return null;
    const mealPrefix = /^(?:(?:for (?:breakfast|lunch|dinner) )?(?:i )?(?:had|ate|ordered|got|grabbed|bought)|(?:breakfast|lunch|dinner)(?: was|:)|for (?:lunch|dinner|breakfast)|my snack was|log)\s+/i;
    const mealText = fragments.replace(/^(?:today |earlier |just now |my (?=(?:breakfast|lunch|dinner) was ))/i, '').replace(append ? addition : mealPrefix, '').replace(/^(?:i )?(?:had|ate|got|ordered|grabbed) /i, '')
      .replace(/^(?:log )?(?:a |one )?single slice /i, 'one slice ')
      .replace(/^log /i, '');
    const { main, sides } = measuredSides(mealText);
    const exact = measuredItem(main, !sides.length && !append);
    const correction = !exact && !active && !sides.length ? correctedPortion(main) : null;
    const reference = exact ?? correction;
    if (!sides.length && !append && !correction && !(emoji && /\b(?:oranges?|beers?)\b/i.test(main))) {
      // Let the existing single-food paths handle plain staples and unqualified names.
      if (/\bcups? (?:of )?rice$/i.test(main)) return null;
      const measured = /(?:^|\s|\d)(?:g|grams?|oz|ounces?|cups?|c|tbsp|tsp|tablespoons?|teaspoons?|dozen|count|piece|pc|cans?|bottles?)\b/i.test(main);
      const counted = /^(?:[1-9]\d*|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen)\s/i.test(main)
        && !/\b(?:eggs?|bacon|quarter pounder|avocado)\b/i.test(main);
      const specialty = /\b(?:cfa|sbux|qpc|nanner|dunkies|whoppers?|mcmuffins?|rxbar|hash brown|bean burrito|dave'?s single|mickey ds|mcd's|in.n.out|krispy kreme|dunkin|mcnuggets?|za slice|cup o joe|kitkat|eggo|babybels?|uncrustables?|nature valley|reese'?s|kind dark chocolate|coca.cola|dr\.? pepper|crunchwraps?|maruchan|white claws?|pop[ -]?tarts?|clif bar|red bull|pb\s*&\s*j|peanut butter and jelly|cold brew|nalgene|flour tortilla)\b/i.test(main);
      const explicitMenu = (reference && isSupplementalMenuItem(reference)) || reference?.catalog_food_id?.startsWith('snack_') || reference?.sourceId?.startsWith('menu-') ||
        (reference && /^(?:WENDY'S|McDONALD'S|BURGER KING|POPEYES|KFC|SUBWAY|TACO BELL|PIZZA HUT),/i.test(reference.food_name)) ||
        (reference?.source_name?.startsWith('USDA FoodData Central SR Legacy') &&
          /\b(?:kfc|popeyes|burger king|subway|twizzlers|pizza hut|domino'?s|bk|mcchicken sandwich|standard sauce|filet[ -]o[ -]fish|fries (?:small|medium|large))\b/i.test(main));
      const namedServing = /\b(?:brazil nuts?|filet-o-fish|sausage mcmuffin|whopper with cheese|croissan'?wich|burrito supreme|plain hamburger|strips? of bacon|slices? of whole wheat bread|^grande caramel macchiato|almond joy|baby ruth|pay ?day|egg rolls?|rice krispies? treats?|chicken pot pies?|root beer|monster energy|swedish fish|kit ?kat bar|celsius|orange chicken from panda|(?:tall|grande|venti) 2% latte|large mcdonald'?s (?:french )?fries)\b/i.test(main);
      // "an orange" or "a medium sweet potato" has a USDA household portion on file. When no other single-food path
      // knows the food, that sourced portion is the answer: asking for "more detail" about a food we can look up isn't.
      const sourcedWholeFood = Boolean(reference?.source_name?.startsWith('USDA FoodData Central SR Legacy') && !isSupplementalMenuItem(reference!)
        && !detectBrands(reference!.food_name).length && !/^[A-Z][A-Za-z'.& ]+,/.test(reference!.food_name) && !messageHasRestaurantCue(main)
        && /^(?:(?:an?|one|1)\s+)?(?:(?:small|medium|large)\s+)?[a-z][a-z ]*$/i.test(main) && !detectKnownFoodEstimates(main).length);
      if (!measured && !/\b(?:kg|kilograms?|lbs?|pounds?)\b/i.test(main) && !counted && !specialty && !explicitMenu && !namedServing && !sourcedWholeFood && !/^\d+\/\d+ /.test(main)) return null;
    }
    if (!reference && (!main || !sides.length || active)) return null;
    const primary = reference ? [reference] : detectKnownFoodEstimatesWithTrustedRestaurantFallback(main, state.mealType);
    if (!primary.length) return null;
    return finalizeResponse(buildDirectFoodEstimateResponse({
      input: statefulWorkingInput, state, items: [...primary, ...sides], context,
      intent: active ? 'add_to_current_meal' : 'new_food_item',
    }), workingInput, context);
  }
  if (!dependencies.classify && !shouldUseModelIntentFirst) {
    const measured = measuredFallback();
    if (measured) return measured;
  }

  const initialClarificationQuestion = !state.pendingClarification && !state.currentMealItems.length
    ? buildInitialClarificationQuestion(workingInput.message)
    : null;
  const fallbackDecompositionItems = !dependencies.classify && !shouldUseModelIntentFirst
    ? buildFallbackDecompositionItemsForMessage(workingInput.message, state)
    : [];
  const shouldResolveByDecomposition = fallbackDecompositionItems.length > 1;
  const trustedInitialRestaurantItems = !shouldResolveByDecomposition && !shouldUseModelIntentFirst && !dependencies.classify && !state.pendingClarification && !state.currentMealItems.length
    ? detectKnownFoodEstimatesWithTrustedRestaurantFallback(workingInput.message, state.mealType)
    : [];
  if (trustedInitialRestaurantItems.some(isSourceBackedRestaurantItem)) {
    const hydratedItems = applyUserModifiersToResolvedItems(
      workingInput.message,
      await hydrateKnownEstimatesWithProviders(trustedInitialRestaurantItems, state.mealType, rawInput.message),
    );
    return finalizeResponse(buildDirectFoodEstimateResponse({
      input: workingInput,
      state,
      items: hydratedItems,
      intent: 'new_food_item',
      followUpMessage: mixedIntent.followUpMessage,
      context,
    }), workingInput, context);
  }

  if (shouldResolveByDecomposition) {
    const decompositionMealType = extractMealTypeHint(workingInput.message) ?? state.mealType;
    const lookupResult = await resolveAssistantItemsWithClarification(
      fallbackDecompositionItems,
      decompositionMealType,
      resolveItemNutrition,
      workingInput.message,
      { fallbackOnItemClarification: true, forceFoodItems: true },
    );

    if (lookupResult.clarificationQuestion) {
      return finalizeResponse(
        buildInitialClarificationResponse(workingInput, lookupResult.clarificationQuestion),
        workingInput,
        context,
      );
    }

    if (lookupResult.items.length) {
      const startsNewMealType = decompositionMealType !== state.mealType && !continuationRegex.test(normalizedWorkingMessage);
      return finalizeResponse(buildDirectFoodEstimateResponse({
        input: workingInput,
        state,
        items: lookupResult.items,
        intent: state.currentMealItems.length && !state.saved && !startsNewMealType ? 'add_to_current_meal' : 'new_food_item',
        followUpMessage: mixedIntent.followUpMessage,
        context,
      }), workingInput, context);
    }
  }

  if (initialClarificationQuestion) {
    return finalizeResponse(buildInitialClarificationResponse(workingInput, initialClarificationQuestion), workingInput, context);
  }

  const currentRepeatItems = getCurrentMealRepeatItems(workingInput.message, state);
  if (currentRepeatItems) {
    return finalizeResponse(buildDirectResponse({
      intent: 'repeat_meal',
      assistantReply: choosePhrase(workingInput.message, [
        `Using the same ${buildMealTextFromItems(currentRepeatItems)} again.`,
        `I loaded that same ${buildMealTextFromItems(currentRepeatItems)} again.`,
        `Yep, repeating ${buildMealTextFromItems(currentRepeatItems)}.`,
      ]),
      nextState: {
        ...state,
        currentMealItems: currentRepeatItems,
        currentMealText: buildMealTextFromItems(currentRepeatItems),
        confidenceScore: getConfidenceScore(currentRepeatItems),
        pendingClarification: null,
        lastAssistantQuestion: null,
        saved: false,
        sourceReusableMealId: null,
        editingMealId: null,
      },
      message: workingInput.message,
    }), workingInput, context);
  }

  if (!shouldUseModelIntentFirst && !dependencies.classify) {
    const pizzaClarificationItems = resolvePizzaClarificationEstimate(workingInput.message, state);
    if (pizzaClarificationItems.length) {
      return finalizeResponse(buildDirectFoodEstimateResponse({
        input: workingInput,
        state,
        items: pizzaClarificationItems,
        intent: 'clarification_answer',
        followUpMessage: mixedIntent.followUpMessage,
        context,
      }), workingInput, context);
    }

    if (!hasAffirmativeSaveCommand(workingInput.message) && !correctionCueRegex.test(workingInput.message) && shouldAppendToCurrentMeal(workingInput.message, state)) {
      const appendItems = shouldResolveByDecomposition ? [] : detectKnownFoodEstimatesWithTrustedRestaurantFallback(workingInput.message, state.mealType);
      if (appendItems.length) {
        const hydratedItems = await hydrateKnownEstimatesWithProviders(appendItems, state.mealType, rawInput.message);
        return finalizeResponse(buildDirectFoodEstimateResponse({
          input: workingInput,
          state,
          items: hydratedItems,
          intent: 'add_to_current_meal',
          followUpMessage: mixedIntent.followUpMessage,
          context,
        }), workingInput, context);
      }
    }

    const deterministicDialogueResponse = await buildDeterministicDialogueResponse(statefulWorkingInput, context, resolveItemNutrition, saveMeal);
    if (deterministicDialogueResponse) {
      return finalizeResponse(deterministicDialogueResponse, workingInput, context);
    }

    const canUseDirectKnownFood =
      !shouldResolveByDecomposition
      && !dependencies.classify
      && !shouldUseModelIntentFirst
      && !state.pendingClarification
      && (
        !state.currentMealItems.length
        || state.saved
        || continuationRegex.test(stripEmotionalPreface(workingInput.message).toLowerCase())
        || Boolean(extractMealTypeHint(workingInput.message))
      );
    const directKnownItems = canUseDirectKnownFood ? detectKnownFoodEstimatesWithTrustedRestaurantFallback(workingInput.message, state.mealType) : [];
    if (directKnownItems.length) {
      const hydratedItems = await hydrateKnownEstimatesWithProviders(directKnownItems, state.mealType, rawInput.message);
      return finalizeResponse(buildDirectFoodEstimateResponse({
        input: workingInput,
        state,
        items: hydratedItems,
        followUpMessage: mixedIntent.followUpMessage,
        context,
      }), workingInput, context);
    }

    if (!dependencies.classify) {
    const recommendationReply = buildRecommendationReply(workingInput, context);
    if (recommendationReply) {
      return finalizeResponse(buildDirectResponse({
        intent: 'recommendation_request',
        assistantReply: recommendationReply,
        nextState: {
          ...state,
          currentMealItems: [...state.currentMealItems],
          currentMealText: state.currentMealText ?? (state.currentMealItems.length ? buildMealTextFromItems(state.currentMealItems) : null),
          confidenceScore: state.confidenceScore ?? getConfidenceScore(state.currentMealItems),
        },
        message: workingInput.message,
        activeQuestion: workingInput.message,
      }), workingInput, context);
    }

    const adaptiveMealMutationReply = await buildAdaptiveMealMutationReply(statefulWorkingInput, resolveItemNutrition, saveMeal);
    if (adaptiveMealMutationReply) {
      return finalizeResponse(adaptiveMealMutationReply, workingInput, context);
    }

    const descriptorReply = buildMealDescriptorReply(workingInput, context);
    if (descriptorReply) {
      return finalizeResponse(descriptorReply, workingInput, context);
    }

    const macroReply = buildCurrentMealMacroReply(workingInput.message, state);
    if (macroReply) {
      return finalizeResponse(buildDirectResponse({
        intent: 'macro_question',
        assistantReply: macroReply,
        nextState: {
          ...state,
          currentMealItems: [...state.currentMealItems],
          currentMealText: state.currentMealText ?? (state.currentMealItems.length ? buildMealTextFromItems(state.currentMealItems) : null),
          confidenceScore: state.confidenceScore ?? getConfidenceScore(state.currentMealItems),
        },
        message: workingInput.message,
        activeQuestion: workingInput.message,
      }), workingInput, context);
    }

    const comparisonReply = buildComparisonReply(workingInput);
    if (comparisonReply) {
      return finalizeResponse(buildDirectResponse({
        intent: 'comparison_question',
        assistantReply: comparisonReply,
        nextState: {
          ...state,
          currentMealItems: [...state.currentMealItems],
          currentMealText: state.currentMealText ?? (state.currentMealItems.length ? buildMealTextFromItems(state.currentMealItems) : null),
          confidenceScore: state.confidenceScore ?? getConfidenceScore(state.currentMealItems),
        },
        message: workingInput.message,
        activeQuestion: workingInput.message,
      }), workingInput, context);
    }

    if (weeklySummaryRegex.test(workingInput.message.trim().toLowerCase())) {
      return finalizeResponse(buildDirectResponse({
        intent: 'nutrition_guidance',
        assistantReply: buildWeeklySummaryReply(context),
        nextState: {
          ...state,
          currentMealItems: [...state.currentMealItems],
          userCorrections: [...state.userCorrections],
          currentMealText: state.currentMealText ?? (state.currentMealItems.length ? buildMealTextFromItems(state.currentMealItems) : null),
          confidenceScore: state.confidenceScore ?? getConfidenceScore(state.currentMealItems),
        },
        message: workingInput.message,
        activeQuestion: workingInput.message,
      }), workingInput, context);
    }

    const casualReply = buildCasualReply(workingInput.message, state);
    if (casualReply) {
      const isRepairTurn = negativeFeedbackRegex.test(workingInput.message.trim().toLowerCase()) || confusionComplaintRegex.test(workingInput.message.trim().toLowerCase());
      return finalizeResponse(buildDirectResponse({
        intent: isRepairTurn
          ? 'complaint_repair'
          : greetingRegex.test(workingInput.message) && !state.currentMealItems.length ? 'greeting' : 'casual_message',
        assistantReply: casualReply,
        nextState: {
          ...state,
          currentMealItems: [...state.currentMealItems],
          userCorrections: [...state.userCorrections],
          currentMealText: state.currentMealText ?? (state.currentMealItems.length ? buildMealTextFromItems(state.currentMealItems) : null),
          confidenceScore: state.confidenceScore ?? getConfidenceScore(state.currentMealItems),
        },
        message: workingInput.message,
      }), workingInput, context);
    }

    if (repeatYesterdayRegex.test(workingInput.message.trim().toLowerCase())) {
      const yesterdayMeal = findRepeatMealEntry(context, extractMealTypeHint(workingInput.message) ?? null);
      if (yesterdayMeal) {
        const loadedItems = cloneParsedItems(yesterdayMeal.items);
        const nextState: MealAssistantState = {
          ...state,
          currentMealItems: loadedItems,
          pendingClarification: null,
          lastAssistantQuestion: null,
          saved: false,
          mealType: yesterdayMeal.mealType,
          currentMealText: cleanMealReferenceText(yesterdayMeal.rawText) || cleanMealReferenceText(yesterdayMeal.title) || buildMealTextFromItems(loadedItems),
          confidenceScore: yesterdayMeal.confidenceScore ?? getConfidenceScore(loadedItems),
          sourceReusableMealId: null,
          editingMealId: null,
        };

        return finalizeResponse(buildDirectResponse({
          intent: 'repeat_meal',
          assistantReply: choosePhrase(workingInput.message, [
            `Using yesterday's ${buildMemoryReference(yesterdayMeal)}.`,
            `I pulled in yesterday's ${buildMemoryReference(yesterdayMeal)}.`,
            `Got you, I've got yesterday's ${buildMemoryReference(yesterdayMeal)} loaded.`,
          ]),
          nextState,
          message: workingInput.message,
        }), workingInput, context);
      }
    }

    const memoryMatch = findMatchingMemoryMeal(workingInput, context);
    if (memoryMatch) {
      const loadedItems = cloneParsedItems(memoryMatch.candidate.items);
      const nextItems = memoryMatch.appendToCurrentMeal ? [...state.currentMealItems, ...loadedItems] : loadedItems;
      const nextState: MealAssistantState = {
        ...state,
        currentMealItems: nextItems,
        pendingClarification: null,
        lastAssistantQuestion: null,
        saved: false,
        mealType: memoryMatch.appendToCurrentMeal ? state.mealType : memoryMatch.candidate.mealType,
        currentMealText: memoryMatch.appendToCurrentMeal
          ? buildMealTextFromItems(nextItems)
          : cleanMealReferenceText(memoryMatch.candidate.rawText) || cleanMealReferenceText(memoryMatch.candidate.title) || buildMealTextFromItems(nextItems),
        confidenceScore: memoryMatch.appendToCurrentMeal ? getConfidenceScore(nextItems) : memoryMatch.candidate.confidenceScore ?? getConfidenceScore(nextItems),
        sourceReusableMealId: memoryMatch.appendToCurrentMeal ? null : memoryMatch.candidate.source === 'favorite' ? memoryMatch.candidate.sourceReusableMealId ?? memoryMatch.candidate.id : null,
        editingMealId: null,
      };

      return finalizeResponse(buildDirectResponse({
        intent: memoryMatch.appendToCurrentMeal ? 'add_to_current_meal' : 'repeat_meal',
        assistantReply: buildMemoryLoadReply(memoryMatch, workingInput.message),
        nextState,
        message: workingInput.message,
      }), workingInput, context);
    }

    const nutritionReply = buildNutritionGuidanceReply(workingInput, context);
    if (nutritionReply) {
      return finalizeResponse(buildDirectResponse({
        intent: 'nutrition_guidance',
        assistantReply: nutritionReply,
        nextState: {
          ...state,
          currentMealItems: [...state.currentMealItems],
          userCorrections: [...state.userCorrections],
          pendingClarification: state.pendingClarification ?? null,
          lastAssistantQuestion: state.lastAssistantQuestion ?? null,
          currentMealText: state.currentMealText ?? (state.currentMealItems.length ? buildMealTextFromItems(state.currentMealItems) : null),
          confidenceScore: state.confidenceScore ?? getConfidenceScore(state.currentMealItems),
        },
        message: workingInput.message,
        activeQuestion: workingInput.message,
      }), workingInput, context);
    }

    const recoveryReply = buildConversationRecoveryReply(workingInput, context);
    if (recoveryReply) {
      return finalizeResponse(buildDirectResponse({
        intent: 'casual_message',
        assistantReply: recoveryReply,
        nextState: {
          ...state,
          currentMealItems: [...state.currentMealItems],
          userCorrections: [...state.userCorrections],
          currentMealText: state.currentMealText ?? (state.currentMealItems.length ? buildMealTextFromItems(state.currentMealItems) : null),
          confidenceScore: state.confidenceScore ?? getConfidenceScore(state.currentMealItems),
        },
        message: workingInput.message,
        activeQuestion: workingInput.message,
      }), workingInput, context);
    }
    }
  }

  const classifierInput = {
    ...statefulWorkingInput,
    context,
  };
  let decision = dependencies.classify
    ? await classify(classifierInput)
    : await classify(classifierInput, trace);
  // The AI timed out or failed. Everything that reads a message without it gets its turn: half of that
  // was skipped before, so a side salad was 320 calories during an outage and 35 with no AI set up at all.
  if (shouldUseModelIntentFirst && trace.openaiIntent.attempted && !trace.openaiIntent.succeeded) {
    if (dependencies.model) {
      dependencies.model.down = true;
      const reread = await runMealAssistantTurn(rawInput, { ...dependencies, trace });
      trace.decisionPath = 'fallback';
      return reread;
    }
    const measured = measuredFollowUp() ?? measuredFallback();
    if (measured) return measured;
  }
  const parserItems = decision.items;
  decision = normalizeAssistantDecision(decision, workingInput);
  decision = guardAssistantDecision(decision, workingInput);
  decision = repairCollapsedMealDecision(decision, workingInput, state);
  decision = reattachParserEstimates(decision, parserItems);
  decision = mergeSplitPizzaDecision(decision, workingInput.message);
  decision = addMissingNamedToppings(decision, workingInput.message);
  decision = withoutRawNobodySaid(decision, workingInput);
  if (state.pendingClarification && decision.intent === 'new_food_item' && decision.should_lookup_nutrition) {
    decision = {
      ...decision,
      intent: 'clarification_answer',
      action: decision.action ?? 'add_food',
      should_mutate_pending_meal: true,
    };
  }
  const normalizedOperations = normalizeDecisionOperations(decision);
  const hasCompoundOperations = Boolean(decision.operations?.length)
    || normalizedOperations.length > 1
    || (
      state.currentMealItems.length > 0
      && normalizedOperations.some((operation) => (
        operation.action === 'remove_item'
        || operation.action === 'update_item_quantity'
        || operation.action === 'update_item_name'
      ))
    );
  if (hasCompoundOperations && normalizedOperations.some((operation) => isMutatingOperationAction(operation.action) || operation.should_save_meal)) {
    decision = {
      ...decision,
      intent: 'correction',
      action: normalizedOperations[0]?.action ?? decision.action,
      operations: normalizedOperations,
      should_save_meal: normalizedOperations.some((operation) => operation.should_save_meal),
      should_lookup_nutrition: normalizedOperations.some((operation) => operation.should_lookup_nutrition),
      should_mutate_pending_meal: normalizedOperations.some((operation) => isMutatingOperationAction(operation.action)),
    };
  }

  const classifiedKnownItems = detectKnownFoodEstimatesWithTrustedRestaurantFallback(workingInput.message, state.mealType);
  if (
    classifiedKnownItems.length
    && (
      hasFoodAfterConversationalLeadIn(workingInput.message)
      || decision.intent === 'new_food_item'
      || decision.intent === 'add_to_current_meal'
    )
    && (decision.should_ask_clarification || !decision.items.length || !decision.should_lookup_nutrition)
  ) {
    const hydratedItems = await hydrateKnownEstimatesWithProviders(classifiedKnownItems, state.mealType, rawInput.message);
    return finalizeResponse(buildDirectFoodEstimateResponse({
      input: workingInput,
      state,
      items: hydratedItems,
      intent: state.currentMealItems.length && !state.saved ? 'add_to_current_meal' : 'new_food_item',
      followUpMessage: mixedIntent.followUpMessage,
      context,
    }), workingInput, context);
  }

  const labeled = !state.pendingClarification && !(state.currentMealItems.length && !state.saved) ? readTrailingCalories(rawInput.message, decision) : null;
  if (labeled) {
    return finalizeResponse(buildDirectFoodEstimateResponse({ input: workingInput, state, items: [labeled], intent: 'new_food_item', context }), workingInput, context);
  }

  // "How much Hot Cheetos did you have?" when the whole message is the product: one label serving, editable on the card.
  const namedProduct = decision.should_ask_clarification && !decision.items.length && !state.pendingClarification ? catalogProductNamed(workingInput.message) : null;
  if (namedProduct) {
    return finalizeResponse(buildDirectFoodEstimateResponse({
      input: workingInput,
      state,
      items: [{ ...namedProduct, original_user_text: rawInput.message }],
      intent: state.currentMealItems.length && !state.saved ? 'add_to_current_meal' : 'new_food_item',
      followUpMessage: mixedIntent.followUpMessage,
      context,
    }), workingInput, context);
  }

  const typoNormalizedMessage = normalizeKnownFoodTypos(normalizedWorkingMessage);
  if (
    decision.should_ask_clarification
    && typoNormalizedMessage !== normalizedWorkingMessage
    && hasReviewableFoodSignal(typoNormalizedMessage)
  ) {
    const typoItems = extractFallbackItems(typoNormalizedMessage, state);
    if (typoItems.length && !shouldAskPizzaPortion(typoNormalizedMessage, typoItems)) {
      const typoLookup = await resolveAssistantItemsWithClarification(
        typoItems,
        state.mealType,
        resolveItemNutrition,
        workingInput.message,
        { forceFoodItems: true },
      );
      if (typoLookup.items.length && !typoLookup.clarificationQuestion) {
        return finalizeResponse(buildDirectFoodEstimateResponse({
          input: workingInput,
          state,
          items: typoLookup.items,
          intent: state.currentMealItems.length && !state.saved ? 'add_to_current_meal' : 'new_food_item',
          followUpMessage: mixedIntent.followUpMessage,
          context,
        }), workingInput, context);
      }
    }
  }

  let nextState: MealAssistantState = {
    ...state,
    userCorrections: [...state.userCorrections],
    currentMealItems: [...state.currentMealItems],
  };

  let resolvedItems = [...nextState.currentMealItems];
  let removedTargets: string[] = [];
  let clarificationQuestion: string | null = null;
  let saved = false;
  let suppressedClarification = false;

  if ((decision.intent === 'new_food_item' || decision.intent === 'add_to_current_meal') && shouldAskPizzaPortion(workingInput.message, decision.items)) {
    decision.should_ask_clarification = true;
    decision.clarification_question = buildPizzaPortionQuestion(workingInput.message);
    decision.should_lookup_nutrition = false;
    decision.items = [];
    clarificationQuestion = decision.clarification_question;
    nextState.pendingClarification = decision.clarification_question;
    nextState.lastAssistantQuestion = decision.clarification_question;
    nextState.saved = false;
  }

  if (decision.intent === 'start_new_meal') {
    nextState = {
      ...nextState,
      currentMealItems: [],
      pendingClarification: null,
      lastAssistantQuestion: null,
      currentMealText: null,
      confidenceScore: 0.82,
      saved: false,
      userCorrections: [],
      sourceReusableMealId: null,
      editingMealId: null,
    };
  } else if (
    (decision.intent === 'save_meal' || decision.should_save_meal) &&
    !hasCompoundOperations &&
    !(decision.items.length && decision.should_lookup_nutrition)
  ) {
    const activePendingMeal = getActivePendingMeal(nextState);
    const saveItems = activePendingMeal?.items.length ? activePendingMeal.items : nextState.currentMealItems;
    if (nextState.pendingMeal?.status === 'saved') {
      saved = false;
    } else if (saveItems.length) {
      const saveAttempt = await attemptPendingMealSave({ state: nextState, items: saveItems, saveMeal });
      nextState = saveAttempt.nextState;
      nextState.pendingClarification = null;
      nextState.lastAssistantQuestion = null;
      saved = saveAttempt.saved;
      if (!saveAttempt.saved) {
        (decision as MealAssistantModelOutput & { compound_reply?: string }).compound_reply = saveAttempt.assistantReply;
      }
    }
  } else if (hasCompoundOperations) {
    const applied = await applyDecisionOperations({
      operations: normalizedOperations,
      state: nextState,
      message: workingInput.message,
      resolveItemNutrition,
    });

    if (applied.mutated) {
      nextState.currentMealItems = applied.nextItems;
      nextState.currentMealText = buildMealTextFromItems(nextState.currentMealItems);
      nextState.pendingClarification = null;
      nextState.lastAssistantQuestion = null;
      nextState.saved = false;
      nextState.confidenceScore = getConfidenceScore(nextState.currentMealItems);
      resolvedItems = applied.resolvedItems.length ? applied.resolvedItems : nextState.currentMealItems;
      removedTargets = applied.removedTargets;
      if (normalizedOperations.every((operation) => operation.action === 'update_item_quantity')) {
        decision.intent = 'quantity_change';
      } else if (decision.intent === 'new_food_item') {
        decision.intent = 'correction';
      }
      if (decision.intent === 'quantity_change' && normalizedOperations.length > 1) {
        decision.intent = 'correction';
      }
      (decision as MealAssistantModelOutput & { compound_reply?: string }).compound_reply = buildCompoundOperationReply({
        summaryParts: applied.summaryParts,
        nextItems: nextState.currentMealItems,
        saved: false,
        previousReply: state.lastAssistantReply,
      });
    }

    if (applied.shouldSaveMeal && nextState.currentMealItems.length) {
      const saveAttempt = await attemptPendingMealSave({ state: nextState, items: nextState.currentMealItems, saveMeal });
      nextState = saveAttempt.nextState;
      nextState.pendingClarification = null;
      nextState.lastAssistantQuestion = null;
      saved = saveAttempt.saved;
      (decision as MealAssistantModelOutput & { compound_reply?: string }).compound_reply = buildCompoundOperationReply({
        summaryParts: applied.summaryParts,
        nextItems: nextState.currentMealItems,
        saved: saveAttempt.saved,
        previousReply: state.lastAssistantReply,
      });
      if (!saveAttempt.saved) {
        (decision as MealAssistantModelOutput & { compound_reply?: string }).compound_reply = saveAttempt.assistantReply;
      }
    }
  } else if (decision.should_ask_clarification && decision.clarification_question && decision.clarification_question !== state.lastAssistantQuestion) {
    const clarificationDetails = buildClarificationDetails(workingInput.message, decision.clarification_question, state.pendingClarificationDetails);
    clarificationQuestion = buildClarificationQuestionFromDetails(clarificationDetails);
    nextState.pendingClarification = decision.clarification_question;
    nextState.pendingClarificationDetails = clarificationDetails;
    nextState.pendingClarification = clarificationQuestion;
    nextState.lastAssistantQuestion = clarificationQuestion;
    nextState.saved = false;
    if (isFoodReplacementClarification(workingInput.message, nextState)) {
      nextState.currentMealItems = [];
      nextState.currentMealText = null;
      nextState.confidenceScore = 0.82;
      resolvedItems = [];
    }
  } else if (decision.should_ask_clarification && decision.clarification_question === state.lastAssistantQuestion) {
    suppressedClarification = true;
    nextState.pendingClarification = state.pendingClarification;
    nextState.lastAssistantQuestion = state.lastAssistantQuestion;
    nextState.saved = false;
  } else if (decision.intent === 'remove_item' || decision.action === 'remove_item') {
    const removalResult = applyRemovedItems(nextState.currentMealItems, decision.items);
    nextState.currentMealItems = removalResult.nextItems;
    nextState.currentMealText = buildMealTextFromItems(nextState.currentMealItems);
    nextState.pendingClarification = null;
    nextState.lastAssistantQuestion = null;
    nextState.saved = false;
    nextState.confidenceScore = getConfidenceScore(nextState.currentMealItems);
    resolvedItems = nextState.currentMealItems;
    removedTargets = removalResult.removedTargets;
  } else if (decision.items.length) {
    const shouldResetForNewMeal = decision.intent === 'new_food_item' && (!state.currentMealItems.length || state.saved);
    if (shouldResetForNewMeal) {
      nextState.currentMealItems = [];
      nextState.currentMealText = null;
      nextState.userCorrections = [];
      nextState.sourceReusableMealId = null;
      nextState.editingMealId = null;
    }

    if (decision.intent === 'quantity_change' && state.currentMealItems.length) {
      const updateItem = decision.items[0];
      const targetIndex = resolveDecisionTargetIndex(decision, nextState, input.message);
      const nextQuantity = updateItem.quantity;
      if (targetIndex >= 0) {
        const target = nextState.currentMealItems[targetIndex];
        const updatedItems = scaleParsedItems([target], nextQuantity);
        const updatedItem = updatedItems[0] ?? target;
        nextState.currentMealItems = nextState.currentMealItems.map((item, index) => (
          index === targetIndex
            ? {
                ...updatedItem,
                unit: updateItem.unit ?? updatedItem.unit,
              }
            : item
        ));
      }
      nextState.userCorrections.push(input.message);
      nextState.pendingClarification = null;
      nextState.lastAssistantQuestion = null;
      nextState.saved = false;
      nextState.currentMealText = buildMealTextFromItems(nextState.currentMealItems);
      nextState.confidenceScore = getConfidenceScore(nextState.currentMealItems);
      resolvedItems = nextState.currentMealItems;
    } else {
      const lookupResult = shouldLookupNutritionForDecision(decision, workingInput.message)
        ? await resolveAssistantItemsWithClarification(
          decision.items,
          nextState.mealType,
          resolveItemNutrition,
          workingInput.message,
          { preferTrustedPackagedMatches: !dependencies.resolveItemNutrition },
        )
        : { items: [], clarificationQuestion: null };
      const lookedUpItems = lookupResult.items;

      if (lookupResult.clarificationQuestion) {
        clarificationQuestion = lookupResult.clarificationQuestion;
        nextState.pendingClarification = lookupResult.clarificationQuestion;
        nextState.lastAssistantQuestion = lookupResult.clarificationQuestion;
        nextState.saved = false;
        nextState.currentMealItems = [];
        nextState.currentMealText = null;
        nextState.confidenceScore = 0.82;
        resolvedItems = [];
      } else if (decision.intent === 'correction' || decision.intent === 'clarification_answer') {
        nextState.userCorrections.push(input.message);
        if (lookedUpItems.length) {
          nextState.currentMealItems = lookedUpItems;
        }
      } else if (decision.intent === 'new_food_item') {
        // "Large fries" after "big mac and fries" sizes the fries. The Big Mac stays.
        const logged = state.saved ? [] : nextState.currentMealItems;
        const sized = logged.length > 1 ? rowWithNewDetail(lookedUpItems, logged, state, input.typedMessage ?? input.message) : -1;
        nextState.currentMealItems = sized >= 0 ? logged.map((item, index) => (index === sized ? lookedUpItems[0]! : item)) : lookedUpItems;
        if (sized >= 0) decision.intent = 'correction';
      } else if (decision.intent === 'add_to_current_meal') {
        const logged = nextState.currentMealItems;
        const dishIndex = dishWhosePartsAreListed(lookedUpItems, logged, new Set(logged), input.message);
        const refined = dishIndex < 0 ? rowWithNewDetail(lookedUpItems, logged, state, input.typedMessage ?? input.message) : -1;
        nextState.currentMealItems = dishIndex >= 0 ? [...lookedUpItems]
          : refined >= 0 ? logged.map((item, index) => (index === refined ? lookedUpItems[0]! : item))
            : [...logged, ...lookedUpItems];
        if (refined >= 0) decision.intent = 'correction';
      } else {
        nextState.currentMealItems = lookedUpItems.length ? lookedUpItems : nextState.currentMealItems;
      }

      if (!lookupResult.clarificationQuestion) {
        nextState.pendingClarification = null;
        nextState.lastAssistantQuestion = null;
        nextState.saved = false;
        nextState.currentMealText = buildMealTextFromItems(nextState.currentMealItems);
        nextState.confidenceScore = getConfidenceScore(nextState.currentMealItems);
        resolvedItems = decision.intent === 'add_to_current_meal' && lookedUpItems.length ? lookedUpItems : nextState.currentMealItems;
      }
    }
  }

  const mealItems = withServingMetadataForItems(suppressNearDuplicateResolvedItems(nextState.currentMealItems, workingInput.message));
  nextState = {
    ...nextState,
    currentMealItems: mealItems,
    currentMealText: mealItems.length ? buildMealTextFromItems(mealItems) : null,
    confidenceScore: getConfidenceScore(mealItems),
  };
  if (mealItems.length && !saved && !clarificationQuestion) {
    const shouldReplacePendingMeal = decision.intent === 'new_food_item' && !getActivePendingMeal(state);
    nextState = createReadyPendingMeal({
      state: nextState,
      items: mealItems,
      rawText: shouldReplacePendingMeal ? workingInput.message : nextState.currentMealText ?? workingInput.message,
      mealType: nextState.mealType,
      replace: shouldReplacePendingMeal,
    });
  }
  if (!nextState.pendingClarification) {
    nextState.pendingClarificationDetails = null;
  }
  const totals = sumTotals(mealItems);
  const compoundReply = (decision as MealAssistantModelOutput & { compound_reply?: string }).compound_reply ?? null;
  const reviewCopyIntent = decision.intent === 'new_food_item'
    || decision.intent === 'add_to_current_meal'
    || decision.intent === 'clarification_answer'
    || decision.intent === 'correction'
    || decision.intent === 'quantity_change'
    || decision.intent === 'remove_item';
  const pendingReviewReply = reviewCopyIntent && mealItems.length && !saved && !clarificationQuestion
    ? buildPendingReviewReply(nextState)
    : null;
  const pendingReviewAssistantReply = pendingReviewReply && decision.intent === 'add_to_current_meal' && resolvedItems.length
    ? `Added ${resolvedItems.map((item) => formatParsedItemLabel(item)).join(' and ')}. ${pendingReviewReply}`
    : pendingReviewReply;
  const primaryReply = validateAssistantReply({
    message: workingInput.message,
    assistantReply: compoundReply || pendingReviewAssistantReply || buildReplyFromItems({
      intent: decision.intent,
      decisionReply: suppressedClarification
        ? 'Got it, I’m checking that again.'
        : decision.assistant_reply || buildFallbackReply(workingInput.message, state, context),
      resolvedItems: resolvedItems.length ? resolvedItems : mealItems,
      removedTargets,
      saved,
      clarificationQuestion,
      mealAlreadySaved: state.saved,
      message: workingInput.message,
    }),
    intent: decision.intent,
    state: {
      ...nextState,
      currentMealItems: mealItems,
    },
    context,
  });

  const followUpReply = mixedIntent.followUpMessage
    ? validateAssistantReply({
        message: mixedIntent.followUpMessage,
        assistantReply:
          buildCurrentMealMacroReply(mixedIntent.followUpMessage, {
            ...nextState,
            currentMealItems: mealItems,
          }) ||
          buildNutritionGuidanceReply(
            {
              ...workingInput,
              message: mixedIntent.followUpMessage,
              state: {
                ...nextState,
                currentMealItems: mealItems,
              },
            },
            context,
          ) ||
          buildRecommendationReply(
            {
              ...workingInput,
              message: mixedIntent.followUpMessage,
              state: {
                ...nextState,
                currentMealItems: mealItems,
              },
            },
            context,
          ) ||
          buildComparisonReply({
            ...workingInput,
            message: mixedIntent.followUpMessage,
            state: {
              ...nextState,
              currentMealItems: mealItems,
            },
          }) ||
          '',
        intent: /recommend|idea|suggest|something/.test(mixedIntent.followUpMessage.toLowerCase())
          ? 'recommendation_request'
          : followUpMacroRegex.test(mixedIntent.followUpMessage.toLowerCase()) || /\b(?:carbs?|fat|protein|calories?)\b/i.test(mixedIntent.followUpMessage)
            ? 'macro_question'
            : comparisonRegex.test(mixedIntent.followUpMessage.toLowerCase())
              ? 'comparison_question'
              : 'nutrition_guidance',
        state: {
          ...nextState,
          currentMealItems: mealItems,
        },
        context,
      })
    : null;

  const draftAssistantReply = postProcessAssistantReply(
    [primaryReply, followUpReply].filter(Boolean).join(' '),
    {
      ...nextState,
      currentMealItems: mealItems,
    },
    workingInput.message,
  );
  // The review already contains the exact quantities and source summary.
  const routineReview = !dependencies.generateAssistantReply && !saved && !clarificationQuestion
    && !mixedIntent.followUpMessage && mealItems.length > 0
    && ['new_food_item', 'add_to_current_meal', 'quantity_change', 'correction'].includes(decision.intent)
    && !workingInput.message.includes('?') && Boolean(draftAssistantReply);
  const generatedAssistantReply = routineReview ? null : await generateAssistantReply({
    input: workingInput,
    decision,
    draftReply: draftAssistantReply,
    nextState,
    mealItems,
    context,
    saved,
    clarificationQuestion,
    removedTargets,
  });
  const assistantReply = generatedAssistantReply
    ? postProcessAssistantReply(generatedAssistantReply, { ...nextState, currentMealItems: mealItems }, workingInput.message)
    : draftAssistantReply;

  nextState = updateConversationState(nextState, {
    intent: decision.intent,
    message: input.message,
    activeQuestion: clarificationQuestion ?? mixedIntent.followUpMessage ?? null,
  });

  return finalizeResponse({
    ...decision,
    assistant_reply: assistantReply,
    should_ask_clarification: Boolean(clarificationQuestion),
    clarification_question: clarificationQuestion,
    meal: {
      items: mealItems,
      totals,
      confidence_score: nextState.confidenceScore,
    },
    next_state: {
      ...nextState,
      currentMealItems: mealItems,
      currentMealText: mealItems.length ? nextState.currentMealText ?? buildMealTextFromItems(mealItems) : null,
      confidenceScore: nextState.confidenceScore,
      pendingClarification: suppressedClarification ? nextState.pendingClarification : clarificationQuestion,
      lastAssistantQuestion: suppressedClarification ? nextState.lastAssistantQuestion : clarificationQuestion,
      saved,
      lastAssistantReply: assistantReply,
    },
  }, workingInput, context);
}

export type { MealAssistantDependencies, MealAssistantRunInput };
