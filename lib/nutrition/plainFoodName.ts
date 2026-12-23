import type { MealAssistantResponse } from '@/lib/ai/mealAssistantSchema';

/**
 * USDA and the model name foods as a database index: "Egg, Whole, Cooked, Scrambled", "Toast, Whole Wheat",
 * "Chicken, Thigh, Baked, Skin Not Eaten". People read "Scrambled egg", "Whole wheat toast",
 * "Baked chicken thigh, skin not eaten". The source row's own name stays in the notes.
 */

// Words USDA adds that say nothing a person would ("Milk, skim, fluid", "Tuna, ..., drained solids").
const NOISE = /^(?:whole|fluid|nfs|ns as to .+|drained solids|prepared with tap water|bottle|can|bag|regular)$/i;
// A cut or form of the head food reads after it: "chicken breast", "salmon fillet", "beef sirloin steak".
const CUTS = new Set(['breast', 'thigh', 'drumstick', 'wing', 'wings', 'leg', 'fillet', 'filet', 'loin', 'tenderloin', 'sirloin', 'steak', 'chop', 'patty', 'strips', 'tenders']);
// USDA files some foods under their kind ("Fish, salmon"): the food itself is the name.
const KIND_HEADS = new Set(['fish', 'shellfish']);
const COOKING = /^(?:scrambled|fried|boiled|hard[- ]boiled|poached|grilled|baked|roasted|steamed|broiled|pan[- ]seared|sauteed|toasted|air[- ]popped)$/i;
const STATE = /^(?:cooked|raw|plain|frozen|fresh|dried|canned|scrambled|fried|boiled|hard[- ]boiled|poached|grilled|baked|roasted|steamed|broiled|pan[- ]seared|sauteed|toasted|air[- ]popped)$/i;
// Nobody says "raw lettuce", and "raw eggs" for "2 eggs" reads like a mistake. Meat and grains keep the word: it changes the number.
const RAW_SAYS_NOTHING = /^(?:eggs?|lettuce|tomato(?:es)?|cucumbers?|bananas?|apples?|oranges?|grapes?|strawberr(?:y|ies)|blueberr(?:y|ies)|raspberr(?:y|ies)|blackberr(?:y|ies)|watermelon|cantaloupe|honeydew|melon|mango(?:es)?|pineapple|peach(?:es)?|pears?|plums?|kiwi|cherr(?:y|ies)|avocados?|celery|radish(?:es)?|arugula|lemons?|limes?|clementines?|grapefruit)$/i;
const PROPER = new Map([['greek', 'Greek'], ['swiss', 'Swiss'], ['american', 'American'], ['italian', 'Italian'], ['french', 'French'], ['thai', 'Thai'], ['mexican', 'Mexican']]);

function wordsOf(part: string) {
  return part.trim().split(/\s+/).filter(Boolean);
}

/** A qualifier that reads after the food: a phrase, or anything that says how it was made or eaten. */
function trailing(part: string) {
  return wordsOf(part).length >= 3
    || /^(?:with|without|in|on|made|from|prepared|no|not|skin|coated|canned|packed|fat|lean|from)\b/i.test(part)
    || /\b(?:added|eaten|removed)\b/i.test(part);
}

function sentenceCase(text: string) {
  const words = text.split(' ').map((word) => {
    const lower = word.toLowerCase();
    return PROPER.get(lower.replace(/[^a-z]/g, '')) ? word.replace(/[a-z]+/i, PROPER.get(lower.replace(/[^a-z]/g, ''))!) : lower;
  });
  const joined = words.join(' ');
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

export function plainFoodName(name: string): string {
  if (!name.includes(',') || /['’]/.test(name)) return name;
  const text = name.replace(/\p{Extended_Pictographic}|\uFE0F/gu, '').trim();
  let parts = text.split(/\s*,\s*/).filter(Boolean)
    // "Cheese, Mexican, blend": "blend" belongs to the word before it.
    .reduce<string[]>((joined, part) => {
      if (joined.length > 1 && /^(?:blend|style|type)$/i.test(part)) joined[joined.length - 1] += ` ${part}`;
      else joined.push(part);
      return joined;
    }, []);
  // "Chipotle burrito with chicken, rice, cheese" is a list of what's inside, already in reading order.
  if (/\swith\s/i.test(parts[0] ?? '')) return text;
  if (parts.length < 2 || parts.some((part) => /[()]/.test(part) && !/%/.test(part))) return text;
  if (KIND_HEADS.has(parts[0]!.toLowerCase()) && parts.length > 1 && !trailing(parts[1]!) && !STATE.test(parts[1]!.trim())) parts = parts.slice(1);
  const head = parts[0]!;
  // "reduced fat (2%)", "fat free (skim)": people say "2%" and "skim".
  const rest = parts.slice(1).filter((part) => !NOISE.test(part.trim()) && !(/^raw$/i.test(part.trim()) && RAW_SAYS_NOTHING.test(head.trim())))
    .map((part) => part.replace(/^.*\((\d+(?:\.\d+)?%|skim)\)\s*$/i, '$1'));
  // "Egg, white, raw" is egg white. "White egg" is a shell color.
  const eggPart = (part: string) => /^eggs?$/i.test(head) && /^(?:whites?|yolks?)(?: only)?$/i.test(part.trim());
  const cuts = rest.filter((part) => !trailing(part) && (eggPart(part) || wordsOf(part).every((word) => CUTS.has(word.toLowerCase()))));
  const after = rest.filter((part) => trailing(part));
  let before = rest.filter((part) => !cuts.includes(part) && !after.includes(part));
  // "Cooked, Scrambled": the method already says cooked.
  if (before.some((part) => COOKING.test(part.trim()))) before = before.filter((part) => !/^cooked$/i.test(part.trim()));
  // "Yogurt, Greek, nonfat milk, plain": the milk is the yogurt's, not a second food.
  if (!/\bmilk\b/i.test(head)) before = before.map((part) => part.replace(/^(\S+)\s+milk$/i, '$1'));
  // A state reads first: "Cooked penne pasta", not "Penne cooked pasta".
  const ordered = [...before].reverse().sort((a, b) => Number(STATE.test(b.trim())) - Number(STATE.test(a.trim())));
  const core = [...ordered, head, ...[...cuts].reverse()].join(' ');
  return sentenceCase([core, ...after].join(', '));
}

type Named = { food_name: string; source_type?: string | null; brand?: string | null; catalog_food_id?: string | null };

function plainable(item: Named) {
  return (item.source_type === 'GENERIC_REFERENCE' || item.source_type === 'AI_ESTIMATE') && !item.brand && !item.catalog_food_id;
}

/** The name a reply should use in the middle of a sentence, before the response is finalized. */
export function spokenName(item: Named) {
  const plain = plainable(item) ? plainFoodName(item.food_name) : item.food_name;
  return plain === item.food_name || PROPER.has(plain.split(' ')[0]!.toLowerCase()) ? plain : plain.charAt(0).toLowerCase() + plain.slice(1);
}

function rename<T extends Named>(items: T[] | null | undefined, renamed: Map<string, string>): T[] | null | undefined {
  if (!items) return items;
  return items.map((item) => {
    if (!plainable(item)) return item;
    const plain = plainFoodName(item.food_name);
    if (plain === item.food_name) return item;
    renamed.set(item.food_name, plain);
    return { ...item, food_name: plain };
  });
}

/** Every copy of the items, and the reply that quotes them, with plain names. */
export function plainNamesInResponse<T extends MealAssistantResponse>(response: T): T {
  const renamed = new Map<string, string>();
  const items = rename(response.meal?.items, renamed);
  const current = rename(response.next_state?.currentMealItems, renamed);
  const pending = response.next_state?.pendingMeal ? rename(response.next_state.pendingMeal.items, renamed) : null;
  if (!renamed.size) return response;
  let reply = response.assistant_reply ?? '';
  // Longest first, so "Egg, Whole, Cooked, Scrambled" is not cut by "Egg, Whole, Cooked".
  for (const [from, to] of [...renamed.entries()].sort((a, b) => b[0].length - a[0].length)) {
    reply = reply.split(from).reduce((text, piece) => {
      // Mid-sentence it reads "1.5 cups of cooked spaghetti"; a sentence still starts with a capital.
      const startsSentence = !text.trim() || /[.!?:]\s*$/.test(text);
      const keepCapital = startsSentence || PROPER.has(to.split(' ')[0]!.toLowerCase());
      return text + (keepCapital ? to : to.charAt(0).toLowerCase() + to.slice(1)) + piece;
    });
  }
  return {
    ...response,
    assistant_reply: reply,
    meal: response.meal ? { ...response.meal, items: items ?? response.meal.items } : response.meal,
    next_state: {
      ...response.next_state,
      currentMealItems: current ?? response.next_state.currentMealItems,
      lastAssistantReply: response.next_state.lastAssistantReply === response.assistant_reply ? reply : response.next_state.lastAssistantReply,
      ...(response.next_state.pendingMeal && pending ? { pendingMeal: { ...response.next_state.pendingMeal, items: pending } } : {}),
    },
  };
}
