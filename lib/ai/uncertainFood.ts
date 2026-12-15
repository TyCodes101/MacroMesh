/**
 * The person says they don't know which item, what size or how much ("burger king sandwich idk
 * which", "wendys frosty cant remember the size", "brown rice and black beans dont know how much
 * of either"). Guessing then logs a number they already told us is unknown, so ask one question.
 * A hedge about something else ("not sure if this counts", "idk if it was healthy") is not this.
 */
const unsure = String.raw`(?:idk|i\s+dunno|dunno|(?:i\s+)?(?:do\s*n'?t|dont)\s+know|(?:i\s+)?(?:can'?t|cant|cannot|do\s*n'?t|dont)\s+remember|not\s+sure|no\s+idea|(?:i\s+)?forgot)`;

export function uncertaintyQuestion(message: string): string | null {
  const text = message.toLowerCase().replace(/[’]/g, "'").replace(/[^a-z0-9'\s]+/g, ' ').replace(/\s+/g, ' ').trim();
  const vagueItem = /^(?:a |an |had |ate |got )?(?:that|those|one of (?:the|those|their))\s+(?:[a-z]+\s+){0,3}(?:thing|things|one|ones|sandwiches|burgers|wraps|items?|meals?)\b/.test(text);
  if (!new RegExp(`\\b${unsure}\\b`).test(text) && !vagueItem && !/\b(?:or something|some kind of|which one)\b/.test(text)) return null;
  if (vagueItem) return 'Which item was it? The name from the menu or package is enough, and I\'ll remember it for next time.';
  if (new RegExp(`\\b${unsure}\\s+(?:how\\s+(?:much|many)|the\\s+(?:amount|portion|weight)|amounts?)\\b`).test(text)) {
    return 'Roughly how much did you have of each? Cups, pieces, grams or a size all work.';
  }
  if (new RegExp(`\\b${unsure}\\s+(?:the\\s+|what\\s+)?(?:size|how\\s+(?:big|long|large))\\b`).test(text)) {
    return 'What size was it? Small, medium, large, or the length for a sub, is enough.';
  }
  if (new RegExp(`\\b${unsure}\\s+(?:which|what\\s+kind|what\\s+type|what\\s+it\\s+was|the\\s+(?:name|sides?|kind|type))\\b|\\b(?:which\\s+one|or\\s+something|some\\s+kind\\s+of)\\b|\\b(?:\\w+\\s+or\\s+\\w+)\\s+${unsure}$|\\b${unsure}\\s+(?:if\\s+(?:it\\s+was\\s+)?)?(?:a\\s+)?\\w+\\s+or\\s+(?:a\\s+)?\\w+$`).test(text)
    || new RegExp(`\\b${unsure}$`).test(text) && /\b(?:or|sandwich|thing|meal|bowl|sub|one of)\b/.test(text)) {
    return 'Which item was it? The name from the menu or package is enough, and I\'ll remember it for next time.';
  }
  return null;
}
