import type { MealAssistantState } from '@/lib/ai/mealAssistantSchema';
import { rowCalled } from '@/lib/ai/shortFollowUp';

/**
 * Follow-ups to a meal under review, said the way people text them, rewritten to the commands the
 * assistant already understands. Only changes the wording, never the food:
 * - "oh i forgot 93g blueberries", "i also had 52g cucumber" -> "add 93g blueberries"
 * - "scratch the red bell pepper", "take off the fries" -> "remove red bell pepper"
 * - "actually swap that for 33g dried figs" (one food logged) -> "swap <that food> for 33g dried figs"
 * Count-only edits ("one more same thing", "just two") are read by parseCountOnlyCorrection.
 */
const lead = String.raw`^(?:(?:oh|oops|wait|ah|and|btw|also|ok|okay|actually|sorry|nvm)[\s,]+)*`;
const tail = /\s+(?:pls|please|lol|too|as well|actually|btw|sorry)$/;

const fatNames: Record<number, string> = { 0: 'nonfat' };

function tidy(text: string) {
  let out = text.trim().replace(/[.!]+$/, '');
  while (tail.test(out)) out = out.replace(tail, '');
  return out.trim();
}

const places: Record<string, number> = { first: 0, second: 1, third: 2, fourth: 3 };
const amountText = String.raw`(?:\d+(?:\.\d+)?(?:\s+\d+/\d+)?|\d+/\d+|an?|half(?: an?)?|one|two|three|four|five|six|seven|eight|nine|ten)`;
const unitText = String.raw`(?:slices?|pieces?|strips?|cups?|oz|ounces?|g|grams?|scoops?|tbsps?|tsps?|glass(?:es)?|cans?|bottles?)`;
const meats = 'chicken|beef|steak|pork|turkey|shrimp|fish|carnitas|barbacoa|bean|veggie|tofu|sausage|ham|tuna';

/** A follow-up that takes off or resizes exactly one food on the card, as the command for it. */
function aboutOneRow(text: string, state: Pick<MealAssistantState, 'currentMealItems' | 'previousUserMessage'>): string | null {
  const rows = state.currentMealItems;
  const said = text.replace(new RegExp(lead), '').replace(/[.!]+$/, '').replace(/,?\s+actually$/, '');
  const name = (index: number) => rows[index]!.food_name.toLowerCase();

  const placed = said.match(/^(?:remove|delete|take off|take out|drop|scratch|minus|no|forget)\s+(?:the\s+)?(first|second|third|fourth|last)(?:\s+(?:one|item|food|thing))?$/)?.[1];
  if (placed) {
    const index = placed === 'last' ? rows.length - 1 : places[placed]!;
    return rows[index] && rows.filter((row) => row.food_name === rows[index]!.food_name).length === 1 ? `remove ${name(index)}` : null;
  }
  if (rows.length > 1) {
    const gone = said.match(/^(?:minus|forget(?: about)?|leave off|leave out|scrap|ditch|lose|without|no|never had|(?:i )?(?:did ?n'?t|didnt) (?:have|eat|drink))\s+(?:the\s+|any\s+|my\s+)?([a-z][a-z -]{1,30}?)(?:,\s*(?:just\s+)?(?:an?\s+)?([a-z][a-z ]{2,30}))?$/)
      ?? said.match(/^(?:the\s+)?([a-z][a-z -]{1,30}?)\s+(?:was ?n'?t|was not|isn'?t|is not)\s+(?:mine|for me)$/);
    const index = gone ? rowCalled(rows, gone[1]!) : null;
    if (gone && index !== null && !gone[2]) return `remove ${name(index)}`;
    if (gone && index !== null && /^(?:remove|delete|take|keep|leave|it|that|the|and|but|only|i)\b/.test(gone[2]!) === false) return `swap ${name(index)} for ${gone[2]}`;
    // "2 apples" with an apple and a banana on the card is the new count of apples.
    const recounted = said.match(new RegExp(`^(${amountText}(?:\\s*${unitText})?)\\s+(?:of\\s+)?(?:the\\s+)?([a-z][a-z ]*?)(?:,?\\s+same\\s+.+)?$`));
    const row = recounted && !/^(?:and|also|plus)\b/.test(text) ? rowCalled(rows, recounted[2]!) : null;
    if (recounted && row !== null) return `make the ${name(row)} ${recounted[1]}`;
  }
  // "It was a tsp not a tbsp" fixes the one food measured in tablespoons.
  const units = said.match(/^(?:it was |that was |meant )?(?:an?\s+)?(tsp|teaspoon|tbsp|tablespoon|cup|oz|ounce|g|gram)s?,?\s+not\s+(?:an?\s+)?(tsp|teaspoon|tbsp|tablespoon|cup|oz|ounce|g|gram)s?$/);
  if (units) {
    const short = (unit: string) => ({ teaspoon: 'tsp', tablespoon: 'tbsp', ounce: 'oz', gram: 'g' })[unit] ?? unit;
    const measured = rows.map((row, index) => ({ row, index })).filter(({ row }) => short(row.unit.toLowerCase().replace(/s$/, '')) === short(units[2]!));
    return measured.length === 1 ? `make the ${name(measured[0]!.index)} ${measured[0]!.row.quantity} ${short(units[1]!)}` : null;
  }
  if (rows.length !== 1) return null;
  const only = rows[0]!;
  const dozen = said.match(/^(?:make (?:it|that) |change (?:it |that )?to |it was |i had )?(half )?(?:a )?dozen$/);
  if (dozen) return `make it ${dozen[1] ? 6 : 12}`;
  const fewer = said.match(/^(?:minus|subtract|take away) (\d{1,2}|one|two|three|four|five)$/)?.[1];
  if (fewer) return `${fewer} less`;
  if (/^(?:fl oz|fluid ounces?)$/i.test(only.unit) && /^(?:make (?:it|that) |it was )?an? pint$/.test(said)) return `make the ${name(0)} 16 fl oz`;
  if (/^(?:i )?(?:actually )?(?:(?:had |ate |it was )?twice (?:as much|that|the amount)|(?:had|ate) double that)$/.test(said)) return `make the ${name(0)} ${only.quantity * 2}${/^(?:serving|item|piece)s?$/.test(only.unit) ? '' : ` ${only.unit}`}`;
  const measured = said.match(new RegExp(`^(?:it was |more like |about |actually )*(?:(?:an? )?(?:full|whole) (cup|scoop|can|bottle|glass)|(\\d+(?:\\.\\d+)?)\\s*(g|grams?|oz|ounces?|cups?))$`));
  // Only a row that already has a measure can be scaled. A serving is looked up again at the new weight.
  if (measured && /^(?:g|grams?|oz|ounces?|fl oz|ml|cups?|tbsps?|tsps?)$/i.test(only.unit)) {
    const drink = /^(?:fl oz|fluid ounces?|ml)$/i.test(only.unit) && /^(?:oz|ounces?)$/.test(measured[3] ?? '');
    return `make the ${name(0)} ${measured[1] ? `1 ${measured[1]}` : `${measured[2]} ${drink ? 'fl oz' : measured[3]}`}`;
  }
  // "Sandwich 450 cals", then "it was 540".
  const calories = said.match(/^(?:it was |more like |make it )(\d{2,4})$/)?.[1];
  if (calories && Number(calories) >= 50 && /\d\s*k?cal/i.test(state.previousUserMessage ?? '')) return `${calories} calories`;
  // One double is a different burger, not two of them.
  const stacked = said.match(/^(?:it was |make it |make that )(?:an? )?(double|triple)$/)?.[1];
  if (stacked && only.quantity === 1 && /\b(?:burger|cheeseburger|hamburger|quarter pounder|whopper|big mac)\b/i.test(only.food_name) && !/\b(?:double|triple)\b/i.test(only.food_name)) {
    return `swap ${name(0)} for ${name(0).replace(/^((?:mcdonald's|burger king|wendy's|five guys)\s+)?/, `$1${stacked} `)}`;
  }
  // "Beef burrito", then "chicken".
  const filling = said.match(new RegExp(`^(?:it was )?(${meats})$`))?.[1];
  const dish = name(0).match(new RegExp(`^(?:fried |grilled |crispy )?(${meats}) (burritos?|tacos?|bowls?|sandwich(?:es)?|quesadillas?|wraps?|enchiladas?|fajitas?|nachos)$`));
  if (filling && dish && dish[1] !== filling) return `swap ${name(0)} for ${only.quantity === 1 ? '' : `${only.quantity} `}${filling} ${dish[2]}`;
  return null;
}

export function canonicalFollowUp(message: string, state: Pick<MealAssistantState, 'currentMealItems' | 'saved' | 'pendingClarification' | 'activeQuestion' | 'previousUserMessage'>): string {
  if (!state.currentMealItems.length || state.saved || state.pendingClarification) return message;
  const text = message.toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ').trim();
  // "6 oz" answers the question that "more chicken" got.
  const asked = state.activeQuestion?.match(/^How much (.+) was it in total\?$/)?.[1];
  if (asked && /^(?:about |like |maybe |around )*(?:\d|an?\b|half\b|one\b|two\b|three\b|four\b|five\b|six\b)[\w\s./]{0,20}$/.test(text)) return `make the ${asked} ${tidy(text.replace(/^(?:(?:about|like|maybe|around) )+/, ''))}`;
  const oneRow = aboutOneRow(text, state);
  if (oneRow) return oneRow;
  const added = text.match(new RegExp(`${lead}(?:i\\s+)?(?:(?:also|forgot(?:\\s+to\\s+(?:add|log|mention))?)\\s+(?:had|ate|drank|got)?|forgot(?:\\s+to\\s+(?:add|log|mention))?)\\s*(?:the\\s+|about\\s+(?:the\\s+)?)?(.+)$`));
  if (added && /\d|\b(?:a|an|one|two|three|some|half)\b/.test(added[1]!) && !/^(?:one more|another|a second)\b/.test(added[1]!)) return `add ${tidy(added[1]!.replace(/^add\s+/, ''))}`;
  const removed = text.match(new RegExp(`${lead}(?:scratch|take off|take out|get rid of|nix|ditch|toss|cross off|cut)\\s+(?:the\\s+)?(.+)$`));
  // "Cut the rice in half" is a smaller portion, not no rice.
  if (removed && !/\b(?:in|by) (?:half|a third|thirds|a quarter|quarters)\b|\bdown\b/.test(removed[1]!)) return `remove ${tidy(removed[1]!)}`;
  const swapped = text.match(new RegExp(`${lead}(?:swap|switch|change|replace)\\s+(?:that|it|this)(?:\\s+out)?\\s+(?:for|with)\\s+(.+)$`));
  if (swapped && state.currentMealItems.length === 1) {
    const name = state.currentMealItems[0]!.food_name.toLowerCase();
    return `swap ${name} for ${tidy(swapped[1]!)}`;
  }
  // "2%" after milk says which milk. Read as a number, it turned one cup into two.
  const fatShare = text.match(new RegExp(`${lead}(?:it\\s+was\\s+|it's\\s+|the\\s+)?(\\d{1,2}(?:\\.\\d)?)\\s*(?:%|percent)(?:\\s+(?:milk|yogurt|one|kind|fat))?[.!]*$`));
  if (fatShare) {
    const dairy = state.currentMealItems.filter((item) => /\b(?:milk|yogurt|cottage cheese)\b/i.test(item.food_name));
    const kind = dairy.length === 1 && dairy[0]!.food_name.match(/\b(?:milk|(?:greek )?yogurt|cottage cheese)\b/i)?.[0];
    if (kind) return `swap ${dairy[0]!.food_name.toLowerCase()} for ${fatNames[Number(fatShare[1])] ?? `${fatShare[1]}%`} ${kind.toLowerCase()}`;
  }
  // "Less rice, like half a cup" gives the rice a new amount.
  const resized = text.match(new RegExp(`${lead}(?:less|more|fewer)\\s+([a-z][a-z ]*?)\\s*(?:,|-|\\b(?=(?:like|about|maybe|only|just)\\b))\\s*(?:(?:like|about|maybe|only|just|more like|probably)\\s+)*((?:\\d|an?\\b|half\\b|one\\b|two\\b|three\\b|four\\b).*)$`));
  if (resized && state.currentMealItems.filter((item) => item.food_name.toLowerCase().includes(resized[1]!.trim().replace(/s$/, ''))).length === 1) return `make the ${resized[1]!.trim()} ${resized[2]!.replace(/[.!]+$/, '')}`;
  // "And make it 2 toast" changes the toast on the card. The "and" doesn't add a food.
  return message.replace(/^\s*(?:and|oh|also|then|ok|okay)\s+(?:and\s+)?(?=(?:make|change)\s+(?:it|that|the)\b)/i, '');
}
