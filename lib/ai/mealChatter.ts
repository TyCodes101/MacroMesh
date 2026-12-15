/**
 * Context people wrap around a meal ("from my lunchbox 100g apple", "can u log 60 grams carrots",
 * "64g fresh tomatoes earlier today", "69g pistachios before work"). The measured-food readers
 * expect the amount first and the food last, so this trims that context from both ends. It only
 * removes a lead-in when an amount follows it, and never touches words between amount and food.
 */
const leadWords = new Set(['i', 'had', 'ate', 'just', 'got', 'grabbed', 'a', 'an', 'the', 'my', 'can', 'u', 'you', 'could', 'pls', 'please', 'log', 'track',
  'this', 'that', 'it', 'at', 'from', 'for', 'in', 'on', 'of', 'out', 'weighed', 'made', 'lil', 'little', 'snack', 'snacking', 'rn', 'meal', 'prep', 'post', 'pre',
  'gym', 'home', 'work', 'school', 'class', 'lunchbox', 'leftovers', 'dinner', 'lunch', 'breakfast', 'brunch', 'situation', 'wok', 'bowl', 'plate', 'homemade',
  'packed', 'today', 'earlier', 'tonight', 'quick', 'real', 'before', 'after', 'up', 'some', 'was', 'finished', 'put', 'together', 'counter', 'bus', 'car', 'ok', 'so']);
const trailWords = new Set(['btw', 'rn', 'lol', 'pls', 'please', 'today', 'earlier', 'tonight', 'yesterday', 'now', 'just', 'before', 'after', 'work', 'school',
  'class', 'gym', 'at', 'home', 'for', 'dinner', 'lunch', 'breakfast', 'brunch', 'this', 'morning', 'afternoon', 'night', 'on', 'the', 'way', 'in', 'my', 'car']);
const amountStart = /^(?:\d+(?:\.\d+)?|\d+\/\d+|half|one|two|three|four|five|six|seven|eight|nine|ten)(?:\s*(?:g|grams?|oz|ounces?|ml|cups?|c|tbsp|tsp)\b)?/i;

export function tidyMealChatter(message: string): string {
  const words = message.trim().split(/\s+/).filter(Boolean);
  const bare = (word: string) => word.toLowerCase().replace(/[^a-z0-9]/g, '');
  let start = 0;
  while (start < words.length && leadWords.has(bare(words[start]!))) start += 1;
  // Only drop a lead-in that ends at an amount: "can u log 60 grams carrots", never "made a lil snack" on its own.
  if (start === words.length || !amountStart.test(words.slice(start).join(' '))) start = 0;
  // "a 8 inch flour tortilla": an article alone is part of the amount, not a lead-in.
  if (words.slice(0, start).every((word) => /^(?:a|an|the|some)$/i.test(word))) start = 0;
  let end = words.length;
  while (end > start + 1 && trailWords.has(bare(words[end - 1]!))) end -= 1;
  return words.slice(start, end).join(' ');
}
