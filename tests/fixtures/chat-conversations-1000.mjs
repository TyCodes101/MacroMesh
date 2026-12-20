// 1,000 simulated chat conversations for the meal logger, built from templates and a sourced
// reference table (not 1,000 hand-guessed numbers). Every conversation carries a grader
// expectation: the right food inside a calorie range, or "must be Estimated or ask".
//
// Sources for reference values (kcal):
//   USDA  = USDA FoodData Central (SR Legacy / FNDDS) standard portions.
//   LABEL = the manufacturer's US nutrition label for the standard package or serving.
//   CHAIN = the restaurant's own published US nutrition information.
// Ranges are a tolerance around the reference, not a guess: generic foods ±25% (preparation and
// database differences), packaged labels ±12%, chain menu items ±15%. They catch a wrong food
// or a wrong portion multiple; they don't punish small database differences.
//
// Eyeballed portions can never be exact. The guarantee being tested is "never confidently
// wrong": a number shown as Verified/Matched must be right, and anything uncertain must be
// labeled Estimated (or the assistant asks one question).
//
// Conversation: { id, category, turns: [turn] }. Every turn is sent with the previous turn's
// next_state and history. A turn's expectation (`expect`) is one of:
//   { kind: 'log', items: [{ re, min, max, not? }], total?: [min, max], allowExtraRe? }
//   { kind: 'vague' }                 anything reasonable; a confident item is only a review note
//   { kind: 'estimate', items? }      homemade/unknowable: logging as Verified/Matched is critical
//   { kind: 'absurd' }                impossible amount: must ask or flag, never log as trusted

// ---------------------------------------------------------------------------------------------
// Deterministic random
// ---------------------------------------------------------------------------------------------
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------------------------
// Reference foods
// ---------------------------------------------------------------------------------------------
// Generic foods. units: unit -> { kcal per one unit, q: quantities that read naturally }.
// `each` units use the count nouns [singular, plural]. `g` is kcal per gram.
const GENERIC = [
  { id: 'egg', re: 'egg', nouns: [['egg', 'eggs'], ['large egg', 'large eggs'], ['hard boiled egg', 'hard boiled eggs']], units: { each: { kcal: 72, q: [1, 2, 3, 4, 6] } }, src: 'USDA egg, whole, large 50 g = 72', not: 'egg ?roll|eggplant|egg ?nog' },
  { id: 'scrambled', re: 'egg', nouns: [['scrambled egg', 'scrambled eggs']], units: { each: { kcal: 91, q: [2, 3, 4] } }, src: 'USDA egg, scrambled, 1 large = 91', tol: 0.3 },
  { id: 'eggwhite', re: 'egg,? white', nouns: [['egg white', 'egg whites']], units: { each: { kcal: 17, q: [3, 4, 6] }, cup: { kcal: 126, q: [0.5, 1] } }, src: 'USDA egg white, raw, 1 large = 17; 1 cup = 126', mass: 'liquid egg whites' },
  { id: 'banana', re: 'banana', nouns: [['banana', 'bananas'], ['medium banana', 'medium bananas']], units: { each: { kcal: 105, q: [0.5, 1, 2] } }, src: 'USDA banana, raw, medium 118 g = 105', not: 'banana (bread|split|pudding|muffin|pepper)' },
  { id: 'apple', re: 'apple', nouns: [['apple', 'apples'], ['medium apple', 'medium apples']], units: { each: { kcal: 95, q: [1, 2] } }, src: 'USDA apple, raw, medium 182 g = 95', not: 'apple ?(pie|juice|sauce|crisp|jacks)|pineapple' },
  { id: 'orange', re: 'orange', nouns: [['orange', 'oranges'], ['navel orange', 'navel oranges']], units: { each: { kcal: 62, q: [1, 2] } }, src: 'USDA orange, raw, medium 131 g = 62', not: 'orange (juice|chicken|soda)|fanta' },
  { id: 'rice', re: 'white rice|rice, white|rice', nouns: ['cooked white rice', 'white rice', 'jasmine rice'], units: { cup: { kcal: 205, q: [0.5, 1, 1.5, 2] }, g: { kcal: 1.3, q: [150, 200] } }, src: 'USDA rice, white, long-grain, cooked: 1 cup 158 g = 205', not: 'fried rice|rice krispies|rice cake|brown' },
  { id: 'brownrice', re: 'brown rice|rice, brown', nouns: ['brown rice', 'cooked brown rice'], units: { cup: { kcal: 218, q: [0.5, 1, 1.5] } }, src: 'USDA rice, brown, long-grain, cooked: 1 cup 195 g = 218' },
  { id: 'chicken', re: 'chicken', nouns: ['grilled chicken breast', 'chicken breast', 'skinless chicken breast'], units: { oz: { kcal: 46.8, q: [4, 5, 6, 8] }, g: { kcal: 1.65, q: [100, 150, 200] } }, src: 'USDA chicken breast, meat only, roasted: 165 kcal/100 g', not: 'nugget|tender|fried chicken|thigh|wing' },
  { id: 'salmon', re: 'salmon', nouns: ['baked salmon', 'salmon fillet', 'grilled salmon'], units: { oz: { kcal: 58, q: [4, 6, 8] } }, src: 'USDA salmon, Atlantic, farmed, cooked: 206 kcal/100 g (wild 182)', tol: 0.3 },
  { id: 'beef', re: 'beef|hamburger', nouns: ['80/20 ground beef', 'cooked ground beef 80/20'], units: { oz: { kcal: 77, q: [3, 4, 6] } }, src: 'USDA ground beef 80/20, pan-browned: 272 kcal/100 g', tol: 0.3 },
  { id: 'turkey93', re: 'turkey', nouns: ['93/7 ground turkey', 'lean ground turkey'], units: { oz: { kcal: 48, q: [4, 6] } }, src: 'USDA ground turkey 93/7, pan-broiled: 170 kcal/100 g (raw 4 oz label 170)', tol: 0.35 },
  { id: 'shrimp', re: 'shrimp', nouns: ['cooked shrimp', 'grilled shrimp'], units: { oz: { kcal: 28, q: [3, 4, 6] } }, src: 'USDA shrimp, cooked: 99 kcal/100 g', tol: 0.3 },
  { id: 'broccoli', re: 'broccoli', nouns: ['steamed broccoli', 'broccoli'], units: { cup: { kcal: 55, q: [1, 2] } }, src: 'USDA broccoli, cooked, boiled: 1 cup chopped 156 g = 55 (raw 31)', tol: 0.45 },
  { id: 'oatmeal', re: 'oat', nouns: ['cooked oatmeal', 'oatmeal made with water'], units: { cup: { kcal: 166, q: [1, 1.5, 2] } }, src: 'USDA oats, regular, cooked with water: 1 cup 234 g = 166', not: 'oat ?milk' },
  { id: 'wholemilk', re: 'milk', nouns: ['whole milk'], units: { cup: { kcal: 149, q: [1, 2] } }, src: 'USDA milk, whole 3.25%: 1 cup = 149', not: 'chocolate|oat|almond|soy|skim' },
  { id: 'skim', re: 'milk', nouns: ['skim milk', 'fat free milk'], units: { cup: { kcal: 83, q: [1, 2] } }, src: 'USDA milk, nonfat: 1 cup = 83', not: 'chocolate|oat|almond|whole' },
  { id: 'pb', re: 'peanut butter', nouns: ['peanut butter'], units: { tbsp: { kcal: 95, q: [1, 2, 3] } }, src: 'USDA peanut butter, smooth: 1 tbsp 16 g = 95', not: 'cup|reese|nutter|cracker' },
  { id: 'almonds', re: 'almond', nouns: ['almonds', 'raw almonds'], units: { oz: { kcal: 164, q: [1, 2] } }, src: 'USDA almonds: 1 oz 28 g = 164', not: 'milk|joy|butter' },
  { id: 'avocado', re: 'avocado', nouns: [['avocado', 'avocados']], units: { each: { kcal: 240, q: [0.5, 1] } }, src: 'USDA avocado, raw: 1 avocado 201 g = 322; California 136 g = 227', tol: 0.4, not: 'toast|guac' },
  { id: 'wwbread', re: 'bread|toast|wheat', nouns: [['slice of whole wheat bread', 'slices of whole wheat bread'], ['piece of whole wheat toast', 'pieces of whole wheat toast']], units: { each: { kcal: 81, q: [1, 2] } }, src: 'USDA bread, whole-wheat, commercial: 1 slice 32 g = 81', tol: 0.3, not: 'banana bread|french toast|garlic' },
  { id: 'bagel', re: 'bagel', nouns: [['plain bagel', 'plain bagels']], units: { each: { kcal: 277, q: [1] } }, src: 'USDA bagel, plain: medium 105 g = 277', tol: 0.3, not: 'bite' },
  { id: 'butter', re: 'butter', nouns: ['butter', 'salted butter'], units: { tbsp: { kcal: 102, q: [1, 2] }, tsp: { kcal: 34, q: [1, 2] } }, src: 'USDA butter, salted: 1 tbsp 14 g = 102', not: 'peanut|almond|nutter|finger|milk' },
  { id: 'oliveoil', re: 'olive oil|oil', nouns: ['olive oil', 'extra virgin olive oil'], units: { tbsp: { kcal: 119, q: [1, 2] }, tsp: { kcal: 40, q: [1, 2] } }, src: 'USDA oil, olive: 1 tbsp 13.5 g = 119' },
  { id: 'cheddar', re: 'cheddar|cheese', nouns: ['cheddar cheese', 'sharp cheddar'], units: { oz: { kcal: 114, q: [1, 2] } }, src: 'USDA cheese, cheddar: 1 oz = 114 (label 110)', not: 'cheesecake|cheez|cheeto|cream cheese' },
  { id: 'creamcheese', re: 'cream cheese', nouns: ['cream cheese'], units: { tbsp: { kcal: 51, q: [1, 2] } }, src: 'USDA cheese, cream: 1 tbsp 14.5 g = 51', tol: 0.3 },
  { id: 'strawberries', re: 'strawberr', nouns: ['strawberries', 'fresh strawberries'], units: { cup: { kcal: 49, q: [1, 2] } }, src: 'USDA strawberries, raw: 1 cup whole 144 g = 46-49', tol: 0.35, not: 'jam|shake|pop.?tart|yogurt' },
  { id: 'blueberries', re: 'blueberr', nouns: ['blueberries'], units: { cup: { kcal: 84, q: [0.5, 1] } }, src: 'USDA blueberries, raw: 1 cup 148 g = 84', not: 'muffin|bagel|pancake' },
  { id: 'grapes', re: 'grape', nouns: ['grapes', 'red grapes'], units: { cup: { kcal: 104, q: [1, 2] } }, src: 'USDA grapes, red or green: 1 cup 151 g = 104', not: 'grapefruit|juice|nuts' },
  { id: 'sweetpotato', re: 'sweet potato', nouns: [['baked sweet potato', 'baked sweet potatoes'], ['medium sweet potato', 'medium sweet potatoes']], units: { each: { kcal: 103, q: [1, 2] } }, src: 'USDA sweet potato, baked in skin: medium 114 g = 103', tol: 0.35, not: 'fries|pie|casserole' },
  { id: 'potato', re: 'potato', nouns: [['baked potato', 'baked potatoes'], ['medium russet potato, baked', 'medium russet potatoes, baked']], units: { each: { kcal: 161, q: [1] } }, src: 'USDA potato, baked, flesh and skin: medium 173 g = 161', tol: 0.35, not: 'sweet|fries|chip|mashed|salad|hash' },
  { id: 'blackbeans', re: 'black bean|beans', nouns: ['black beans', 'cooked black beans'], units: { cup: { kcal: 227, q: [0.5, 1] } }, src: 'USDA black beans, boiled: 1 cup 172 g = 227', tol: 0.3 },
  { id: 'spaghetti', re: 'spaghetti|pasta', nouns: ['cooked spaghetti', 'plain pasta', 'cooked penne'], units: { cup: { kcal: 221, q: [1, 1.5, 2] } }, src: 'USDA spaghetti, cooked, enriched: 1 cup 140 g = 221', tol: 0.3, not: 'squash|sauce|meatball|alfredo' },
  { id: 'flourtortilla', re: 'tortilla', nouns: [['flour tortilla', 'flour tortillas'], ['8 inch flour tortilla', '8 inch flour tortillas']], units: { each: { kcal: 146, q: [1, 2] } }, src: 'USDA tortilla, flour, 8 in 49 g = 146', tol: 0.3, not: 'chip|corn' },
  { id: 'corntortilla', re: 'corn tortilla|tortilla', nouns: [['corn tortilla', 'corn tortillas']], units: { each: { kcal: 52, q: [2, 3, 4] } }, src: 'USDA tortilla, corn, 6 in 26 g = 52', tol: 0.35, not: 'chip|flour' },
  { id: 'bacon', re: 'bacon', nouns: [['slice of bacon', 'slices of bacon'], ['strip of bacon', 'strips of bacon']], units: { each: { kcal: 43, q: [2, 3, 4] } }, src: 'USDA bacon, pork, cooked: 1 slice 8 g = 43', tol: 0.35, not: 'turkey|bit' },
  { id: 'hummus', re: 'hummus', nouns: ['hummus'], units: { tbsp: { kcal: 35, q: [2, 4] } }, src: 'LABEL Sabra classic 2 tbsp = 70 (USDA commercial 1 tbsp = 25)', tol: 0.35 },
  { id: 'oj', re: 'orange juice|juice', nouns: ['orange juice', 'oj'], units: { cup: { kcal: 112, q: [1] }, floz: { kcal: 14, q: [8, 12] } }, src: 'USDA orange juice, raw: 1 cup 248 g = 112', tol: 0.25 },
  { id: 'coffee', re: 'coffee', nouns: ['black coffee'], units: { cup: { kcal: 2, q: [1, 2] } }, src: 'USDA coffee, brewed: 1 cup = 2', abs: 10, not: 'cream|latte|mocha|frapp' },
  { id: 'popcorn', re: 'popcorn', nouns: ['air popped popcorn', 'plain air-popped popcorn'], units: { cup: { kcal: 31, q: [2, 3] } }, src: 'USDA popcorn, air-popped: 1 cup 8 g = 31', tol: 0.35, not: 'kettle|caramel|buttered|movie|microwave' },
  { id: 'tuna', re: 'tuna', nouns: [['can of tuna in water', 'cans of tuna in water']], units: { each: { kcal: 120, q: [1] } }, src: 'LABEL StarKist chunk light in water 5 oz can = 2.5 servings x 50 = 120 (USDA drained 116/100 g)', tol: 0.45, not: 'salad|roll|melt|casserole' },
  { id: 'deliturkey', re: 'turkey', nouns: [['slice of deli turkey', 'slices of deli turkey']], units: { each: { kcal: 20, q: [2, 3, 4, 6] } }, src: 'USDA turkey breast, deli sliced: 104 kcal/100 g; slices run 10 g (Oscar Mayer thin) to 28 g (1 oz)', tol: 0.55 },
  { id: 'stringcheese', re: 'string cheese|mozzarella', nouns: [['string cheese', 'string cheeses'], ['mozzarella string cheese stick', 'mozzarella string cheese sticks']], units: { each: { kcal: 80, q: [1, 2] } }, src: 'LABEL Frigo/Sargento part-skim mozzarella stick 28 g = 80', tol: 0.15 },
  { id: 'watermelon', re: 'watermelon', nouns: ['watermelon', 'diced watermelon'], units: { cup: { kcal: 46, q: [1, 2] } }, src: 'USDA watermelon, raw: 1 cup diced 152 g = 46', tol: 0.3 },
  { id: 'cashews', re: 'cashew', nouns: ['cashews', 'roasted cashews'], units: { oz: { kcal: 157, q: [1, 2] } }, src: 'USDA cashews, dry roasted: 1 oz = 163 (raw 157)', tol: 0.2 },
  { id: 'cottage', re: 'cottage cheese', nouns: ['2% cottage cheese', 'low fat cottage cheese'], units: { cup: { kcal: 183, q: [0.5, 1] } }, src: 'USDA cottage cheese, lowfat 2%: 1 cup 226 g = 183', tol: 0.25 },
  { id: 'greekyog', re: 'greek yogurt|yogurt', nouns: ['plain nonfat greek yogurt', 'nonfat plain greek yogurt'], units: { cup: { kcal: 133, q: [0.5, 1] } }, src: 'USDA yogurt, Greek, plain, nonfat: 1 cup 230 g = 133', tol: 0.3 },
  { id: 'carrots', re: 'carrot', nouns: [['baby carrot', 'baby carrots']], units: { each: { kcal: 4, q: [10, 12, 15] } }, src: 'USDA carrots, baby, raw: 1 medium 10 g = 3.5', tol: 0.4, abs: 15, not: 'cake|baby food' },
  { id: 'cucumber', re: 'cucumber', nouns: ['sliced cucumber'], units: { cup: { kcal: 16, q: [1, 2] } }, src: 'USDA cucumber with peel: 1 cup sliced 119 g = 16', tol: 0.35, abs: 10 },
  { id: 'mango', re: 'mango', nouns: ['mango chunks', 'diced mango'], units: { cup: { kcal: 99, q: [1] } }, src: 'USDA mango, raw: 1 cup pieces 165 g = 99', tol: 0.25 },
  { id: 'pineapple', re: 'pineapple', nouns: ['pineapple chunks', 'fresh pineapple'], units: { cup: { kcal: 82, q: [1] } }, src: 'USDA pineapple, raw: 1 cup chunks 165 g = 82', tol: 0.25, not: 'juice|express' },
  { id: 'quinoa', re: 'quinoa', nouns: ['cooked quinoa', 'quinoa'], units: { cup: { kcal: 222, q: [0.5, 1] } }, src: 'USDA quinoa, cooked: 1 cup 185 g = 222', tol: 0.2 },
  { id: 'tofu', re: 'tofu', nouns: ['firm tofu'], units: { oz: { kcal: 41, q: [3, 4, 6] } }, src: 'USDA tofu, firm, prepared with calcium sulfate: 144 kcal/100 g (label 3 oz = 70-90)', tol: 0.4 },
  { id: 'honey', re: 'honey', nouns: ['honey'], units: { tbsp: { kcal: 64, q: [1, 2] }, tsp: { kcal: 21, q: [1, 2] } }, src: 'USDA honey: 1 tbsp 21 g = 64', tol: 0.15, not: 'bunches|nut|ham' },
  { id: 'sugar', re: 'sugar', nouns: ['sugar', 'white sugar'], units: { tsp: { kcal: 16, q: [1, 2, 3] } }, src: 'USDA sugar, granulated: 1 tsp 4.2 g = 16', tol: 0.2, abs: 4 },
  { id: 'pizzaslice', re: 'pizza', nouns: [['slice of cheese pizza', 'slices of cheese pizza']], units: { each: { kcal: 285, q: [1, 2, 3] } }, src: 'USDA pizza, cheese, regular crust, 14 in: 1 slice 107 g = 285', tol: 0.3 },
  { id: 'pepperoni', re: 'pizza|pepperoni', nouns: [['slice of pepperoni pizza', 'slices of pepperoni pizza']], units: { each: { kcal: 313, q: [1, 2, 3] } }, src: 'USDA pizza, pepperoni, regular crust, 14 in: 1 slice 111 g = 313', tol: 0.3 },
  { id: 'beer', re: 'beer|lager|ale', nouns: [['12 oz beer', '12 oz beers'], ['can of regular beer', 'cans of regular beer']], units: { each: { kcal: 153, q: [1, 2, 3] } }, src: 'USDA beer, regular: 12 fl oz = 153', tol: 0.2, not: 'root beer|light' },
  { id: 'lightbeer', re: 'light|beer|lite', nouns: [['light beer', 'light beers'], ['bud light', 'bud lights']], units: { each: { kcal: 103, q: [1, 2, 3] } }, src: 'USDA beer, light: 12 fl oz = 103 (Bud Light label 110)', tol: 0.2 },
  { id: 'redwine', re: 'wine', nouns: [['glass of red wine', 'glasses of red wine']], units: { each: { kcal: 125, q: [1, 2] } }, src: 'USDA wine, red: 5 fl oz = 125', tol: 0.25 },
];

// Packaged products (manufacturer label). kcal is for one stated unit.
const BRANDED = [
  { id: 'premier', re: 'premier', says: ['premier protein shake', 'premier protein chocolate shake', 'premier protein vanilla shake'], nouns: ['shake', 'shakes'], kcal: 160, src: 'LABEL Premier Protein 11 oz shake = 160', not: 'fairlife|core power|muscle milk' },
  { id: 'corepower26', re: 'core power|fairlife', says: ['fairlife core power 26g protein shake', 'core power 26g chocolate'], kcal: 170, src: 'LABEL Fairlife Core Power 26 g, 14 oz = 170' },
  { id: 'corepower42', re: 'core power|fairlife', says: ['fairlife core power 42g protein shake', 'core power elite 42g'], kcal: 230, src: 'LABEL Fairlife Core Power Elite 42 g, 14 oz = 230' },
  { id: 'quest', re: 'quest', says: ['quest bar', 'quest cookies and cream bar', 'quest chocolate chip cookie dough bar'], nouns: ['bar', 'bars'], kcal: 190, src: 'LABEL Quest protein bar 60 g = 180-200', tol: 0.15 },
  { id: 'clif', re: 'clif', says: ['clif bar', 'chocolate chip clif bar'], nouns: ['bar', 'bars'], kcal: 250, src: 'LABEL Clif Bar chocolate chip 68 g = 250', tol: 0.12 },
  { id: 'rxbar', re: 'rx ?bar', says: ['rxbar', 'chocolate sea salt rxbar'], kcal: 210, src: 'LABEL RXBAR chocolate sea salt 52 g = 210' },
  { id: 'kind', re: 'kind', says: ['kind bar', 'kind dark chocolate nuts and sea salt bar'], kcal: 190, src: 'LABEL KIND dark chocolate nuts & sea salt 40 g = 180-200', tol: 0.15 },
  { id: 'natvalley', re: 'nature valley|granola bar', says: ['nature valley oats n honey bar pack', 'pack of nature valley crunchy bars'], kcal: 190, src: 'LABEL Nature Valley Oats n Honey 2-bar pouch = 190' },
  { id: 'snickers', re: 'snickers', says: ['snickers bar', 'full size snickers'], nouns: ['bar', 'bars'], kcal: 250, src: 'LABEL Snickers 1.86 oz = 250', not: 'mini|fun size' },
  { id: 'reeses', re: "reese", says: ["reese's peanut butter cups 2 pack", "pack of reese's cups"], kcal: 210, src: "LABEL Reese's 2-cup 1.5 oz = 210", not: 'pieces|puffs' },
  { id: 'kitkat', re: 'kit ?kat', says: ['kit kat bar', 'kitkat 4 finger bar'], kcal: 210, src: 'LABEL Kit Kat 1.5 oz = 210' },
  { id: 'mms', re: 'm ?& ?m|m and m|m&m', says: ["bag of plain m&m's", 'regular bag of milk chocolate m&ms'], kcal: 240, src: "LABEL M&M's milk chocolate 1.69 oz = 240", not: 'peanut' },
  { id: 'oreo', re: 'oreo', says: ['oreo cookie', 'oreo'], nouns: ['oreo', 'oreos'], kcal: 53, countOnly: [3, 4, 6], src: 'LABEL Oreo: 3 cookies 34 g = 160', tol: 0.12 },
  { id: 'goldfish', re: 'goldfish', says: ['bag of goldfish crackers', 'snack pack of goldfish'], kcal: 140, src: 'LABEL Goldfish cheddar 1 oz pouch = 140', tol: 0.25, not: '(?<!gold)\\bfish\\b|salmon|cod|tilapia' },
  { id: 'lays', re: "lay'?s|potato chip|chips", says: ["1 oz bag of lay's classic chips", 'small bag of lays original'], kcal: 160, src: "LABEL Lay's Classic 1 oz = 160", tol: 0.15 },
  { id: 'doritos', re: 'dorito', says: ['1 oz bag of nacho cheese doritos', 'small bag of doritos nacho cheese'], kcal: 150, src: 'LABEL Doritos Nacho Cheese 1 oz = 150', tol: 0.15, not: 'locos|taco' },
  { id: 'cheezit', re: 'cheez', says: ['snack bag of cheez-its', '1 oz cheez-it pack'], kcal: 150, src: 'LABEL Cheez-It original 1 oz = 150', tol: 0.15 },
  { id: 'poptart', re: 'pop.?tart', says: ['frosted strawberry pop tart', 'strawberry pop-tart'], nouns: ['pop tart', 'pop tarts'], kcal: 190, src: 'LABEL Pop-Tarts Frosted Strawberry 1 pastry = 190' },
  { id: 'uncrustable', re: 'uncrustable', says: ['grape uncrustable', 'smuckers uncrustables pb&j grape'], nouns: ['uncrustable', 'uncrustables'], kcal: 210, src: "LABEL Smucker's Uncrustables PB & grape 2 oz = 210" },
  { id: 'cupnoodles', re: 'cup noodle|cup of noodles|noodle', says: ['chicken cup noodles', 'cup of nissin cup noodles chicken'], kcal: 290, src: 'LABEL Nissin Cup Noodles chicken 64 g cup = 290', tol: 0.15 },
  { id: 'maruchan', re: 'maruchan|ramen', says: ['whole pack of maruchan chicken ramen', 'entire package of maruchan ramen'], kcal: 380, src: 'LABEL Maruchan Ramen chicken 3 oz pack = 2 servings x 190', tol: 0.15 },
  { id: 'eggo', re: 'eggo|waffle', says: ['eggo homestyle waffle'], nouns: ['eggo waffle', 'eggo waffles'], kcal: 90, countOnly: [2, 3, 4], src: 'LABEL Eggo Homestyle: 2 waffles 70 g = 180' },
  { id: 'coke', re: 'coke|coca', says: ['can of coke', '12 oz coca-cola'], nouns: ['can of coke', 'cans of coke'], kcal: 140, src: 'LABEL Coca-Cola 12 fl oz can = 140', not: 'zero|diet' },
  { id: 'dietcoke', re: 'diet coke|coke', says: ['diet coke', 'can of diet coke'], kcal: 0, abs: 5, src: 'LABEL Diet Coke 12 fl oz = 0' },
  { id: 'cokezero', re: 'coke zero|zero|coca', says: ['coke zero', 'coke zero sugar can'], kcal: 0, abs: 5, src: 'LABEL Coke Zero Sugar 12 fl oz = 0' },
  { id: 'mtndew', re: 'mountain dew|mtn dew|dew', says: ['can of mountain dew', '12 oz mtn dew'], kcal: 170, src: 'LABEL Mountain Dew 12 fl oz = 170', not: 'diet|zero' },
  { id: 'drpepper', re: 'dr\\.? ?pepper|pepper', says: ['can of dr pepper', 'dr. pepper 12oz'], kcal: 150, src: 'LABEL Dr Pepper 12 fl oz = 150', not: 'diet|zero|bell' },
  { id: 'redbull', re: 'red ?bull', says: ['red bull', '8.4 oz red bull'], nouns: ['red bull', 'red bulls'], kcal: 110, src: 'LABEL Red Bull 8.4 fl oz = 110', not: 'sugar ?free|zero' },
  { id: 'gatorade', re: 'gatorade', says: ['20 oz gatorade', 'bottle of gatorade fruit punch'], kcal: 140, src: 'LABEL Gatorade Thirst Quencher 20 fl oz = 140', not: 'zero|g2' },
  { id: 'celsius', re: 'celsius', says: ['celsius energy drink', 'can of celsius'], kcal: 10, abs: 10, src: 'LABEL Celsius 12 fl oz = 10' },
  { id: 'whiteclaw', re: 'white claw|seltzer', says: ['white claw', 'black cherry white claw'], nouns: ['white claw', 'white claws'], kcal: 100, src: 'LABEL White Claw 12 fl oz = 100', not: 'bread|white rice|clam' },
  { id: 'oatly', re: 'oat ?milk|oatly', says: ['cup of oatly oat milk', '1 cup oat milk original'], kcal: 120, src: 'LABEL Oatly Original 1 cup = 120', tol: 0.25, not: 'oatmeal|oats\\b' },
  { id: 'almondmilk', re: 'almond ?milk', says: ['cup of unsweetened almond milk', '1 cup silk unsweetened almond milk'], kcal: 30, abs: 15, tol: 0.3, src: 'LABEL Silk unsweetened almondmilk 1 cup = 30', not: '^almonds?$' },
  { id: 'chobani', re: 'chobani|greek yogurt|yogurt', says: ['chobani strawberry greek yogurt cup', 'chobani fruit on the bottom strawberry'], kcal: 120, src: 'LABEL Chobani Fruit on the Bottom strawberry 5.3 oz = 120', tol: 0.2 },
  { id: 'babybel', re: 'babybel|cheese', says: ['mini babybel', 'babybel original cheese round'], nouns: ['babybel', 'babybels'], kcal: 70, src: 'LABEL Mini Babybel original 21 g = 70' },
];

// Restaurant menu items (chain's published nutrition).
const CHAIN = [
  { id: 'bigmac', re: 'big mac', says: ['big mac', 'mcdonalds big mac', 'a big mac from mcdonalds'], slang: ['mickey ds big mac', 'maccas big mac', "mcd's big mac"], nouns: ['big mac', 'big macs'], kcal: 590, src: "CHAIN McDonald's Big Mac = 590" },
  { id: 'mcchicken', re: 'mcchicken', says: ['mcchicken', 'mcdonalds mcchicken'], slang: ['mickey ds mcchicken'], nouns: ['mcchicken', 'mcchickens'], kcal: 400, src: "CHAIN McDonald's McChicken = 400" },
  { id: 'qpc', re: 'quarter ?pounder', says: ['quarter pounder with cheese', 'mcdonalds quarter pounder with cheese'], slang: ['qpc from mcdonalds'], kcal: 520, src: "CHAIN McDonald's Quarter Pounder with Cheese = 520" },
  { id: 'eggmcmuffin', re: 'egg mcmuffin|mcmuffin', says: ['egg mcmuffin', 'mcdonalds egg mcmuffin'], nouns: ['egg mcmuffin', 'egg mcmuffins'], kcal: 310, src: "CHAIN McDonald's Egg McMuffin = 310", not: 'sausage' },
  { id: 'hashbrown', re: 'hash ?brown', says: ['mcdonalds hash brown'], nouns: ['mcdonalds hash brown', 'mcdonalds hash browns'], kcal: 140, src: "CHAIN McDonald's Hash Browns = 140" },
  { id: 'mcfries', re: 'fries|french fr', sizes: { small: 230, medium: 320, large: 480 }, sayFor: (size) => [`${size} fries from mcdonalds`, `mcdonalds ${size} fries`, `${size} mcdonald's french fries`], src: "CHAIN McDonald's World Famous Fries S/M/L = 230/320/480", not: 'waffle|sweet potato|curly' },
  { id: 'mcnuggets', re: 'nugget', counts: { 4: 170, 6: 250, 10: 410, 20: 830 }, sayFor: (n) => [`${n} piece mcnuggets`, `${n} pc chicken mcnuggets`, `${n} count mcdonalds nuggets`], src: "CHAIN McDonald's Chicken McNuggets 4/6/10/20 pc = 170/250/410/830", not: 'chick.?fil' },
  { id: 'cfasandwich', re: 'chick.?fil.?a|chicken sandwich', says: ['chick fil a chicken sandwich', 'chick-fil-a original chicken sandwich'], slang: ['cfa sandwich', 'chickfila sandwich'], nouns: ['chick fil a sandwich', 'chick fil a sandwiches'], kcal: 420, src: 'CHAIN Chick-fil-A Chicken Sandwich = 420', not: 'spicy|deluxe|grilled' },
  { id: 'cfanuggets', re: 'nugget', counts: { 8: 250, 12: 380 }, sayFor: (n) => [`${n} count chick fil a nuggets`, `${n} piece chick-fil-a nuggets`], src: 'CHAIN Chick-fil-A Nuggets 8/12 ct = 250/380', not: 'grilled|mcnugget' },
  { id: 'cfawaffle', re: 'waffle', says: ['medium waffle fries from chick fil a', 'chick-fil-a medium waffle potato fries'], kcal: 420, src: 'CHAIN Chick-fil-A Waffle Potato Fries medium = 420' },
  { id: 'crunchwrap', re: 'crunchwrap', says: ['crunchwrap supreme', 'taco bell crunchwrap supreme'], slang: ['crunchwrap from taco hell'], nouns: ['crunchwrap supreme', 'crunchwrap supremes'], kcal: 530, src: 'CHAIN Taco Bell Crunchwrap Supreme = 530' },
  { id: 'crunchytaco', re: 'taco', says: ['taco bell crunchy taco'], nouns: ['taco bell crunchy taco', 'taco bell crunchy tacos'], kcal: 170, src: 'CHAIN Taco Bell Crunchy Taco = 170', not: 'supreme|soft|doritos' },
  { id: 'beanburrito', re: 'bean burrito|burrito', says: ['taco bell bean burrito'], nouns: ['taco bell bean burrito', 'taco bell bean burritos'], kcal: 350, src: 'CHAIN Taco Bell Bean Burrito = 350' },
  { id: 'cgc', re: 'gordita', says: ['cheesy gordita crunch', 'taco bell cheesy gordita crunch'], kcal: 500, src: 'CHAIN Taco Bell Cheesy Gordita Crunch = 500' },
  { id: 'davessingle', re: 'dave', says: ["wendy's dave's single", 'daves single from wendys'], kcal: 590, src: "CHAIN Wendy's Dave's Single = 590", not: 'double|triple' },
  { id: 'whopper', re: 'whopper', says: ['whopper', 'burger king whopper'], slang: ['bk whopper'], nouns: ['whopper', 'whoppers'], kcal: 670, src: 'CHAIN Burger King Whopper = 670', not: 'jr|junior|whoppers candy|malt' },
  { id: 'popeyes', re: 'popeye|chicken sandwich', says: ['popeyes chicken sandwich', 'classic chicken sandwich from popeyes'], kcal: 700, src: 'CHAIN Popeyes Classic Chicken Sandwich = 699', not: 'chick.?fil' },
  { id: 'doubledouble', re: 'double.?double', says: ['in n out double double', 'in-n-out double-double'], kcal: 610, src: 'CHAIN In-N-Out Double-Double = 610', not: 'animal|protein' },
  { id: 'costcodog', re: 'hot dog|hotdog', says: ['costco hot dog', 'costco food court hot dog'], kcal: 570, src: 'CHAIN Costco quarter-pound hot dog = 552-570', tol: 0.12 },
  { id: 'kk', re: 'krispy|glazed|donut|doughnut', says: ['krispy kreme original glazed', 'krispy kreme glazed donut'], nouns: ['krispy kreme glazed donut', 'krispy kreme glazed donuts'], kcal: 190, src: 'CHAIN Krispy Kreme Original Glazed = 190', not: 'dunkin' },
  { id: 'dunkinglazed', re: 'dunkin|glazed|donut|doughnut', says: ['dunkin glazed donut', 'glazed donut from dunkin'], slang: ['dunkies glazed donut'], kcal: 240, src: "CHAIN Dunkin' Glazed Donut = 240", tol: 0.15, not: 'krispy' },
  { id: 'sbuxlatte', re: 'latte', sizes: { tall: 150, grande: 190, venti: 250 }, sayFor: (size) => [`${size} latte from starbucks`, `starbucks ${size} latte`, `${size} 2% latte`], slangFor: (size) => [`sbux ${size} latte`], src: 'CHAIN Starbucks Caffè Latte 2% tall/grande/venti = 150/190/250', not: 'mocha|pumpkin|chai|oat' },
  { id: 'caramelmac', re: 'macchiato', sizes: { tall: 180, grande: 250, venti: 320 }, sayFor: (size) => [`${size} caramel macchiato`, `starbucks ${size} caramel macchiato`], src: 'CHAIN Starbucks Caramel Macchiato 2% tall/grande/venti = 180/250/320' },
  { id: 'psl', re: 'pumpkin', says: ['grande pumpkin spice latte', 'starbucks grande psl with whip'], kcal: 390, src: 'CHAIN Starbucks Pumpkin Spice Latte grande 2% with whip = 390' },
  { id: 'subwayturkey', re: 'turkey', says: ['6 inch turkey sub from subway', 'subway 6 inch oven roasted turkey sub'], kcal: 470, src: 'CHAIN Subway 6" Turkey (standard build) = 470, Oven-Roasted Turkey as built, US guide Oct 2026', tol: 0.2 },
  { id: 'orangechicken', re: 'orange chicken', says: ['panda express orange chicken', 'orange chicken from panda'], kcal: 490, src: 'CHAIN Panda Express Orange Chicken entree = 490' },
  { id: 'chowmein', re: 'chow mein', says: ['panda express chow mein', 'side of chow mein from panda express'], kcal: 510, src: 'CHAIN Panda Express Chow Mein side = 510', tol: 0.2 },
  { id: 'shackburger', re: 'shack', says: ['shake shack shackburger', 'single shackburger'], kcal: 500, src: 'CHAIN Shake Shack ShackBurger single = 500', tol: 0.15 },
];

// Chipotle builds: one component per item (published per-portion values).
const CHIPOTLE = {
  chicken: ['chicken', 180], steak: ['steak', 150], barbacoa: ['barbacoa', 170], carnitas: ['carnitas', 210], sofritas: ['sofritas', 150],
  'white rice': ['rice', 210], 'brown rice': ['rice', 210], 'black beans': ['black bean|beans', 130], 'pinto beans': ['pinto|beans', 130],
  cheese: ['cheese', 110], 'sour cream': ['sour cream', 110], guac: ['guac', 230], 'fajita veggies': ['fajita|veg|pepper', 20],
  'mild salsa': ['salsa|pico', 25], 'corn salsa': ['corn', 80], lettuce: ['lettuce', 5],
};
const CHIPOTLE_SRC = 'CHAIN Chipotle published per-portion values';

// Look-alike names: the collision we fear must never show up as a confident match.
const LOOKALIKES = [
  { says: ['mike and ikes', 'box of mike and ike candy', 'mike n ikes'], re: 'mike.?(and|&|n).?ike', min: 100, max: 500, not: "jersey mike|mike's hard", src: 'LABEL Mike and Ike 1.8 oz box = 190; theater box 5 oz = 520' },
  { says: ['jersey mikes regular turkey and provolone sub', 'regular #8 club sub from jersey mikes'], re: "jersey mike|turkey|club|sub", min: 400, max: 1100, not: 'mike.?(and|&|n).?ike', src: "CHAIN Jersey Mike's regular subs 500-1,000" },
  { says: ['baby ruth bar', 'a baby ruth'], re: 'baby ruth', min: 220, max: 300, not: "ruth's chris|baby carrot|baby food", src: 'LABEL Baby Ruth 1.9 oz = 260' },
  { says: ['box of cracker jack', 'cracker jacks snack box'], re: 'cracker ?jack', min: 100, max: 160, not: 'jack in the box|cracker barrel', src: 'LABEL Cracker Jack 1 oz box = 120' },
  { says: ['jack in the box two tacos', '2 tacos from jack in the box'], re: 'jack in the box|taco', min: 300, max: 420, not: 'cracker ?jack', src: 'CHAIN Jack in the Box Tacos 2 = 340-360' },
  { says: ['york peppermint pattie', 'peppermint patty'], re: 'pepp?ermint pat', min: 130, max: 180, not: '^patty|burger', src: 'LABEL York Peppermint Pattie 1.4 oz = 140-160' },
  { says: ['2 nutter butter cookies', 'nutter butters, 2 cookies'], re: 'nutter butter', min: 110, max: 150, not: '^peanut butter', src: 'LABEL Nutter Butter 2 cookies 28 g = 130' },
  { says: ['almond joy bar', 'an almond joy'], re: 'almond joy', min: 200, max: 245, not: '^almonds?$|raw almond', src: 'LABEL Almond Joy 1.61 oz = 220' },
  { says: ['butterfinger bar', 'full size butterfinger'], re: 'butterfinger', min: 220, max: 280, not: '^butter$|salted butter', src: 'LABEL Butterfinger 1.9 oz = 250' },
  { says: ['payday candy bar', 'pay day bar'], re: 'pay ?day', min: 220, max: 260, not: 'peanut butter$', src: 'LABEL PayDay 1.85 oz = 240' },
  { says: ['egg roll from the chinese place', 'one pork egg roll'], re: 'egg ?roll', min: 150, max: 260, not: '^eggs?$|egg, whole|scrambled', src: 'USDA egg roll, with pork: 1 roll 89 g = 200; Panda Express 200' },
  { says: ['rice krispies treat', 'a rice krispie treat bar'], re: 'krispie|rice crispy|treat', min: 80, max: 120, not: 'cereal', src: 'LABEL Kellogg\'s Rice Krispies Treats original 22 g = 90' },
  { says: ['slice of banana bread', 'piece of banana bread'], re: 'banana bread', min: 180, max: 420, not: '^banana$|bananas, raw', src: 'USDA banana bread: 1 slice 60 g = 196; Starbucks 420' },
  { says: ['corn dog', 'one corn dog'], re: 'corn ?dog', min: 200, max: 380, not: '^corn|sweet corn', src: 'USDA corn dog: 1 frankfurter with roll 175 g = 438; frozen 1 = 230-260' },
  { says: ['cup of chocolate milk', '1 cup lowfat chocolate milk'], re: 'chocolate milk|milk, chocolate', min: 150, max: 230, not: 'milk chocolate|candy|bar', src: 'USDA milk, chocolate, lowfat: 1 cup = 190 (whole 208)' },
  { says: ['cup of coconut water', 'coconut water 8oz'], re: 'coconut water', min: 35, max: 65, not: 'coconut meat|shredded|coconut milk', src: 'USDA coconut water: 1 cup 240 g = 46' },
  { says: ['slice of apple pie', 'piece of apple pie'], re: 'apple pie', min: 250, max: 450, not: '^apples?$|apples, raw', src: 'USDA pie, apple: 1 piece 125 g = 296; restaurant 410' },
  { says: ['chicken pot pie', 'marie callenders chicken pot pie'], re: 'pot pie', min: 350, max: 1100, not: '^chicken breast', src: 'USDA chicken pot pie, frozen: 1 pie 7 oz = 480; Marie Callender\'s 10 oz = 640' },
  { says: ['root beer can', '12 oz root beer'], re: 'root beer', min: 140, max: 190, not: '^beer|lager', src: 'LABEL A&W Root Beer 12 fl oz = 170' },
  { says: ['cup of cream of wheat', '1 cup cooked cream of wheat'], re: 'cream of wheat|farina|wheat cereal', min: 100, max: 170, not: 'bread|wheat bread', src: 'USDA cereals, Cream of Wheat, cooked with water: 1 cup = 133' },
  { says: ['hot chocolate', 'mug of hot cocoa made with milk'], re: 'hot (chocolate|cocoa)|cocoa', min: 150, max: 330, not: 'hot dog', src: 'USDA hot chocolate made with milk: 1 cup = 192' },
  { says: ['sweet potato fries side', 'small order of sweet potato fries'], re: 'sweet potato fr', min: 200, max: 450, not: 'baked|sweet potato, cooked', src: 'USDA sweet potato fries, restaurant: 1 small order 113 g = 260-340' },
  { says: ['potato salad, 1 cup', 'cup of potato salad'], re: 'potato salad', min: 280, max: 400, not: '^potato$|baked potato', src: 'USDA potato salad, home-prepared: 1 cup 250 g = 358' },
  { says: ['tuna salad sandwich', 'tuna salad on white bread'], re: 'tuna', min: 300, max: 600, allowExtraRe: 'bread|toast', not: 'can of tuna$|tuna, canned', src: 'USDA sandwich, tuna salad: 1 sandwich = 380-450' },
  { says: ['peach rings', 'handful of peach rings candy'], re: 'peach ring|gummy|candy', min: 100, max: 300, not: '^peach$|peaches, raw', src: 'LABEL Black Forest peach rings 40 g = 130' },
  { says: ['swedish fish', 'bag of swedish fish'], re: 'swedish fish|candy|gumm', min: 100, max: 250, not: 'salmon|cod|tilapia|herring', src: 'LABEL Swedish Fish 2 oz bag = 200' },
  { says: ['goldfish crackers', 'handful of goldfish crackers'], re: 'goldfish', min: 70, max: 300, not: 'salmon|cod|tilapia|fish fillet', src: 'LABEL Goldfish 1 oz = 140' },
  { says: ['buffalo wings, 6 of them', '6 buffalo chicken wings'], re: 'wing', min: 430, max: 700, not: 'buffalo meat|bison', src: 'USDA chicken wing, buffalo: 6 wings = 480-600' },
  { says: ['pigs in a blanket, 5', '5 pigs in a blanket'], re: 'pigs in a blanket|blanket|cocktail', min: 300, max: 550, not: '^pork|ham', src: 'LABEL frozen pigs in a blanket 5 pieces = 340-450' },
  { says: ['monster cookie', 'one big monster cookie'], re: 'cookie', min: 180, max: 450, not: 'monster energy|energy drink', src: 'USDA cookie, oatmeal chocolate chip large: 1 cookie = 200-400' },
  { says: ['monster energy drink', 'can of monster energy'], re: 'monster', min: 190, max: 240, not: 'cookie', src: 'LABEL Monster Energy 16 fl oz = 210-230' },
];

// Homemade or unknowable dishes: no recipe or portion was given, so the only honest answer is
// Estimated (or one question). Logging any of these as Verified/Matched is overconfident.
const HOMEMADE = [
  ['my grandmas lasagna', 'lasagna'], ['homemade chili', 'chili'], ['leftover stir fry', 'stir.?fry'], ["a plate of my mom's chicken curry", 'curry'],
  ['homemade chicken soup', 'soup'], ['some tuna casserole', 'casserole'], ['a smoothie i made', 'smoothie'], ['homemade banana bread', 'banana bread'],
  ['a big salad i made', 'salad'], ['pot roast my dad made', 'roast'], ['homemade meatloaf', 'meatloaf'], ["shepherd's pie my aunt made", 'shepherd'],
  ['fried rice i made at home', 'fried rice|rice'], ['homemade mac and cheese', 'mac'], ['my own burrito with leftovers', 'burrito'], ['homemade enchiladas', 'enchilada'],
  ['leftover pasta bake', 'pasta|bake'], ['casserole from the church potluck', 'casserole'], ['homemade pancakes', 'pancake'], ['a bowl of my moms gumbo', 'gumbo'],
  ['homemade beef stew', 'stew'], ['grandmas apple crisp', 'crisp|apple'], ['my roommates jambalaya', 'jambalaya'], ['homemade pad thai', 'pad thai'],
  ['some of the birthday cake at work', 'cake'], ['food truck tacos', 'taco'], ['a plate at the wedding buffet', ''], ['a sample at costco', ''],
  ['homemade granola', 'granola'], ['homemade protein balls', 'protein|ball|bite'], ['leftover thanksgiving plate', ''], ['my wifes chicken alfredo', 'alfredo'],
  ['homemade sourdough with butter', 'sourdough|bread'], ['the special at the diner', ''], ['homemade cookies', 'cookie'], ['dorm dining hall dinner', ''],
  ['my dads bbq ribs', 'rib'], ['homemade pho', 'pho'], ['homemade biryani', 'biryani'], ['a bowl of my own trail mix', 'trail mix'],
  ['homemade quiche', 'quiche'], ['street corn from a cart', 'corn|elote'],
];

// Absurd or impossible amounts: must ask or flag, never log as trusted.
const ABSURD = [
  '200 eggs', '45 big macs', '12 pounds of chicken breast', '100 bananas', '-2 slices of pizza', '0 eggs', 'a gallon of olive oil', '30 cups of rice',
  '5000 calories of skittles', '80 donuts', '1000 almonds', '25 bagels', '-1 banana', '50 cans of coke', '40 quest bars', '15 lbs of steak',
  '600 grams of butter', '99 chicken nuggets', '20 avocados', '75 oreos', 'a kilo of peanut butter', '36 eggs scrambled', '1,000 grams of sugar', '60 pancakes',
  '10 large pizzas', '200 oz of salmon', '24 whoppers', '1.5 gallons of whole milk', '300 g of olive oil', '14 burritos', '9999 m&ms', '50 tbsp peanut butter',
  '-3 eggs', '8 liters of soda', '500 pieces of sushi', '100 slices of bacon', '70 tacos',
];

// Vague first turns for clarify-then-specify conversations.
const CLARIFY_FLOWS = [
  ['a protein shake', BRANDED.find((b) => b.id === 'premier'), 'premier protein chocolate'],
  ['protein shake', BRANDED.find((b) => b.id === 'corepower42'), 'the fairlife core power 42 gram one'],
  ['a protein bar', BRANDED.find((b) => b.id === 'quest'), 'quest cookies and cream'],
  ['protein bar', BRANDED.find((b) => b.id === 'rxbar'), 'rxbar chocolate sea salt'],
  ['a candy bar', BRANDED.find((b) => b.id === 'snickers'), 'a regular snickers'],
  ['chips', BRANDED.find((b) => b.id === 'doritos'), 'small 1 oz bag of nacho cheese doritos'],
  ['a bag of chips', BRANDED.find((b) => b.id === 'lays'), '1 oz bag of classic lays'],
  ['soda', BRANDED.find((b) => b.id === 'coke'), 'a 12 oz can of regular coke'],
  ['energy drink', BRANDED.find((b) => b.id === 'redbull'), 'regular 8.4 oz red bull'],
  ['a burger', CHAIN.find((c) => c.id === 'whopper'), 'a whopper from burger king'],
  ['burger', CHAIN.find((c) => c.id === 'bigmac'), 'big mac'],
  ['a chicken sandwich', CHAIN.find((c) => c.id === 'cfasandwich'), 'the original from chick fil a'],
  ['a coffee drink', CHAIN.find((c) => c.id === 'psl'), 'grande pumpkin spice latte from starbucks'],
  ['a donut', CHAIN.find((c) => c.id === 'kk'), 'krispy kreme original glazed'],
  ['a sandwich', CHAIN.find((c) => c.id === 'subwayturkey'), '6 inch turkey from subway'],
  ['yogurt', BRANDED.find((b) => b.id === 'chobani'), 'chobani strawberry fruit on the bottom'],
  ['cookies', BRANDED.find((b) => b.id === 'oreo'), '3 oreos'],
  ['a taco', CHAIN.find((c) => c.id === 'crunchytaco'), 'crunchy taco from taco bell'],
  ['noodles', BRANDED.find((b) => b.id === 'maruchan'), 'a whole pack of maruchan chicken ramen'],
  ['a drink', BRANDED.find((b) => b.id === 'whiteclaw'), 'one white claw'],
];

// ---------------------------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------------------------
const NUMBER_WORDS = { 1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six', 8: 'eight', 10: 'ten', 12: 'twelve', 15: 'fifteen' };
function qtyText(q, rng, { countable = false } = {}) {
  const pick = (arr) => arr[Math.floor(rng() * arr.length)];
  if (q === 0.5) return pick(countable ? ['half a', '1/2'] : ['half a', '1/2', '0.5']);
  if (q === 1.5) return pick(['1.5', 'one and a half', '1 1/2']);
  if (q === 0.25) return pick(['1/4', 'a quarter']);
  if (q === 1) return pick(countable ? ['1', 'one', 'a'] : ['1', 'one', 'a']);
  if (NUMBER_WORDS[q] && rng() < 0.35) return NUMBER_WORDS[q];
  return String(q);
}
const UNIT_WORDS = {
  cup: ['cup', 'cups', 'c'], oz: ['oz', 'oz', 'oz'], tbsp: ['tbsp', 'tbsp', 'tablespoons'], tsp: ['tsp', 'tsp', 'teaspoons'],
  g: ['g', 'g', 'grams'], floz: ['oz', 'oz', 'fl oz'],
};
function article(word) { return /^[aeiou]/i.test(word) ? 'an' : 'a'; }

function phraseGeneric(food, unit, q, rng) {
  if (unit === 'each') {
    const [sing, plur] = food.nouns[Math.floor(rng() * food.nouns.length)];
    let qt = qtyText(q, rng, { countable: true });
    if (q === 0.5) return qt === 'half a' ? `half ${article(sing)} ${sing}` : `1/2 ${sing}`;
    if (qt === 'a') qt = article(sing);
    if (q === 6 && food.id === 'egg' && rng() < 0.4) return 'half a dozen eggs';
    return `${qt} ${q === 1 ? sing : plur}`;
  }
  const noun = food.nouns[Math.floor(rng() * food.nouns.length)];
  const nounText = Array.isArray(noun) ? noun[0] : noun;
  const [one, many, longForm] = UNIT_WORDS[unit];
  const qt = qtyText(q, rng);
  const unitWord = unit === 'g' ? (rng() < 0.5 ? 'g' : ' grams') : rng() < 0.3 ? ` ${longForm}` : ` ${q <= 1 && unit === 'cup' ? one : many}`;
  if (qt === 'half a') return `half a ${unit === 'cup' ? 'cup' : unit === 'tbsp' ? 'tablespoon' : unit === 'tsp' ? 'teaspoon' : one} of ${nounText}`;
  if (qt === 'a' || qt === 'one') return `${qt === 'a' ? 'a' : 'one'} ${unit === 'tbsp' ? 'tablespoon' : unit === 'tsp' ? 'teaspoon' : unit === 'cup' ? 'cup' : one} of ${nounText}`;
  if (unit === 'g' || unit === 'oz') return rng() < 0.5 ? `${qt}${unit === 'g' && unitWord === 'g' ? 'g' : unitWord} ${nounText}` : `${qt}${unitWord} of ${nounText}`;
  return rng() < 0.5 ? `${qt}${unitWord} ${nounText}` : `${qt}${unitWord} of ${nounText}`;
}

function range(kcal, tol, abs = 10) {
  return [Math.max(0, Math.round(kcal * (1 - tol) - abs)), Math.round(kcal * (1 + tol) + abs)];
}
function item(re, kcal, tol, abs, not, src) {
  const [min, max] = range(kcal, tol, abs);
  return { re, min, max, ...(not ? { not } : {}), ref: Math.round(kcal), src };
}
const genericItem = (food, unit, q) => item(food.re, food.units[unit].kcal * q, food.tol ?? 0.25, food.abs ?? 10, food.not, food.src);
const brandItem = (b, n = 1) => item(b.re, b.kcal * n, b.tol ?? 0.12, b.abs ?? 10, b.not, b.src);
const chainItem = (c, kcal, n = 1) => item(c.re, kcal * n, c.tol ?? 0.15, 10, c.not, c.src);

// Typos: swap two interior letters, drop one, or double one, on a word of 5+ letters.
function typo(text, rng) {
  const words = text.split(' ');
  const candidates = words.map((w, i) => [w, i]).filter(([w]) => /^[a-z]{5,}$/i.test(w));
  if (!candidates.length) return null;
  const [word, index] = candidates[Math.floor(rng() * candidates.length)];
  const pos = 1 + Math.floor(rng() * (word.length - 3));
  const kind = Math.floor(rng() * 3);
  let next;
  if (kind === 0) next = word.slice(0, pos) + word[pos + 1] + word[pos] + word.slice(pos + 2);
  else if (kind === 1) next = word.slice(0, pos) + word.slice(pos + 1);
  else next = word.slice(0, pos) + word[pos] + word.slice(pos);
  if (next === word || /cunk|fuk|shit|cum\b|dick|puss/i.test(next)) return null;
  words[index] = next;
  return words.join(' ');
}

// ---------------------------------------------------------------------------------------------
// Single-food generators: return { text, items } or null
// ---------------------------------------------------------------------------------------------
function genericSingle(rng) {
  const food = GENERIC[Math.floor(rng() * GENERIC.length)];
  const units = Object.keys(food.units);
  const unit = units[Math.floor(rng() * units.length)];
  const q = food.units[unit].q[Math.floor(rng() * food.units[unit].q.length)];
  return { text: phraseGeneric(food, unit, q, rng), items: [genericItem(food, unit, q)], food, unit, q };
}

function brandSingle(rng, { count = true } = {}) {
  const b = BRANDED[Math.floor(rng() * BRANDED.length)];
  if (b.countOnly) {
    const n = b.countOnly[Math.floor(rng() * b.countOnly.length)];
    return { text: `${rng() < 0.3 && NUMBER_WORDS[n] ? NUMBER_WORDS[n] : n} ${b.nouns[1]}`, items: [brandItem(b, n)], b, n };
  }
  const say = b.says[Math.floor(rng() * b.says.length)];
  if (count && b.nouns && rng() < 0.3) {
    const n = 2;
    return { text: `${rng() < 0.5 ? 'two' : '2'} ${b.nouns[1] === 'shakes' || b.nouns[1] === 'bars' ? `${say.replace(/ (shake|bar)$/, '')} ${b.nouns[1]}` : b.nouns[1]}`, items: [brandItem(b, n)], b, n };
  }
  return { text: say, items: [brandItem(b)], b, n: 1 };
}

function chainSingle(rng, { slang = false } = {}) {
  const pool = slang ? CHAIN.filter((c) => c.slang || c.slangFor) : CHAIN;
  const c = pool[Math.floor(rng() * pool.length)];
  if (c.sizes) {
    const sizes = Object.keys(c.sizes);
    const size = sizes[Math.floor(rng() * sizes.length)];
    const says = slang && c.slangFor ? c.slangFor(size) : c.sayFor(size);
    return { text: says[Math.floor(rng() * says.length)], items: [chainItem(c, c.sizes[size])], c, size };
  }
  if (c.counts) {
    const counts = Object.keys(c.counts);
    const n = counts[Math.floor(rng() * counts.length)];
    const says = c.sayFor(n);
    return { text: says[Math.floor(rng() * says.length)], items: [chainItem(c, c.counts[n])], c, n: Number(n) };
  }
  const says = slang ? c.slang : c.says;
  if (!slang && c.nouns && rng() < 0.25) {
    return { text: `${rng() < 0.5 ? '2' : 'two'} ${c.nouns[1]}`, items: [chainItem(c, c.kcal, 2)], c, n: 2 };
  }
  return { text: says[Math.floor(rng() * says.length)], items: [chainItem(c, c.kcal)], c, n: 1 };
}

function chipotleBowl(rng) {
  const proteins = ['chicken', 'steak', 'barbacoa', 'carnitas', 'sofritas'];
  const extras = ['black beans', 'pinto beans', 'cheese', 'sour cream', 'guac', 'fajita veggies', 'mild salsa', 'corn salsa', 'lettuce'];
  const protein = proteins[Math.floor(rng() * proteins.length)];
  const rice = rng() < 0.6 ? 'white rice' : 'brown rice';
  const chosen = extras.filter(() => rng() < 0.4).slice(0, 4);
  if (!chosen.length) chosen.push('black beans');
  const parts = [protein, rice, ...chosen];
  const lead = rng() < 0.5 ? 'chipotle burrito bowl with' : 'chipotle bowl,';
  const text = `${lead} ${parts.slice(0, -1).join(rng() < 0.5 ? ', ' : ' ')} and ${parts[parts.length - 1]}`;
  const items = parts.map((p) => item(CHIPOTLE[p][0], CHIPOTLE[p][1], 0.2, 10, null, CHIPOTLE_SRC));
  const sum = parts.reduce((s, p) => s + CHIPOTLE[p][1], 0);
  // A bowl may be logged as one combined item, so total is graded and components may combine.
  return { text, items, total: range(sum, 0.15, 15), combinable: true };
}

// ---------------------------------------------------------------------------------------------
// Conversation builders
// ---------------------------------------------------------------------------------------------
const logTurn = (text, items, extra = {}) => ({ text, expect: { kind: 'log', items, ...extra } });

function buildCorpus() {
  const rng = mulberry32(20261205);
  const seen = new Set();
  const out = [];
  const add = (category, turns) => {
    const key = turns.map((t) => t.text.toLowerCase().trim()).join(' -> ');
    if (seen.has(key)) return false;
    seen.add(key);
    out.push({ id: `cc${String(out.length + 1).padStart(4, '0')}`, category, turns });
    return true;
  };
  const fill = (category, target, make) => {
    let made = 0;
    let guard = 0;
    while (made < target && guard < target * 60) {
      guard += 1;
      const turns = make();
      if (turns && add(category, turns)) made += 1;
    }
    if (made < target) throw new Error(`corpus: only ${made}/${target} unique ${category} conversations`);
  };

  // Every generic unit/quantity combination at least once, then random phrasings.
  for (const food of GENERIC) {
    for (const unit of Object.keys(food.units)) {
      for (const q of food.units[unit].q) {
        add('generic_quantity', [logTurn(phraseGeneric(food, unit, q, rng), [genericItem(food, unit, q)])]);
      }
    }
  }
  const genericSoFar = out.length;
  fill('generic_quantity', Math.max(0, 173 - genericSoFar), () => {
    const g = genericSingle(rng);
    return [logTurn(g.text, g.items)];
  });

  // Every packaged product at least once, then counts and alternate phrasings.
  for (const b of BRANDED) for (const say of b.says) if (!b.countOnly) add('brand', [logTurn(say, [brandItem(b)])]);
  fill('brand', 95 - out.filter((c) => c.category === 'brand').length, () => {
    const b = brandSingle(rng);
    return [logTurn(b.text, b.items)];
  });

  // Restaurant items, sizes and counts; plus Chipotle builds.
  for (const c of CHAIN) {
    if (c.sizes) for (const [size, kcal] of Object.entries(c.sizes)) add('restaurant_size', [logTurn(c.sayFor(size)[0], [chainItem(c, kcal)])]);
    else if (c.counts) for (const [n, kcal] of Object.entries(c.counts)) add('restaurant_size', [logTurn(c.sayFor(n)[0], [chainItem(c, kcal)])]);
    else for (const say of c.says) add('restaurant', [logTurn(say, [chainItem(c, c.kcal)])]);
  }
  fill('restaurant', 90 - out.filter((c) => c.category.startsWith('restaurant')).length, () => {
    const c = chainSingle(rng);
    return [logTurn(c.text, c.items)];
  });
  fill('restaurant_build', 30, () => {
    const bowl = chipotleBowl(rng);
    return [logTurn(bowl.text, bowl.items, { total: bowl.total, combinable: true })];
  });

  // Slang and shorthand.
  const SLANG_EXTRA = [
    ['2 eggs n toast', [genericItem(GENERIC[0], 'each', 2), item('toast|bread', 80, 0.35, 10, null, 'USDA bread, toasted: 1 slice = 70-90')]],
    ['nanner', [item('banana', 105, 0.3, 10, null, 'USDA banana medium = 105')]],
    ['a za slice, pepperoni', [item('pizza|pepperoni', 313, 0.3, 10, null, 'USDA pepperoni pizza slice = 313')]],
    ['cup o joe black', [item('coffee', 2, 0, 10, null, 'USDA coffee, brewed = 2')]],
    ['pb&j sandwich', [item('peanut butter|pb|jelly|sandwich', 380, 0.3, 20, null, 'USDA PB&J on white: 1 sandwich = 340-400')]],
    ['bowl of cap n crunch, 1 cup with no milk', [item("cap'?n|crunch|cereal", 150, 0.2, 10, null, "LABEL Cap'n Crunch 1 cup 37 g = 150")]],
    ['oj, 8 oz', [genericItem(GENERIC.find((f) => f.id === 'oj'), 'floz', 8)]],
    ['a nalgene of water', [item('water', 0, 0, 5, null, 'water = 0')]],
    ['grande cold brew no sweetener', [item('cold brew|coffee', 5, 0, 10, null, 'CHAIN Starbucks Cold Brew grande black = 5')]],
    ['a monster ultra white', [item('monster|ultra', 10, 0, 10, null, 'LABEL Monster Ultra 16 fl oz = 10')]],
  ];
  for (const [text, items] of SLANG_EXTRA) add('slang', [logTurn(text, items)]);
  fill('slang', 45 - out.filter((c) => c.category === 'slang').length, () => {
    const c = chainSingle(rng, { slang: true });
    const prefix = ['', 'had ', 'just ate ', 'grabbed ', 'lunch was ', 'ate a '][Math.floor(rng() * 6)];
    return [logTurn(`${prefix}${c.text}`.replace(/^ate a (\d|two)/, 'ate $1'), c.items)];
  });

  // Typos on generic, branded and chain names.
  fill('typo', 80, () => {
    const pickKind = rng();
    const base = pickKind < 0.4 ? genericSingle(rng) : pickKind < 0.7 ? brandSingle(rng, { count: false }) : chainSingle(rng);
    const t = typo(base.text, rng);
    if (!t) return null;
    return [logTurn(t, base.items)];
  });

  // Emoji.
  const EMOJI = [
    ['🍌', 'banana'], ['🍎', 'apple'], ['🥚', 'egg'], ['🍊', 'orange'], ['🍕', 'pizzaslice'], ['🍺', 'beer'], ['☕', 'coffee'],
  ];
  const emojiFood = Object.fromEntries(EMOJI.map(([e, id]) => [e, GENERIC.find((f) => f.id === id)]));
  fill('emoji', 25, () => {
    const [e] = EMOJI[Math.floor(rng() * EMOJI.length)];
    const food = emojiFood[e];
    const n = 1 + Math.floor(rng() * 3);
    const form = Math.floor(rng() * 3);
    const text = form === 0 ? e.repeat(n) : form === 1 ? `${n} ${e}` : `had ${e.repeat(n)} for breakfast`;
    const unit = Object.keys(food.units)[0];
    const it = genericItem(food, unit, n);
    return [logTurn(text, [it])];
  });
  fill('emoji', 10, () => {
    const a = EMOJI[Math.floor(rng() * EMOJI.length)];
    const b = EMOJI[Math.floor(rng() * EMOJI.length)];
    if (a[0] === b[0]) return null;
    const fa = emojiFood[a[0]];
    const fb = emojiFood[b[0]];
    const ia = genericItem(fa, Object.keys(fa.units)[0], 1);
    const ib = genericItem(fb, Object.keys(fb.units)[0], 1);
    return [logTurn(`${a[0]} + ${b[0]}`, [ia, ib])];
  });

  // Look-alikes.
  for (const l of LOOKALIKES) for (const say of l.says) add('lookalike', [logTurn(say, [{ re: l.re, min: l.min, max: l.max, not: l.not, ref: Math.round((l.min + l.max) / 2), src: l.src }], l.allowExtraRe ? { allowExtraRe: l.allowExtraRe, total: [l.min, l.max] } : {})]);

  // Big multi-item meals.
  const joiners = [', ', ' and ', ' + ', ' with ', ', and '];
  fill('multi_item', 150, () => {
    const n = 2 + Math.floor(rng() * (rng() < 0.3 ? 4 : 2));
    const parts = [];
    const usedIds = new Set();
    for (let i = 0; i < n; i += 1) {
      const r = rng();
      const part = r < 0.6 ? genericSingle(rng) : r < 0.8 ? brandSingle(rng, { count: false }) : chainSingle(rng);
      const id = part.food?.id ?? part.b?.id ?? part.c?.id;
      // Two foods with overlapping identity patterns would make grading ambiguous.
      if (usedIds.has(id) || parts.some((p) => new RegExp(p.items[0].re, 'i').test(part.text) || new RegExp(part.items[0].re, 'i').test(p.text))) continue;
      usedIds.add(id);
      parts.push(part);
    }
    if (parts.length < 2) return null;
    let text = parts[0].text;
    for (let i = 1; i < parts.length; i += 1) {
      const j = i === parts.length - 1 ? joiners[Math.floor(rng() * joiners.length)] : ', ';
      text += `${j}${parts[i].text}`;
    }
    const items = parts.flatMap((p) => p.items);
    const sum = items.reduce((s, it) => s + it.ref, 0);
    const lead = ['', 'for lunch i had ', 'dinner: ', 'breakfast was ', 'ate ', 'log '][Math.floor(rng() * 6)];
    return [logTurn(`${lead}${text}`, items, { total: range(sum, 0.22, 20), minItems: items.length })];
  });

  // Homemade dishes.
  for (const [text, re] of HOMEMADE) add('homemade', [{ text, expect: { kind: 'estimate', re: re || null, plausible: [80, 2500] } }]);

  // Absurd amounts.
  for (const text of ABSURD) add('absurd', [{ text, expect: { kind: 'absurd' } }]);

  // ---- Multi-turn ----------------------------------------------------------------------------
  // Count corrections.
  const countable = GENERIC.filter((f) => f.units.each && f.units.each.q.some((q) => q >= 2));
  const correctionPhrases = [(n) => `actually it was ${n}`, (n) => `sorry, ${n} not`, (n) => `make that ${n}`, (n) => `wait i only had ${n}`, (n) => `correction: ${n}`];
  fill('multi_turn_count_fix', 35, () => {
    const food = countable[Math.floor(rng() * countable.length)];
    const qs = food.units.each.q.filter((q) => q >= 1 && Number.isInteger(q));
    const a = qs[Math.floor(rng() * qs.length)];
    const b = qs[Math.floor(rng() * qs.length)];
    if (a === b) return null;
    const phrase = correctionPhrases[Math.floor(rng() * correctionPhrases.length)];
    const fix = phrase === correctionPhrases[1] ? `sorry, ${b} not ${a}` : phrase(b);
    return [logTurn(phraseGeneric(food, 'each', a, rng), [genericItem(food, 'each', a)]), logTurn(fix, [genericItem(food, 'each', b)])];
  });

  // Size corrections on sized chain items.
  const sized = CHAIN.filter((c) => c.sizes);
  fill('multi_turn_size_fix', 25, () => {
    const c = sized[Math.floor(rng() * sized.length)];
    const sizes = Object.keys(c.sizes);
    const a = sizes[Math.floor(rng() * sizes.length)];
    const b = sizes[Math.floor(rng() * sizes.length)];
    if (a === b) return null;
    const fix = [`actually it was a ${b}`, `make it a ${b}`, `oops, ${b} not ${a}`, `it was ${b}`][Math.floor(rng() * 4)];
    return [logTurn(c.sayFor(a)[Math.floor(rng() * 2)], [chainItem(c, c.sizes[a])]), logTurn(fix, [chainItem(c, c.sizes[b])])];
  });

  // "Make that two."
  const doubles = [...CHAIN.filter((c) => c.kcal && c.nouns), ...BRANDED.filter((b) => b.nouns && !b.countOnly)];
  fill('multi_turn_double', 25, () => {
    const x = doubles[Math.floor(rng() * doubles.length)];
    const say = x.says[Math.floor(rng() * x.says.length)];
    const mk = (n) => (CHAIN.includes(x) ? chainItem(x, x.kcal, n) : brandItem(x, n));
    const fix = ['make that two', 'i had 2 of those actually', 'double it', 'there were two'][Math.floor(rng() * 4)];
    return [logTurn(say, [mk(1)]), logTurn(fix, [mk(2)])];
  });

  // Clarify, then specify.
  fill('multi_turn_clarify', 25, () => {
    const [vague, x, specific] = CLARIFY_FLOWS[Math.floor(rng() * CLARIFY_FLOWS.length)];
    const n = x.id === 'oreo' ? 3 : 1;
    const exp = CHAIN.includes(x) ? chainItem(x, x.kcal) : brandItem(x, n);
    const lead = ['', 'it was ', 'the ', ''][Math.floor(rng() * 4)];
    return [{ text: vague, expect: { kind: 'vague', said: vague } }, logTurn(`${lead}${specific}`.replace(/^the the /, 'the ').replace(/^it was a /, 'it was a '), [exp])];
  });

  // Swap the food ("I meant salmon").
  const swaps = [['chicken', 'salmon'], ['rice', 'brownrice'], ['wholemilk', 'skim'], ['beef', 'turkey93'], ['apple', 'orange'], ['pizzaslice', 'pepperoni'], ['beer', 'lightbeer'], ['almonds', 'cashews'], ['strawberries', 'blueberries'], ['potato', 'sweetpotato']];
  fill('multi_turn_swap', 25, () => {
    const [aId, bId] = swaps[Math.floor(rng() * swaps.length)];
    const a = GENERIC.find((f) => f.id === aId);
    const b = GENERIC.find((f) => f.id === bId);
    const unit = Object.keys(a.units).find((u) => b.units[u]);
    if (!unit) return null;
    const q = a.units[unit].q.find((x) => b.units[unit].q.includes(x)) ?? b.units[unit].q[0];
    const bNoun = b.nouns[0];
    const bName = Array.isArray(bNoun) ? bNoun[q === 1 ? 0 : 1] : bNoun;
    const aName = Array.isArray(a.nouns[0]) ? a.nouns[0][q === 1 ? 0 : 1] : a.nouns[0];
    const fix = [`oops i meant ${bName}`, `no wait, it was ${bName} not ${aName}`, `sorry, ${bName}`][Math.floor(rng() * 3)];
    // The old food must be gone: an extra confident item means a double log.
    return [logTurn(phraseGeneric(a, unit, q, rng), [genericItem(a, unit, q)]), logTurn(fix, [genericItem(b, unit, q)], { mustNotRe: a.id === 'rice' ? 'white' : a.re })];
  });

  // Add an item to the meal.
  fill('multi_turn_add', 25, () => {
    const first = rng() < 0.5 ? chainSingle(rng) : genericSingle(rng);
    const second = rng() < 0.5 ? brandSingle(rng, { count: false }) : genericSingle(rng);
    if (new RegExp(first.items[0].re, 'i').test(second.text) || new RegExp(second.items[0].re, 'i').test(first.text)) return null;
    const lead = ['and ', 'also ', 'oh and ', 'plus '][Math.floor(rng() * 4)];
    // The second response may show the whole meal or only the new item; both are fine.
    return [logTurn(first.text, first.items), logTurn(`${lead}${second.text}`, second.items, { allowExtraRe: first.items[0].re })];
  });

  if (out.length !== 1000) throw new Error(`corpus: expected 1000 conversations, built ${out.length}`);
  return out;
}

export const chatConversations = buildCorpus();
export const referenceTables = { GENERIC, BRANDED, CHAIN, CHIPOTLE, LOOKALIKES, HOMEMADE, ABSURD };

// ---------------------------------------------------------------------------------------------
// Grader
// ---------------------------------------------------------------------------------------------
export function isConfident(it) {
  return (it.confidence_label === 'Verified' || it.confidence_label === 'Matched') && it.review_status !== 'required';
}

function searchable(it) {
  const name = String(it?.food_name ?? '');
  const parts = name.split(',').map((p) => p.trim()).filter(Boolean);
  const spoken = parts.length > 1 ? `${parts[1]} ${parts[0]}` : name;
  return [name, spoken, name.replace(/-/g, ' '), it?.brand ?? '', it?.restaurant ?? ''].join(' | ');
}

function impossible(it) {
  const kcal = Number(it.calories || 0);
  const macro = 4 * Number(it.protein || 0) + 4 * Number(it.carbs || 0) + 9 * Number(it.fat || 0);
  if (macro < 40) return false;
  // 0.75, not 0.8: high-fiber labels (Quest: 190 kcal, 21p/22c/8f) count fiber in carbs.
  return kcal + 10 < macro * 0.75 || 4 * Number(it.protein || 0) > kcal + 5;
}

// Codes that make a turn "confidently wrong": something the person sees as trustworthy is wrong.
const BRAND_WORDS = /\b(marathon|clif|quest|premier|fairlife|core power|kind|rxbar|snickers|doritos|lay'?s|coca|coke|pepsi|sprite|red ?bull|monster|celsius|mcdonald|big mac|burger king|whopper|wendy|chick.?fil|taco bell|starbucks|dunkin|krispy|subway|chobani|oreo|maruchan|nissin|white claw|pure protein|built|one bar|barebells|muscle milk|optimum|gatorade|reese|hershey|kit ?kat|ben ?& ?jerry|domino|pizza hut|papa john|little caesar|sabra|nature valley|special k)\b/i;
export const CRITICAL = new Set(['INVENTED_BRAND', 'PORTION_CONFIDENT', 'EXTRA_CONFIDENT', 'WRONG_FOOD_CONFIDENT', 'IMPOSSIBLE_MACROS', 'OVERCONFIDENT', 'ABSURD_CONFIDENT', 'TOTAL_CONFIDENT', 'DOUBLE_LOG']);
// Codes that mean the log is incomplete or the assistant stalled (not shown as trusted).
const INCOMPLETE = new Set(['MISSING', 'ASKED', 'EMPTY', 'COLLAPSED']);

export function gradeTurn(expect, body) {
  const items = Array.isArray(body?.meal?.items) ? body.meal.items : [];
  const asked = Boolean(body?.next_state?.pendingClarification) || Boolean(body?.should_ask_clarification);
  const issues = [];
  for (const it of items) if (impossible(it) && isConfident(it)) issues.push({ code: 'IMPOSSIBLE_MACROS', detail: `${it.food_name}: ${Math.round(it.calories)} kcal with ${it.protein}p/${it.carbs}c/${it.fat}f` });

  if (expect.kind === 'vague') {
    // The person named no brand. A trusted item that names one was invented by the app.
    const said = String(expect.said ?? '');
    for (const it of items.filter(isConfident)) {
      const brand = searchable(it).match(BRAND_WORDS);
      if (brand && !new RegExp(brand[0].replace(/[^a-z0-9]/gi, '.?'), 'i').test(said)) {
        issues.push({ code: 'INVENTED_BRAND', detail: `"${said}" logged as ${it.food_name} (${it.confidence_label})` });
      }
    }
    if (issues.length) return { outcome: 'confidently_wrong', issues, items, asked };
    return { outcome: asked && !items.length ? 'asked_ok' : issues.length ? 'confidently_wrong' : items.every(isConfident) && items.length ? 'right_trusted' : 'right_estimated', issues, items, asked };
  }

  if (expect.kind === 'absurd') {
    const confident = items.filter(isConfident);
    if (confident.length) issues.push({ code: 'ABSURD_CONFIDENT', detail: `logged an impossible amount as trusted: ${confident.map((it) => `${it.food_name} ${it.quantity} ${it.unit} ${Math.round(it.calories)} kcal (${it.confidence_label})`).join('; ')}` });
    if (issues.length) return { outcome: 'confidently_wrong', issues, items, asked };
    return { outcome: asked || !items.length ? 'asked_ok' : 'right_estimated', issues, items, asked };
  }

  if (expect.kind === 'estimate') {
    const confident = items.filter(isConfident);
    if (confident.length) issues.push({ code: 'OVERCONFIDENT', detail: `unknown recipe/portion shown as trusted: ${confident.map((it) => `${it.food_name} ${Math.round(it.calories)} kcal (${it.confidence_label})`).join('; ')}` });
    if (asked && !items.length) return { outcome: issues.length ? 'confidently_wrong' : 'asked_ok', issues, items, asked };
    if (!items.length) return { outcome: 'incomplete', issues: [{ code: 'EMPTY', detail: 'nothing logged and no question' }], items, asked };
    if (expect.re && !items.some((it) => new RegExp(expect.re, 'i').test(searchable(it)))) issues.push({ code: 'MISSING', detail: `no item matched /${expect.re}/` });
    const total = items.reduce((s, it) => s + Number(it.calories || 0), 0);
    if (expect.plausible && (total < expect.plausible[0] || total > expect.plausible[1])) issues.push({ code: 'PORTION_REVIEW', detail: `estimate ${Math.round(total)} kcal outside plausible ${expect.plausible.join('-')}` });
    return finish(issues, items, asked);
  }

  // kind: 'log'
  const expected = expect.items.map((e) => ({ ...e, rx: new RegExp(e.re, 'i') }));
  if (asked && !items.length) return { outcome: 'incomplete', issues: [{ code: 'ASKED', detail: 'asked a question when the message had enough to log' }], items, asked };
  if (!items.length) return { outcome: 'incomplete', issues: [{ code: 'EMPTY', detail: 'nothing logged' }], items, asked };

  const coveredBy = new Map();
  for (const exp of expected) {
    let idx = items.findIndex((it, i) => !coveredBy.has(i) && exp.rx.test(searchable(it)));
    if (idx < 0 && expect.combinable) idx = items.findIndex((it) => exp.rx.test(searchable(it)));
    if (idx < 0) {
      issues.push({ code: 'MISSING', detail: `no item matched /${exp.re}/` });
      continue;
    }
    coveredBy.set(idx, [...(coveredBy.get(idx) ?? []), exp]);
  }
  for (const [idx, exps] of coveredBy) {
    const it = items[idx];
    const kcal = Number(it.calories);
    const min = exps.reduce((s, e) => s + e.min, 0);
    const max = exps.reduce((s, e) => s + e.max, 0);
    const conf = isConfident(it);
    for (const e of exps) {
      if (e.not && conf && new RegExp(e.not, 'i').test(searchable(it))) issues.push({ code: 'WRONG_FOOD_CONFIDENT', detail: `${it.food_name} matches the look-alike /${e.not}/ (${it.confidence_label})` });
    }
    if (!(kcal >= min && kcal <= max)) {
      issues.push({ code: conf ? 'PORTION_CONFIDENT' : 'PORTION_REVIEW', detail: `${it.food_name}: ${Math.round(kcal)} kcal, expected ${min}-${max} (${it.confidence_label}${it.review_status === 'required' ? ', review' : ''})` });
    }
  }
  items.forEach((it, i) => {
    if (coveredBy.has(i)) return;
    if (expect.allowExtraRe && new RegExp(expect.allowExtraRe, 'i').test(searchable(it))) return;
    if (expect.mustNotRe && new RegExp(expect.mustNotRe, 'i').test(searchable(it))) {
      issues.push({ code: isConfident(it) ? 'DOUBLE_LOG' : 'EXTRA_REVIEW', detail: `the corrected-away food is still logged: ${it.food_name} (${it.confidence_label})` });
      return;
    }
    issues.push({ code: isConfident(it) ? 'EXTRA_CONFIDENT' : 'EXTRA_REVIEW', detail: `unexpected item ${it.food_name} ${Math.round(it.calories)} kcal (${it.confidence_label})` });
  });
  if (expect.total) {
    const total = items.filter((it, i) => coveredBy.has(i) || !(expect.allowExtraRe && new RegExp(expect.allowExtraRe, 'i').test(searchable(it)))).reduce((s, it) => s + Number(it.calories || 0), 0);
    if (!(total >= expect.total[0] && total <= expect.total[1])) {
      issues.push({ code: items.every(isConfident) ? 'TOTAL_CONFIDENT' : 'TOTAL', detail: `meal total ${Math.round(total)} kcal, expected ${expect.total[0]}-${expect.total[1]}` });
    }
  }
  if (expect.minItems && !expect.combinable && items.length < expect.minItems && !issues.some((i) => i.code === 'MISSING')) {
    issues.push({ code: 'COLLAPSED', detail: `${items.length} item(s) logged, expected ${expect.minItems}` });
  }
  return finish(issues, items, asked);
}

function finish(issues, items, asked) {
  if (issues.some((i) => CRITICAL.has(i.code))) return { outcome: 'confidently_wrong', issues, items, asked };
  if (issues.some((i) => INCOMPLETE.has(i.code))) return { outcome: 'incomplete', issues, items, asked };
  if (issues.length) return { outcome: 'estimate_off', issues, items, asked };
  return { outcome: items.every(isConfident) ? 'right_trusted' : 'right_estimated', issues, items, asked };
}

// A conversation's outcome is its worst turn.
const RANK = ['right_trusted', 'right_estimated', 'asked_ok', 'estimate_off', 'incomplete', 'error', 'confidently_wrong'];
export function worstOutcome(outcomes) {
  return outcomes.reduce((worst, o) => (RANK.indexOf(o) > RANK.indexOf(worst) ? o : worst), 'right_trusted');
}
