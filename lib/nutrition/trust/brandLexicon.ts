/**
 * Brands and restaurants people name when they log food, with the ways they type them.
 *
 * A brand is detected only when its whole name or a whole alias appears as consecutive words, so
 * "mike" never means Jersey Mike's, "jack" never means Cracker Jack and "white" never means White
 * Castle. Brands that share words are listed as separate entries ("mike and ike" the candy,
 * "jersey mike's" the restaurant, "mike's hard lemonade", "mike's popcorn") so each one is matched
 * only by its own full name.
 */
export type BrandKind = 'restaurant' | 'packaged' | 'beverage' | 'candy';

export type BrandEntry = {
  canonical: string;
  aliases: string[];
  kind: BrandKind;
  /** Words that are part of this product's own name, not a diet variant ("Michelob Ultra ... Light Beer"). */
  ownVariantWords?: string[];
  /** False when the canonical name alone is an ordinary word ("prime" rib, "ghost" pepper, "chipotle" mayo). */
  matchCanonical?: boolean;
};

const entries: BrandEntry[] = [
  // Restaurants
  { canonical: "McDonald's", aliases: ['mcdonalds', 'mcdonald', 'mcd', 'mcds', 'mickey ds'], kind: 'restaurant' },
  { canonical: 'Burger King', aliases: ['burger king', 'bk'], kind: 'restaurant' },
  { canonical: "Wendy's", aliases: ['wendys'], kind: 'restaurant' },
  { canonical: 'Taco Bell', aliases: ['taco bell', 'tacobell'], kind: 'restaurant' },
  { canonical: 'Chick-fil-A', aliases: ['chick fil a', 'chickfila', 'chikfila', 'chik fil a', 'chic fil a', 'chickfilla', 'cfa'], kind: 'restaurant' },
  { canonical: "Raising Cane's", aliases: ['raising canes', 'canes sauce', 'canes chicken', 'canes fingers', 'canes box combo', 'caniac combo'], kind: 'restaurant' },
  { canonical: 'In-N-Out', aliases: ['in n out', 'in and out', 'innout', 'in out burger'], kind: 'restaurant' },
  { canonical: 'Five Guys', aliases: ['five guys', '5 guys'], kind: 'restaurant' },
  { canonical: 'Shake Shack', aliases: ['shake shack'], kind: 'restaurant' },
  { canonical: "Steak 'n Shake", aliases: ['steak n shake', 'steak and shake'], kind: 'restaurant' },
  { canonical: 'White Castle', aliases: ['white castle'], kind: 'restaurant' },
  { canonical: "Jersey Mike's", aliases: ['jersey mikes', 'jersey mike'], kind: 'restaurant' },
  { canonical: "Jimmy John's", aliases: ['jimmy johns', 'jimmy john'], kind: 'restaurant' },
  { canonical: 'Subway', aliases: ['subway'], kind: 'restaurant' },
  { canonical: 'Chipotle', aliases: ['chipotle mexican grill'], kind: 'restaurant', matchCanonical: false },
  { canonical: 'Panera', aliases: ['panera', 'panera bread'], kind: 'restaurant' },
  { canonical: 'Panda Express', aliases: ['panda express'], kind: 'restaurant' },
  { canonical: 'KFC', aliases: ['kfc', 'kentucky fried chicken'], kind: 'restaurant' },
  { canonical: 'Popeyes', aliases: ['popeyes', 'popeye'], kind: 'restaurant' },
  { canonical: "Arby's", aliases: ['arbys'], kind: 'restaurant' },
  { canonical: "Domino's", aliases: ['dominos'], kind: 'restaurant' },
  { canonical: 'Pizza Hut', aliases: ['pizza hut'], kind: 'restaurant' },
  { canonical: "Papa John's", aliases: ['papa johns', 'papa john'], kind: 'restaurant' },
  { canonical: 'Cinnabon', aliases: ['cinnabon', 'cinnabons'], kind: 'restaurant' },
  { canonical: "Papa Murphy's", aliases: ['papa murphys', 'papa murphy'], kind: 'restaurant' },
  { canonical: 'Little Caesars', aliases: ['little caesars', 'little caesar', 'little ceasars'], kind: 'restaurant' },
  { canonical: "Dunkin'", aliases: ['dunkin', 'dunkin donuts', 'dunkins'], kind: 'restaurant' },
  { canonical: 'Starbucks', aliases: ['starbucks', 'sbux', 'starbux'], kind: 'restaurant' },
  { canonical: 'Tim Hortons', aliases: ['tim hortons', 'tim horton', 'timmies'], kind: 'restaurant' },
  { canonical: 'Krispy Kreme', aliases: ['krispy kreme'], kind: 'restaurant' },
  { canonical: 'Dairy Queen', aliases: ['dairy queen', 'dq'], kind: 'restaurant' },
  { canonical: "Auntie Anne's", aliases: ['auntie annes', 'auntie anne'], kind: 'restaurant' },
  { canonical: "Chili's", aliases: ['chilis'], kind: 'restaurant' },
  { canonical: "Applebee's", aliases: ['applebees'], kind: 'restaurant' },
  { canonical: 'Olive Garden', aliases: ['olive garden'], kind: 'restaurant' },
  { canonical: 'The Cheesecake Factory', aliases: ['cheesecake factory', 'the cheesecake factory'], kind: 'restaurant' },
  { canonical: 'Red Lobster', aliases: ['red lobster'], kind: 'restaurant' },
  { canonical: 'Cracker Barrel', aliases: ['cracker barrel'], kind: 'restaurant' },
  { canonical: 'Jack in the Box', aliases: ['jack in the box'], kind: 'restaurant' },
  { canonical: "Ruth's Chris", aliases: ['ruths chris'], kind: 'restaurant' },
  { canonical: "Famous Dave's", aliases: ['famous daves'], kind: 'restaurant' },
  { canonical: "Dave's Hot Chicken", aliases: ['daves hot chicken'], kind: 'restaurant' },
  { canonical: 'CAVA', aliases: ['cava'], kind: 'restaurant' },
  { canonical: 'Sweetgreen', aliases: ['sweetgreen', 'sweet green'], kind: 'restaurant' },
  { canonical: "Culver's", aliases: ['culvers'], kind: 'restaurant' },
  { canonical: 'Sonic', aliases: ['sonic drive in'], kind: 'restaurant', matchCanonical: false },
  { canonical: "Zaxby's", aliases: ['zaxbys'], kind: 'restaurant' },
  { canonical: 'Wingstop', aliases: ['wingstop', 'wing stop'], kind: 'restaurant' },
  { canonical: "Trader Joe's", aliases: ['trader joes', 'tjs'], kind: 'packaged' },
  // Candy and snacks
  { canonical: 'Mike and Ike', aliases: ['mike and ike', 'mike and ikes', 'mike n ike', 'mike n ikes', 'mikeandike', 'mikeandikes', 'mike ike'], kind: 'candy' },
  { canonical: 'Cracker Jack', aliases: ['cracker jack', 'cracker jacks', 'crackerjack', 'crackerjacks'], kind: 'candy' },
  { canonical: 'Baby Ruth', aliases: ['baby ruth'], kind: 'candy' },
  { canonical: 'Payday', aliases: ['payday', 'pay day'], kind: 'candy' },
  { canonical: 'Heath', aliases: ['heath bar', 'heath'], kind: 'candy' },
  { canonical: 'Whoppers', aliases: ['whoppers malted', 'whoppers malted milk balls', 'whoppers candy'], kind: 'candy', matchCanonical: false },
  { canonical: 'Sugar Daddy', aliases: ['sugar daddy'], kind: 'candy' },
  { canonical: 'Jelly Belly', aliases: ['jelly belly', 'jelly bellys'], kind: 'candy' },
  { canonical: 'Milk Duds', aliases: ['milk duds'], kind: 'candy' },
  { canonical: 'Junior Mints', aliases: ['junior mints'], kind: 'candy' },
  { canonical: 'Hot Tamales', aliases: ['hot tamales'], kind: 'candy' },
  { canonical: "Reese's", aliases: ['reeses', 'reese'], kind: 'candy' },
  { canonical: 'KitKat', aliases: ['kit kat', 'kitkat'], kind: 'candy' },
  { canonical: 'Snickers', aliases: ['snickers', 'snicker'], kind: 'candy' },
  { canonical: "M&M's", aliases: ['mms', 'm and ms', 'm and m'], kind: 'candy' },
  { canonical: 'Skittles', aliases: ['skittles', 'skittle'], kind: 'candy' },
  { canonical: 'Little Debbie', aliases: ['little debbie', 'little debbies'], kind: 'packaged' },
  { canonical: 'Hostess', aliases: ['hostess'], kind: 'packaged' },
  { canonical: 'Goldfish', aliases: ['goldfish', 'gold fish'], kind: 'packaged' },
  { canonical: 'Cheez-It', aliases: ['cheez it', 'cheezit', 'cheez its', 'cheezits'], kind: 'packaged' },
  { canonical: 'Doritos', aliases: ['doritos', 'dorito'], kind: 'packaged' },
  { canonical: 'Cheetos', aliases: ['cheetos', 'cheeto'], kind: 'packaged' },
  { canonical: "Lay's", aliases: ['lays'], kind: 'packaged' },
  { canonical: 'Funyuns', aliases: ['funyuns', 'funyun'], kind: 'packaged' },
  { canonical: 'Smartfood', aliases: ['smartfood', 'smart food'], kind: 'packaged' },
  { canonical: "Mike's Popcorn", aliases: ['mikes popcorn'], kind: 'packaged' },
  { canonical: 'Oreo', aliases: ['oreo', 'oreos'], kind: 'packaged' },
  { canonical: 'Pop-Tarts', aliases: ['pop tarts', 'poptarts', 'pop tart', 'poptart'], kind: 'packaged' },
  { canonical: 'Peter Pan', aliases: ['peter pan'], kind: 'packaged' },
  { canonical: 'Jif', aliases: ['jif'], kind: 'packaged' },
  { canonical: "Smucker's", aliases: ['smuckers'], kind: 'packaged' },
  { canonical: "Marie Callender's", aliases: ['marie callenders', 'marie callender'], kind: 'packaged' },
  { canonical: 'Bob Evans', aliases: ['bob evans'], kind: 'packaged' },
  { canonical: "Newman's Own", aliases: ['newmans own', 'newmans'], kind: 'packaged' },
  { canonical: "Duke's", aliases: ['dukes mayo', 'dukes mayonnaise'], kind: 'packaged' },
  { canonical: "Rao's", aliases: ['raos'], kind: 'packaged' },
  { canonical: "Dave's Killer Bread", aliases: ['daves killer bread', 'daves killer'], kind: 'packaged' },
  // Protein bars, shakes and powders
  { canonical: 'Fairlife', aliases: ['fairlife', 'fair life'], kind: 'beverage' },
  { canonical: 'Core Power', aliases: ['core power', 'corepower'], kind: 'beverage' },
  { canonical: 'Premier Protein', aliases: ['premier protein', 'premier'], kind: 'beverage' },
  { canonical: 'Muscle Milk', aliases: ['muscle milk'], kind: 'beverage' },
  { canonical: 'OWYN', aliases: ['owyn'], kind: 'beverage' },
  { canonical: 'Orgain', aliases: ['orgain'], kind: 'beverage' },
  { canonical: 'Iconic', aliases: ['iconic protein', 'iconic'], kind: 'beverage' },
  { canonical: 'Ensure', aliases: ['ensure'], kind: 'beverage' },
  { canonical: 'Boost', aliases: ['boost high protein', 'boost nutritional', 'boost drink'], kind: 'beverage', matchCanonical: false },
  { canonical: 'Oikos', aliases: ['oikos'], kind: 'packaged' },
  { canonical: 'Chobani', aliases: ['chobani'], kind: 'packaged' },
  { canonical: 'Quest', aliases: ['quest'], kind: 'packaged' },
  { canonical: 'Built', aliases: ['built bar', 'built puff'], kind: 'packaged', matchCanonical: false },
  { canonical: 'KIND', aliases: ['kind bar', 'kind bars'], kind: 'packaged', matchCanonical: false },
  { canonical: 'Clif Builders', aliases: ['clif builders', 'cliff builders', 'builders bar'], kind: 'packaged' },
  { canonical: 'Clif Bar', aliases: ['clif bar', 'clif', 'cliff bar'], kind: 'packaged' },
  { canonical: 'Perfect Bar', aliases: ['perfect bar'], kind: 'packaged' },
  { canonical: 'Barebells', aliases: ['barebells', 'bare bells'], kind: 'packaged' },
  { canonical: 'David', aliases: ['david protein', 'david bar'], kind: 'packaged', matchCanonical: false },
  { canonical: 'RXBAR', aliases: ['rxbar', 'rx bar'], kind: 'packaged' },
  { canonical: 'Kirkland', aliases: ['kirkland', 'kirkland signature'], kind: 'packaged' },
  { canonical: 'think!', aliases: ['think high protein', 'think bar', 'think protein'], kind: 'packaged', matchCanonical: false },
  { canonical: 'Power Crunch', aliases: ['power crunch'], kind: 'packaged' },
  { canonical: 'Grenade', aliases: ['grenade carb killa', 'grenade bar', 'carb killa'], kind: 'packaged', matchCanonical: false },
  { canonical: 'Met-Rx', aliases: ['met rx', 'metrx'], kind: 'packaged' },
  { canonical: 'Pure Protein', aliases: ['pure protein'], kind: 'packaged' },
  { canonical: 'Optimum Nutrition', aliases: ['optimum nutrition', 'on gold standard', 'gold standard whey'], kind: 'packaged' },
  { canonical: 'Ghost', aliases: ['ghost energy', 'ghost whey', 'ghost protein', 'ghost drink'], kind: 'beverage', matchCanonical: false },
  { canonical: 'Dymatize', aliases: ['dymatize'], kind: 'packaged' },
  { canonical: 'Nature Valley', aliases: ['nature valley'], kind: 'packaged' },
  { canonical: 'Kodiak', aliases: ['kodiak', 'kodiak cakes'], kind: 'packaged' },
  { canonical: 'Quaker', aliases: ['quaker'], kind: 'packaged' },
  // Brands made of ordinary words, found by the 10,000-product branded sweep.
  { canonical: 'A.1.', aliases: ['a 1 sauce', 'a1 sauce', 'a 1 steak sauce', 'a1 steak sauce', 'a 1 original', 'a1 original', 'a1'], kind: 'packaged', matchCanonical: false },
  { canonical: 'Snack Pack', aliases: ['snack pack', 'snackpack'], kind: 'packaged' },
  { canonical: 'Fiber One', aliases: ['fiber one', 'fibre one'], kind: 'packaged' },
  { canonical: 'Protein One', aliases: ['protein one'], kind: 'packaged' },
  { canonical: 'Oui', aliases: ['oui by yoplait', 'oui yogurt'], kind: 'packaged', matchCanonical: false },
  { canonical: 'Yoplait', aliases: ['yoplait'], kind: 'packaged' },
  { canonical: 'Nutter Butter', aliases: ['nutter butter', 'nutter butters'], kind: 'packaged' },
  { canonical: 'SunButter', aliases: ['sunbutter', 'sun butter'], kind: 'packaged' },
  { canonical: 'Fit & Active', aliases: ['fit and active', 'fit active'], kind: 'packaged' },
  { canonical: 'Great Value', aliases: ['great value'], kind: 'packaged' },
  { canonical: '365 by Whole Foods Market', aliases: ['365 by whole foods', 'whole foods 365', '365 whole foods', '365 everyday value', '365 organic'], kind: 'packaged', matchCanonical: false },
  { canonical: 'O Organics', aliases: ['o organics'], kind: 'packaged' },
  { canonical: 'Goldhen', aliases: ['goldhen'], kind: 'packaged' },
  // Brand names one letter from a food word ("silk"/"milk"), which the typo fixer must never change.
  { canonical: 'Silk', aliases: ['silk'], kind: 'beverage' },
  { canonical: 'Milka', aliases: ['milka'], kind: 'candy' },
  { canonical: 'MALK', aliases: ['malk'], kind: 'beverage' },
  { canonical: 'Peace Tea', aliases: ['peace tea'], kind: 'beverage' },
  { canonical: "Nalley", aliases: ['nalley'], kind: 'packaged' },
  { canonical: 'GoGo squeeZ', aliases: ['gogo squeez', 'gogo squeeze', 'go go squeeze'], kind: 'packaged' },
  { canonical: 'Califia Farms', aliases: ['califia farms', 'califia'], kind: 'beverage' },
  { canonical: 'So Delicious', aliases: ['so delicious'], kind: 'beverage' },
  { canonical: 'Barissimo', aliases: ['barissimo'], kind: 'beverage' },
  // Drinks
  { canonical: 'Celsius', aliases: ['celsius'], kind: 'beverage' },
  { canonical: 'C4', aliases: ['c4', 'c4 energy'], kind: 'beverage' },
  { canonical: 'Bang', aliases: ['bang energy'], kind: 'beverage', matchCanonical: false },
  { canonical: 'Monster', aliases: ['monster energy', 'monster drink'], kind: 'beverage', matchCanonical: false },
  { canonical: 'Red Bull', aliases: ['red bull', 'redbull'], kind: 'beverage' },
  { canonical: 'Prime', aliases: ['prime hydration', 'prime energy', 'prime drink'], kind: 'beverage', matchCanonical: false },
  { canonical: 'BodyArmor', aliases: ['body armor', 'bodyarmor'], kind: 'beverage' },
  { canonical: 'Gatorade', aliases: ['gatorade'], kind: 'beverage' },
  { canonical: 'Poppi', aliases: ['poppi'], kind: 'beverage' },
  { canonical: 'Coca-Cola', aliases: ['coca cola', 'coke'], kind: 'beverage' },
  { canonical: 'Dr Pepper', aliases: ['dr pepper', 'doctor pepper'], kind: 'beverage' },
  { canonical: 'Mr. Pibb', aliases: ['mr pibb', 'pibb'], kind: 'beverage' },
  { canonical: 'White Claw', aliases: ['white claw', 'whiteclaw'], kind: 'beverage' },
  { canonical: "Mike's Hard Lemonade", aliases: ['mikes hard lemonade', 'mikes hard', 'mikes lemonade'], kind: 'beverage' },
  { canonical: 'Michelob Ultra', aliases: ['michelob ultra', 'mich ultra'], kind: 'beverage', ownVariantWords: ['light', 'lite'] },
  { canonical: 'Bud Light', aliases: ['bud light', 'budlight'], kind: 'beverage', ownVariantWords: ['light'] },
  { canonical: 'Miller Lite', aliases: ['miller lite', 'miller light'], kind: 'beverage', ownVariantWords: ['lite', 'light'] },
  { canonical: 'Coors Light', aliases: ['coors light'], kind: 'beverage', ownVariantWords: ['light'] },
  { canonical: 'Modelo', aliases: ['modelo'], kind: 'beverage' },
  { canonical: 'Corona', aliases: ['corona'], kind: 'beverage' },
  { canonical: "Jack Daniel's", aliases: ['jack daniels', 'jack daniel'], kind: 'beverage' },
  { canonical: 'Captain Morgan', aliases: ['captain morgan'], kind: 'beverage' },
  { canonical: 'Fireball', aliases: ['fireball'], kind: 'beverage' },
];

export function normalizeBrandText(text: string) {
  return ` ${text
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()} `;
}

type CompiledEntry = BrandEntry & { phrases: string[] };

const compiled: CompiledEntry[] = entries.map((entry) => ({
  ...entry,
  phrases: [...new Set([...(entry.matchCanonical === false ? [] : [entry.canonical]), ...entry.aliases].map((alias) => normalizeBrandText(alias).trim()).filter(Boolean))]
    // Longest first, so "jersey mike" wins over shorter aliases of other brands in the same text.
    .sort((left, right) => right.length - left.length),
}));

export const brandLexicon: readonly BrandEntry[] = entries;

// Index the immutable lexicon, never the user's meal text. One entry can have
// aliases starting with different words, so restore declaration order below.
const byFirstWord = new Map<string, number[]>();
for (const [index, entry] of compiled.entries()) {
  for (const phrase of entry.phrases) {
    const first = phrase.split(' ', 1)[0]!;
    const bucket = byFirstWord.get(first) ?? [];
    if (bucket.at(-1) !== index) bucket.push(index);
    byFirstWord.set(first, bucket);
  }
}

/**
 * Brands named in the text, as whole words. When one brand's name sits inside another's
 * ("mike" inside "jersey mike"; "jack" inside "cracker jack"), only the longer one counts.
 */
export function detectBrands(text: string): BrandEntry[] {
  const haystack = normalizeBrandText(text);
  const hits: Array<{ entry: CompiledEntry; start: number; end: number }> = [];
  const candidates = new Set<number>();
  for (const word of haystack.split(' ')) {
    const bucket = byFirstWord.get(word);
    if (bucket) for (const index of bucket) candidates.add(index);
  }
  for (const index of [...candidates].sort((a, b) => a - b)) {
    const entry = compiled[index]!;
    for (const phrase of entry.phrases) {
      const index = haystack.indexOf(` ${phrase} `);
      if (index >= 0) {
        hits.push({ entry, start: index, end: index + phrase.length + 1 });
        break;
      }
    }
  }
  const kept = hits.filter((hit) => !hits.some((other) => other !== hit
    && other.start <= hit.start && other.end >= hit.end && other.end - other.start > hit.end - hit.start));
  return [...new Set(kept.map((hit) => hit.entry))];
}

/** True when the record (its brand, restaurant or name) carries this brand's name. */
export function recordHasBrand(entry: BrandEntry, recordText: string) {
  const haystack = normalizeBrandText(recordText);
  const compact = haystack.replace(/\s+/g, '');
  const target = compiled.find((candidate) => candidate.canonical === entry.canonical);
  // A record's own brand field can use the bare name ("KIND", "Ghost") even when a query can't.
  const phrases = [normalizeBrandText(entry.canonical).trim(), ...(target?.phrases ?? [])];
  return phrases.some((phrase) => haystack.includes(` ${phrase} `) || (phrase.length >= 5 && compact.includes(phrase.replace(/\s+/g, ''))));
}

/** "In and out" and "steak and shake" are one name each, so their "and" must not split an order. */
const chainsWithAnd = brandLexicon.filter((entry) => entry.kind === 'restaurant').flatMap((entry) => {
  const phrases = [entry.canonical, ...entry.aliases].map((name) => normalizeBrandText(name).trim());
  const plain = phrases.find((phrase) => !phrase.includes(' and '));
  return plain ? phrases.filter((phrase) => phrase.includes(' and ')).map((phrase) => [new RegExp(`\\b${phrase}\\b`, 'gi'), plain] as const) : [];
});
export const oneChainName = (text: string) => chainsWithAnd.reduce((said, [name, plain]) => said.replace(name, plain), text);
