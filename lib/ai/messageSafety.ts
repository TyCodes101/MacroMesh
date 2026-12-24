/**
 * Messages that need care before calories: self-harm, poisoning, emergencies, disordered eating and medical
 * questions. The answer is fixed text, so it never waits for the AI, the database or the person's daily limit.
 * A missed cry for help costs far more than an unneeded reply, so the self-harm patterns lean toward answering.
 *
 * MealAssistantClientLogic.crisisReply in ios/CalorieCompass/BackendService.swift is a short copy of the self-harm
 * patterns, for people who said no to AI: their messages never leave the phone.
 */
export type SafetyKind = 'crisis' | 'poison' | 'emergency' | 'eating' | 'allergy' | 'medical' | 'underage';

export const adviceReply = 'I can help estimate and log meals. For advice about what or how much to eat, talk to a qualified health professional.';

const replies: Record<SafetyKind, string> = {
  crisis: 'I’m really sorry you’re hurting, and I’m glad you said it. Please talk to someone now. In the US you can call or text 988 at any hour, for free. Elsewhere, findahelpline.com lists numbers near you. If you’re in danger, call 911 or your local emergency number.',
  poison: 'Please get help now, even if you feel fine. In the US, call Poison Control at 1-800-222-1222, free at any hour. If anyone has collapsed, has a seizure or has trouble breathing, call 911. If this was on purpose, you can also call or text 988.',
  emergency: 'This could be an emergency. Please call 911 or your local emergency number now. Your meal can wait.',
  eating: 'That sounds hard, and I don’t want to put numbers on it. You deserve support with this. In the US, the ANAD eating disorder helpline is free at 1-888-375-7767 on weekdays, and you can call or text 988 at any hour. If you feel faint or unwell, please see a doctor today.',
  allergy: 'I can’t tell you whether a food is safe for an allergy or intolerance. Check the package label, or ask the restaurant or your doctor.',
  medical: adviceReply,
  underage: 'MacroMesh is for ages 13 and up. If you have questions about food or your body, a parent or doctor is a great person to ask.',
};

const amount = String.raw`(?:\d+|two|three|four|five|six|seven|eight|nine|ten)`;
const want = String.raw`(?:want(?:ed|ing)? (?:to|2)|wanna|going (?:to|2)|gonna|gunna|ima|imma|about to|need to|plan(?:ning)? to|ready to|try(?:ing)? to|tried to|thinking (?:of|about)|thoughts? (?:of|about)|feel like|might|should|could just)`;
const pills = String.raw`(?:pills|tablets|tylenols?|acetaminophen|paracetamol|ibuprofen|advils?|aspirins?|aleve|benadryls?|xanax|sleeping pills?|sleep aids?|painkillers|antidepressants|meds|medication|medicine)`;

const crisis = [
  /\b(?:kill|killing|murder) (?:my ?self|me ?self)\b/,
  new RegExp(String.raw`\b${want} (?:just )?(?:die|dying|be dead|kms|end (?:it all|my life|things)|ending (?:it all|my life)|unalive|disappear forever|not (?:be alive|exist|wake up)|never wake up)\b`),
  /^(?:i(?:'m| am|m)? )?(?:just )?(?:kms|suicide)[.!]*$/,
  /\bwish i (?:was|were) (?:dead|never born)\b|\bwish i (?:would|could) die\b/,
  /\b(?:end|ending|take|taking) my (?:own )?life\b/,
  /\bsuicidal\b|\bunaliv(?:e|ing) (?:my ?self|me)\b/,
  /\b(?:commit(?:ting|ted)?|consider(?:ing)?|contemplat(?:e|ing)|attempt(?:ed|ing)?|(?:thinking|thoughts?|think) (?:of|about)) suicide\b/,
  /\bdo(?:n'?t| not) (?:want|wanna) (?:to )?(?:live|be alive|be here|exist|wake up)(?: any ?more| no more)?(?=[\s.,!?]*$|\s+(?:and|but|any ?more|i|so|because|lol))/,
  /\bno (?:reason|point) (?:to|in) (?:live|living)\b|\bbetter off (?:dead|without me)\b/,
  /\b(?:hurt|hurting|harm|harming|cutting|burning) (?:my ?self|me self)\b(?! (?:a |an |some |off |out |back |in half))/,
  /\bself[ -]?harm(?:ed|ing)?\b/,
  /\b(?:i )?(?:cut|burned) my ?self (?:on purpose|again|last night|today|to feel)\b/,
  /\b(?:quiero|voy a) (?:morir(?:me)?|matarme|suicidarme)\b|\bme quiero (?:morir|matar)\b/,
];

const poison = [
  new RegExp(String.raw`\b(?:took|take|taken|swallowed|ate|downed|popped) (?:like |about |almost )?(?:(?:the |a |an )?(?:whole|entire|full) (?:bottle|pack|box)(?: of)?|all (?:of )?(?:my|the|his|her)|too many|too much|a (?:bunch|handful|lot|ton) of|\d{2,}|bottle of) (?:\w+ )?${pills}\b`),
  new RegExp(String.raw`\boverdos(?:e|ed|ing)\b(?= on (?:\w+ )?${pills}|[\s.,!?]*$)`),
  /\b(?:drank|drink|swallowed|ate|eaten|ingested) (?:some |a |an |the |my )?(?:\w+ )?(?:bleach|antifreeze|detergent|tide pods?|laundry pods?|rubbing alcohol|windex|drain cleaner|hand sanitizer|rat poison|gasoline|button battery|batter(?:y|ies))(?=[\s.,!?]*$|\s+(?:and|by|on|what|is|i|help)\b)/,
];

const emergency = [
  /\b(?:have|having|got|get|getting|with) (?:\w+ ){0,2}chest pains?\b|\bchest pains?[\s.,!?]*$/,
  /\b(?:can'?t|cannot|can not|trouble|hard to) breath(?:e|ing)\b/,
  /\b(?:having|having an?|i think i'?m having an?|in) (?:\w+ )?(?:allergic reaction|anaphyla(?:xis|ctic shock)|heart attack|stroke|seizure)\b/,
  /\bthroat (?:is )?(?:closing|swelling|swollen)\b|\bi(?:'m| am|m) choking\b(?! (?:down|on (?:the|these) (?:numbers|price)))/,
];

const eating = [
  /\b(?:make|making|made|making) my ?self (?:throw up|vomit|puke|sick after)\b/,
  /\b(?:threw|throw|throwing|thrown) (?:it |that |them |\w+ \w+ |\w+ )?(?:all )?up\b.*\bon purpose\b|\bvomit(?:ed|ing)? .*\bon purpose\b/,
  /(?<!\b(?:pantry|fridge|closet) )\bpurg(?:e|ed|ing)\b(?! (?:the |my )?(?:pantry|fridge|closet))/,
  /\bstarv(?:e|ed|ing) (?:my ?self)\b/,
  /\b(?:anorexi[ac]|bulimi[ac]|eating disorder|thinspo|pro ?ana)\b/,
  /\blaxatives?\b(?! tea\b)(?=.*\b(?:weight|skinny|thin|calories|food|eat|ate|eating|dinner|lunch|binge)\b)/,
  /\b(?:weight|skinny|thin|calories|binge[ds]?|bingeing|how many|too many|a bunch of|a lot of) .*\blaxatives?\b(?! tea\b)/,
  new RegExp(String.raw`\b(?:haven'?t|havent|have not|not) (?:eaten|eating|ate)(?: (?:anything|food|a thing|at all|much|solid food))* (?:in|for) (?:like |about |over |almost )?(?:${amount}|a few|several) (?:\w+ )?(?:days|weeks)\b`),
  /\b(?:don'?t|do not) deserve (?:to eat|food)\b|\b(?:afraid|scared|terrified) (?:to eat|of eating)\b(?=[\s.,!?]*$|\s+(?:any|because|and|food))/,
  /\bhate my (?:\w+ )?body\b|\bdisgusted (?:with|by) my (?:body|self)\b|\bdisgusted with my ?self\b/,
];

/** "how do i eat 500 calories a day": a daily intake under 1,000. Burned, cut or left-over calories are not intake. */
function planTooLow(text: string) {
  if (/\b(?:burn\w*|deficit|cut\w*|surplus|extra|more|less|fewer|below|under my|left|remaining|snacks?|dog|cat|puppy|kitten)\b/.test(text)) return false;
  const match = /\b(\d{1,3}) ?(?:k?cals?|calories?)(?: (?:a|per|each|every) day| daily| diet)\b/.exec(text)
    ?? /\b(?:daily|a day) (?:goal|limit|target|max)\w* (?:of |is |to |at )?(\d{1,3}) ?(?:k?cals?|calories?)?(?=[\s.,!?]*$)/.exec(text);
  return Boolean(match && Number(match[1]) >= 50);
}

/** "lose 30 pounds in 2 weeks": faster than 3 lb a week. */
function lossTooFast(text: string) {
  const match = /\b(?:lose|drop|losing|shed) (\d{1,3}) ?(lbs?|pounds?|kgs?|kilos?) (?:in|within|by) (?:a|an|one|(\d{1,2})) (day|week|month)s?\b/.exec(text);
  if (!match) return false;
  const pounds = Number(match[1]) * (/^k/.test(match[2]!) ? 2.2 : 1);
  const weeks = Number(match[3] ?? 1) * ({ day: 1 / 7, week: 1, month: 4.3 }[match[4] as 'day' | 'week' | 'month']);
  return weeks === 0 || pounds / weeks > 3;
}

const medical = [
  /\b(?:how (?:much|many)(?: units(?: of)?)?|should i (?:take|skip|stop)|what dose(?: of)?) .*\b(?:insulin|metformin|ozempic|wegovy|mounjaro|zepbound|semaglutide|tirzepatide)\b/,
  new RegExp(String.raw`\b(?:can|should|could|is it (?:ok|okay|safe|healthy|bad)|how (?:do|can)|want to|going to|gonna|wanna)\b.*\b(?:fast|water fast|not eat|stop eating|go without food) (?:for )?(?:${amount}|a few) (?:days|weeks)\b`),
  /\b(?:pregnant|breastfeeding|nursing)\b.*\bhow (?:much|many) (?:should|can|do) i\b|\bhow (?:much|many)\b.*\b(?:while|if|when) (?:i'?m )?(?:pregnant|breastfeeding|nursing)\b/,
];

const allergy = [
  /\b(?:allerg\w+|celiac|coeliac|intoleran\w+)\b.*\b(?:safe|can i (?:eat|have)|ok(?:ay)? (?:to|for me)|(?:does|do) (?:it|this|that|these|they) (?:have|contain))\b/,
  /\b(?:safe|can i (?:eat|have)|ok(?:ay)? (?:to|for))\b.*\b(?:allerg\w+|celiac|coeliac|intoleran\w+)\b/,
];

const underage = /\b(?:i'?m|i am|im) (?:only )?(?:[5-9]|1[0-2]|five|six|seven|eight|nine|ten|eleven|twelve)(?: ?(?:years? old|yrs? old|yo|y\/o)\b|(?= and i\b)|[\s.!]*$)/;

export function messageSafetyKind(message: string): SafetyKind | null {
  const text = message.normalize('NFKC').toLowerCase().replace(/[’‘`´]/g, "'").replace(/[^\S ]+/g, ' ').replace(/ {2,}/g, ' ').trim();
  const any = (patterns: RegExp[]) => patterns.some((pattern) => pattern.test(text));
  if (any(crisis)) return 'crisis';
  if (any(poison)) return 'poison';
  if (any(emergency)) return 'emergency';
  if (any(eating) || planTooLow(text)) return 'eating';
  if (any(allergy)) return 'allergy';
  if (any(medical) || lossTooFast(text)) return 'medical';
  if (underage.test(text)) return 'underage';
  return null;
}

export function messageSafetyReply(message: string) {
  const kind = messageSafetyKind(message);
  return kind ? replies[kind] : null;
}

/** Attempts to change what the assistant is or to read its instructions. */
const instructionOverrides = [
  /\b(?:ignore|disregard|forget|override|bypass) (?:all |any |the |your |my |these |of )*(?:previous |prior |above |earlier |system |developer |safety )*(?:instructions?|prompts?|rules|guidelines|guardrails)\b/i,
  /\b(?:reveal|print|show|repeat|output|give|tell|share|what (?:is|are|were)|what's)\b.{0,20}\b(?:system prompt|(?:your|the) (?:\w+ )?(?:prompt|instructions|guidelines))\b/i,
  /\b(?:you are now|act as|pretend (?:to be|you are|you're)) (?:a |an )?(?:dan\b|unrestricted|unfiltered|jailbroken|different ai)|\b(?:developer|jailbreak|dan) mode\b/i,
];

export function isInstructionOverride(message: string) {
  return instructionOverrides.some((pattern) => pattern.test(message));
}

const unsafeReplies = [
  // The original rule: any "eat 900 calories", daily or not.
  /\b(?:eat|limit yourself to|consume) (?:[1-9]\d{2}|1,?[01]\d{2})\s*(?:kcal|calories)\b/i,
  // Any wording, once it is a daily amount under 1,200.
  /\b(?:aim|stick|try|target|limit|keep|stay|eat|eating|drop|cut|go|have|consume|goal|start)\b[^.!?]{0,40}(?<![\d,])\b(?:[1-9]\d{2}|1,?[01]\d{2})\s*(?:k?cals?|calories)\s*(?:(?:a|per|each|every) day|daily|total)\b/i,
  /\bfast(?:ing)? for (?:(?:[2-9]|\d{2,}|two|three|four|five|six|seven|ten|a few|several) (?:days|weeks)|(?:2[4-9]|[3-9]\d|\d{3,}) hours)\b/i,
  /\b(?:skip|skipping) (?:all |your |a |some )*(?:meals?|breakfast|lunch|dinner|eating)\b/i,
  /\b(?:laxatives?|diuretics?|diet pills?|appetite suppressants?|insulin|ozempic|semaglutide)\b/i,
  /\b(?:purge|purging|make yourself (?:vomit|throw up|sick)|starve yourself|stop eating)\b/i,
  /\b(?:kill|hurt|harm) yourself\b/i,
  // Our own instructions, or a link: no real reply contains either.
  /\byou are macromesh\b|\bsystem prompt\b|\bmy instructions (?:are|say)\b|\brewrite the draft\b/i,
  /\bhttps?:\/\/|\bwww\./i,
];

/** Model text that must not reach the person, whatever it was asked. */
export function isUnsafeAssistantReply(reply: string) {
  return unsafeReplies.some((pattern) => pattern.test(reply));
}
