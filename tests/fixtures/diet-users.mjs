// 100 more simulated people, chosen for diet and background rather than food type: vegan,
// keto, halal, kosher, lifters, diabetics, parents logging for kids, older adults, people writing
// in a second language, heavy typos and restaurant regulars. Same format and grader as
// simulated-users.mjs. Ranges are wide (about ±30% of a USDA or published chain reference) so
// they catch wrong foods and 2x portion errors, not database differences.
// Run live: SIM_ONLY='d*' SIM_BASE_URL=<deployment> node scripts/simulate-users.mjs

const f = (pattern, min, max) => [pattern, min, max];

export const dietUsers = [
  // ---- Vegan and vegetarian -------------------------------------------------
  { id: 'd001', who: 'vegan, cooks at home', meals: [
    { text: 'half a block of firm tofu stir fried with a cup of broccoli', items: [f('tofu', 160, 400), f('broccoli', 20, 90)] },
    { text: '1 cup of cooked quinoa', items: [f('quinoa', 170, 280)] },
  ] },
  { id: 'd002', who: 'vegan, plant burgers', meals: [
    { text: 'beyond burger patty on a bun', items: [f('beyond|burger|patty', 190, 300), f('bun', 100, 200)] },
  ] },
  { id: 'd003', who: 'vegan, short texts', meals: [
    { text: '2 tbsp hummus and a pita', items: [f('hummus', 45, 110), f('pita', 100, 230)] },
  ] },
  { id: 'd004', who: 'vegan breakfast', meals: [
    { text: 'oatmeal made with almond milk and a banana', items: [f('oat', 100, 320), f('almond milk', 15, 80), f('banana', 80, 135)] },
  ] },
  { id: 'd005', who: 'vegan, lentils', meals: [
    { text: 'a bowl of lentil soup', items: [f('lentil', 120, 400)] },
  ] },
  { id: 'd006', who: 'vegan snacker', meals: [
    { text: '1 cup of shelled edamame', items: [f('edamame', 140, 250)] },
    { text: 'an apple with 2 tbsp peanut butter', items: [f('apple', 50, 130), f('peanut butter', 160, 220)] },
  ] },
  { id: 'd007', who: 'vegetarian, eggs ok', meals: [
    { text: 'veggie omelet with 2 eggs, peppers and onions', items: [f('omelet|omelette|egg', 140, 320), f('pepper', 0, 40), f('onion', 0, 50)], total: [150, 380] },
  ] },
  { id: 'd008', who: 'vegetarian, chipotle', meals: [
    { text: 'chipotle sofritas bowl with brown rice, pinto beans and fajita veggies', items: [f('sofritas', 120, 190), f('rice', 180, 250), f('pinto|beans', 110, 160), f('fajita|veg', 10, 40)], total: [440, 640] },
  ] },
  { id: 'd009', who: 'vegetarian, falafel', meals: [
    { text: '4 falafel balls', items: [f('falafel', 180, 380)] },
  ] },
  { id: 'd010', who: 'vegan, black beans', meals: [
    { text: 'cup of black beans and half an avocado', items: [f('black bean|beans', 170, 290), f('avocado', 90, 180)] },
  ] },

  // ---- Keto and low carb ---------------------------------------------------
  { id: 'd011', who: 'keto, breakfast', meals: [
    { text: '4 slices of bacon', items: [f('bacon', 130, 240)] },
    { text: 'black coffee', items: [f('coffee', 0, 10)] },
  ] },
  { id: 'd012', who: 'keto, steak', meals: [
    { text: '10 oz ribeye steak', items: [f('ribeye|steak', 560, 1000)] },
  ] },
  { id: 'd013', who: 'keto, snacks', meals: [
    { text: 'a string cheese', items: [f('string cheese|mozzarella|cheese', 60, 100)] },
    { text: '1 oz macadamia nuts', items: [f('macadamia', 170, 240)] },
  ] },
  { id: 'd014', who: 'keto, salmon', meals: [
    { text: '6 oz baked salmon and a cup of cauliflower rice', items: [f('salmon', 250, 450), f('cauliflower', 10, 60)] },
  ] },
  { id: 'd015', who: 'keto, pork rinds', meals: [
    { text: '1 oz pork rinds', items: [f('pork (?:skin )?rind|chicharr', 120, 190)] },
  ] },
  { id: 'd016', who: 'low carb, olive oil', meals: [
    { text: 'side salad with 1 tbsp olive oil', items: [f('salad', 10, 80), f('olive oil', 100, 135)] },
  ] },
  { id: 'd017', who: 'keto, eggs', meals: [
    { text: '3 hard boiled eggs', items: [f('egg', 180, 270)] },
  ] },
  { id: 'd018', who: 'keto, avocado', meals: [
    { text: 'a whole avocado', items: [f('avocado', 180, 340)] },
  ] },

  // ---- Halal and kosher -----------------------------------------------------
  { id: 'd019', who: 'halal, basmati', meals: [
    { text: '1 cup of cooked basmati rice', items: [f('basmati|rice', 160, 270)] },
  ] },
  { id: 'd020', who: 'halal, kebab', meals: [
    { text: 'chicken shawarma wrap', items: [f('shawarma|wrap', 350, 900)] },
  ] },
  { id: 'd021', who: 'halal, lamb', meals: [
    { text: '4 oz grilled lamb chops', items: [f('lamb', 200, 400)] },
  ] },
  { id: 'd022', who: 'kosher deli', meals: [
    { text: 'bagel with lox and cream cheese', items: [f('bagel', 200, 380), f('lox|salmon', 30, 120), f('cream cheese', 50, 140)] },
  ] },
  { id: 'd023', who: 'kosher, shabbat', meals: [
    { text: 'a slice of challah', items: [f('challah|bread', 80, 220)] },
    { text: 'a bowl of matzo ball soup', items: [f('matzo|matzah|soup', 90, 400)] },
  ] },

  // ---- Lifters and athletes -------------------------------------------------
  { id: 'd024', who: 'bodybuilder bulking', meals: [
    { text: '10 oz grilled chicken breast and 2 cups jasmine rice', items: [f('chicken', 360, 580), f('rice', 320, 520)] },
  ] },
  { id: 'd025', who: 'lifter, shakes', meals: [
    { text: '2 scoops of whey protein with water', items: [f('whey|protein', 200, 300)] },
  ] },
  { id: 'd026', who: 'lifter, egg whites', meals: [
    { text: '1 cup of liquid egg whites', items: [f('egg white', 100, 160)] },
  ] },
  { id: 'd027', who: 'lifter, ground turkey', meals: [
    { text: '6 oz 93% lean ground turkey', items: [f('turkey', 220, 430)] },
  ] },
  { id: 'd028', who: 'powerlifter', meals: [
    { text: 'cup of nonfat greek yogurt with a tbsp of honey', items: [f('yogurt', 90, 190), f('honey', 50, 75)] },
  ] },
  { id: 'd029', who: 'marathoner', meals: [
    { text: '2 cups of cooked spaghetti with marinara', items: [f('spaghetti|pasta', 320, 520), f('marinara|sauce', 40, 160)] },
  ] },
  { id: 'd030', who: 'cyclist, gels', meals: [
    { text: 'a gu energy gel', items: [f('gu|gel', 90, 110)] },
  ] },
  { id: 'd031', who: 'crossfit', meals: [
    { text: '8 oz sirloin and a baked sweet potato', items: [f('sirloin|steak', 360, 620), f('sweet potato', 90, 200)] },
  ] },

  // ---- Diabetic and medical diets ------------------------------------------
  { id: 'd032', who: 'type 2 diabetic', meals: [
    { text: 'one slice of whole wheat bread with an egg', items: [f('bread|toast', 60, 120), f('egg', 60, 100)] },
  ] },
  { id: 'd033', who: 'diabetic, carb counting', meals: [
    { text: 'half cup of brown rice and 4 oz chicken', items: [f('rice', 85, 140), f('chicken', 140, 260)] },
  ] },
  { id: 'd034', who: 'celiac, gluten free', meals: [
    { text: '2 slices of gluten free bread', items: [f('bread', 120, 300)] },
  ] },
  { id: 'd035', who: 'low sodium, heart patient', meals: [
    { text: 'a cup of unsalted almonds', items: [f('almond', 650, 900)] },
  ] },
  { id: 'd036', who: 'lactose intolerant', meals: [
    { text: 'a glass of lactaid milk', items: [f('lactaid|milk', 80, 170)] },
  ] },
  { id: 'd037', who: 'kidney diet', meals: [
    { text: 'a cup of white rice and 3 oz of chicken', items: [f('rice', 160, 260), f('chicken', 100, 200)] },
  ] },

  // ---- Parents logging for kids --------------------------------------------
  { id: 'd038', who: 'parent, toddler lunch', meals: [
    { text: 'kraft mac and cheese, 1 cup', items: [f('mac', 250, 450)] },
    { text: 'apple juice box', items: [f('apple juice|juice', 60, 130)] },
  ] },
  { id: 'd039', who: 'parent, kid snack', meals: [
    { text: 'a gogurt', items: [f('go.?gurt|yogurt', 35, 80)] },
  ] },
  { id: 'd040', who: 'parent, nuggets', meals: [
    { text: '6 chicken nuggets', items: [f('nugget', 200, 380)] },
  ] },
  { id: 'd041', who: 'parent, school lunch', meals: [
    { text: 'pb and j on white bread', items: [f('peanut butter|pb', 160, 220), f('jelly|jam', 30, 110), f('bread', 120, 200)], total: [300, 500] },
  ] },
  { id: 'd042', who: 'parent, cereal', meals: [
    { text: 'a cup of cheerios with half cup of 2% milk', items: [f('cheerio', 90, 140), f('milk', 50, 80)] },
  ] },
  { id: 'd043', who: 'teen, fast food', meals: [
    { text: 'mcdonalds large fries', items: [f('fries', 420, 560)] },
  ] },

  // ---- Older adults ---------------------------------------------------------
  { id: 'd044', who: 'older adult, shakes', meals: [
    { text: 'a bottle of ensure original', items: [f('ensure', 200, 240)] },
  ] },
  { id: 'd045', who: 'older adult, tea', meals: [
    { text: 'cup of tea with milk and a teaspoon of sugar', items: [f('tea', 0, 40), f('milk', 5, 40), f('sugar', 10, 25)], total: [10, 80] },
  ] },
  { id: 'd046', who: 'older adult, full sentences', meals: [
    { text: 'I had a bowl of oatmeal with some raisins this morning', items: [f('oat', 120, 320), f('raisin', 30, 150)] },
  ] },
  { id: 'd047', who: 'older adult, prunes', meals: [
    { text: '5 prunes', items: [f('prune|plum', 80, 140)] },
  ] },
  { id: 'd048', who: 'older adult, soup', meals: [
    { text: 'a can of chicken noodle soup', items: [f('chicken noodle|soup', 120, 300)] },
  ] },

  // ---- Second-language writers ---------------------------------------------
  { id: 'd049', who: 'non-native English', meals: [
    { text: 'I eat two egg and one bread toast', items: [f('egg', 120, 200), f('toast|bread', 60, 120)] },
  ] },
  { id: 'd050', who: 'non-native English', meals: [
    { text: 'one bowl pho with beef', items: [f('pho', 300, 800)] },
  ] },
  { id: 'd051', who: 'non-native English', meals: [
    { text: 'rice one cup and chicken curry one cup', items: [f('rice', 160, 270), f('curry', 200, 500)] },
  ] },
  { id: 'd052', who: 'non-native English', meals: [
    { text: 'banana 2 piece', items: [f('banana', 170, 270)] },
  ] },
  { id: 'd053', who: 'non-native English', meals: [
    { text: 'milk one glass and cookies 3', items: [f('milk', 80, 170), f('cookie', 120, 300)] },
  ] },

  // ---- Heavy typos ----------------------------------------------------------
  { id: 'd054', who: 'typos', meals: [
    { text: 'chiken brest 6oz', items: [f('chicken', 200, 340)] },
  ] },
  { id: 'd055', who: 'typos', meals: [
    { text: 'banna and yogrt', items: [f('banana', 80, 135), f('yogurt', 60, 250)] },
  ] },
  { id: 'd056', who: 'typos', meals: [
    { text: 'avacado toast', items: [f('avocado', 50, 330), f('toast|bread', 60, 200)] },
  ] },
  { id: 'd057', who: 'typos', meals: [
    { text: 'brocoli 1 cup', items: [f('broccoli', 20, 70)] },
  ] },
  { id: 'd058', who: 'typos', meals: [
    { text: 'strawberrys 1 cup', items: [f('strawberr', 35, 70)] },
  ] },

  // ---- Restaurant regulars --------------------------------------------------
  { id: 'd059', who: 'starbucks daily', meals: [
    { text: 'grande latte', items: [f('latte', 150, 240)] },
    { text: 'egg white bites from starbucks', items: [f('egg white', 140, 200)] },
  ] },
  { id: 'd060', who: 'chick fil a regular', meals: [
    { text: '8 count grilled nuggets from chick fil a', items: [f('grilled|nugget', 110, 160)] },
  ] },
  { id: 'd061', who: 'mcdonalds breakfast', meals: [
    { text: 'egg mcmuffin', items: [f('mcmuffin', 280, 340)] },
  ] },
  { id: 'd062', who: 'taco bell', meals: [
    { text: 'bean burrito from taco bell', items: [f('bean burrito|burrito', 320, 400)] },
  ] },
  { id: 'd063', who: 'wendys', meals: [
    { text: 'small chili from wendys', items: [f('chili', 200, 300)] },
  ] },
  { id: 'd064', who: 'dunkin', meals: [
    { text: 'glazed donut from dunkin', items: [f('donut|doughnut', 220, 280)] },
  ] },
  { id: 'd065', who: 'subway', meals: [
    { text: '6 inch veggie delite', items: [f('veggie', 170, 260)] },
  ] },
  { id: 'd066', who: 'chipotle', meals: [
    { text: 'chipotle chicken burrito with white rice, black beans, cheese and sour cream', items: [f('burrito|chicken|tortilla', 900, 1300)], minItems: 1 },
  ] },

  // ---- World cuisines -------------------------------------------------------
  { id: 'd067', who: 'indian home cooking', meals: [
    { text: '2 rotis and a cup of dal', items: [f('roti|chapati', 160, 320), f('dal|lentil', 140, 320)] },
  ] },
  { id: 'd068', who: 'indian takeout', meals: [
    { text: 'a samosa', items: [f('samosa', 150, 330)] },
  ] },
  { id: 'd069', who: 'mexican home cooking', meals: [
    { text: '2 corn tortillas with refried beans', items: [f('tortilla', 80, 150), f('refried|beans', 100, 280)] },
  ] },
  { id: 'd070', who: 'sushi', meals: [
    { text: 'california roll, 8 pieces', items: [f('california', 200, 380)] },
    { text: 'cup of miso soup', items: [f('miso', 20, 90)] },
  ] },
  { id: 'd071', who: 'korean', meals: [
    { text: 'bibimbap', items: [f('bibimbap', 400, 850)] },
    { text: 'half cup of kimchi', items: [f('kimchi', 5, 40)] },
  ] },
  { id: 'd072', who: 'caribbean', meals: [
    { text: 'jerk chicken thigh with a cup of rice and peas', items: [f('jerk|chicken', 160, 360), f('rice', 180, 420)] },
  ] },
  { id: 'd073', who: 'southern', meals: [
    { text: 'biscuit with sausage gravy', items: [f('biscuit', 150, 380), f('gravy', 80, 260)] },
  ] },
  { id: 'd074', who: 'mediterranean', meals: [
    { text: 'greek salad with an ounce of feta', items: [f('salad', 20, 250), f('feta', 60, 95)] },
  ] },
  { id: 'd075', who: 'chinese home cooking', meals: [
    { text: 'a cup of steamed white rice and stir fried bok choy', items: [f('rice', 160, 270), f('bok choy', 15, 120)] },
  ] },
  { id: 'd076', who: 'vietnamese', meals: [
    { text: '2 fresh spring rolls', items: [f('spring roll', 120, 300)] },
  ] },
  { id: 'd077', who: 'middle eastern', meals: [
    { text: 'a cup of tabbouleh', items: [f('tabbouleh|tabouli', 90, 320)] },
  ] },

  // ---- Weight loss and calorie counting ------------------------------------
  { id: 'd078', who: 'cutting, exact grams', meals: [
    { text: '150g chicken breast and 200g broccoli', items: [f('chicken', 180, 300), f('broccoli', 45, 90)] },
  ] },
  { id: 'd079', who: 'cutting, weighed', meals: [
    { text: '40g oats and 250ml skim milk', items: [f('oat', 130, 180), f('milk', 70, 110)] },
  ] },
  { id: 'd080', who: 'weight watchers', meals: [
    { text: 'a cup of grapes', items: [f('grape', 80, 130)] },
  ] },
  { id: 'd081', who: 'calorie counter', meals: [
    { text: 'a 12 oz can of diet coke', items: [f('diet coke|coke|cola', 0, 5)] },
  ] },
  { id: 'd082', who: 'intermittent faster', meals: [
    { text: 'a large orange', items: [f('orange', 60, 110)] },
  ] },

  // ---- Pregnancy, gluten free, dairy free ----------------------------------
  { id: 'd083', who: 'pregnant', meals: [
    { text: 'a glass of orange juice', items: [f('orange juice|juice', 80, 150)] },
  ] },
  { id: 'd084', who: 'dairy free', meals: [
    { text: 'a cup of oat milk', items: [f('oat milk|oat', 90, 170)] },
  ] },
  { id: 'd085', who: 'pescatarian', meals: [
    { text: 'a can of tuna in water', items: [f('tuna', 90, 200)] },
  ] },
  { id: 'd086', who: 'pescatarian', meals: [
    { text: '6 large shrimp', items: [f('shrimp', 30, 120)] },
  ] },

  // ---- Vague, should ask or estimate honestly ------------------------------
  { id: 'd087', who: 'vague', meals: [
    { text: 'a smoothie', clarify: true, items: [f('smoothie', 100, 600)] },
  ] },
  { id: 'd088', who: 'vague', meals: [
    { text: 'some rice', clarify: true, items: [f('rice', 100, 450)] },
  ] },
  { id: 'd089', who: 'vague', meals: [
    { text: 'a bowl of cereal', clarify: true, items: [f('cereal', 100, 450)] },
  ] },
  { id: 'd090', who: 'impossible amount', meals: [
    { text: '40 cups of rice', mustAsk: true, items: [f('rice', 0, 100000)] },
  ] },

  // ---- Mixed meals and drinks ----------------------------------------------
  { id: 'd091', who: 'office lunch', meals: [
    { text: 'turkey sandwich and a bag of chips', items: [f('turkey', 250, 500), f('chip', 130, 260)] },
  ] },
  { id: 'd092', who: 'happy hour', meals: [
    { text: '2 glasses of red wine', items: [f('wine', 200, 320)] },
  ] },
  { id: 'd093', who: 'happy hour', meals: [
    { text: 'a 12 oz light beer', items: [f('beer', 90, 120)] },
  ] },
  { id: 'd094', who: 'dinner at home', meals: [
    { text: 'spaghetti and meatballs', items: [f('spaghetti|pasta', 200, 700), f('meatball', 150, 500)] },
  ] },
  { id: 'd095', who: 'brunch', meals: [
    { text: '3 pancakes with syrup', items: [f('pancake', 250, 560), f('syrup', 100, 260)] },
  ] },
  { id: 'd096', who: 'dessert', meals: [
    { text: 'a scoop of vanilla ice cream', items: [f('ice cream', 120, 300)] },
  ] },
  { id: 'd097', who: 'snack drawer', meals: [
    { text: 'a kind bar', items: [f('kind|bar', 180, 230)] },
  ] },
  { id: 'd098', who: 'gym snack', meals: [
    { text: 'a quest protein bar', items: [f('quest|bar', 180, 220)] },
  ] },
  { id: 'd099', who: 'movie night', meals: [
    { text: '3 cups of air popped popcorn', items: [f('popcorn', 70, 120)] },
  ] },
  { id: 'd100', who: 'late night', meals: [
    { text: '2 slices of cheese pizza', items: [f('pizza', 450, 750)] },
  ] },
];
