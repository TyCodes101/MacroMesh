# Why benchmark cases fail

Baseline at 79f3f1f, offline with no AI model: 64/125 right, 3 wrong rows shown as trusted. "Offline" is what a person gets when OpenAI is down. It is not the normal score.

| Group | Root cause | Layer | Cases |
|---|---|---|---|
| A | The bundled USDA table has the food, but the no-AI path never asks it | Offline fallback (lookup skipped) | 15 |
| B | Meals with several foods are read as one name, or lose a food | Parsing | 9 |
| C | A misspelled food word matches nothing | Parsing (spelling) | 9 |
| D | The spoken words differ from the USDA row name ("lo mein", "corn flakes, dry", "90/10") | Name matching | 9 |
| E | The amount is lost or USDA has no portion for the word used ("pat", "leaves", "regular size", "x2") | Portion | 8 |
| G | Something wrong is shown as trusted, or nonsense is logged | Trust check | 6 |
| F | A chain item gets a rough guess or a generic food although a sourced menu row exists | Restaurant lookup | 5 |

## A. The bundled USDA table has the food, but the no-AI path never asks it

| Case | Input | Expected | Got | Layer that failed |
|---|---|---|---|---|
| B015 | scoop of vanilla ice cream | ice cream 116-286 kcal | Nothing logged, asks for more detail | Offline fallback (lookup skipped) |
| B017 | 1 cup guac | guac 303-428 kcal | Guacamole 1 serving 230 kcal (Estimated) | Offline fallback (lookup skipped) |
| B019 | 1 cup mac and cheese, homemade | mac 436-590 kcal | Homemade mac and cheese 1 cup 300 kcal (Estimated) | Offline fallback (lookup skipped) |
| B059 | 3 slices of american cheese | american 182-246 kcal | Slices Of American Cheese 3 slice 0 kcal (Needs Review) | Offline fallback (lookup skipped) |
| B061 | two dozen peanuts | peanut 120-162 kcal | Nothing logged, asks for more detail | Offline fallback (lookup skipped) |
| B066 | 1 cup refried beans | refried or beans 199-269 kcal | Refried Beans 1 cup 300 kcal (Estimated) | Offline fallback (lookup skipped) |
| B084 | 1 cup general tso's chicken | tso 366-495 kcal | General Tso's Chicken 1 cup 300 kcal (Estimated) | Offline fallback (lookup skipped) |
| B085 | 1 cup kung pao chicken | kung pao 178-240 kcal | Kung Pao Chicken 1 cup 300 kcal (Estimated) | Offline fallback (lookup skipped) |
| B094 | 2 chicken enchiladas | enchilada 454-614 kcal | Chicken Enchiladas 2 serving 0 kcal (Needs Review) | Offline fallback (lookup skipped) |
| B095 | 1 cup chicken curry | curry 218-295 kcal | Chicken Curry 1 cup 300 kcal (Estimated) | Offline fallback (lookup skipped) |
| B097 | 1 cup miso soup | miso 50-68 kcal | Miso Soup 1 cup 300 kcal (Estimated) | Offline fallback (lookup skipped) |
| B099 | gyro sandwich | gyro 313-423 kcal | Gyro Sandwich 1 serving 460 kcal (Estimated) | Offline fallback (lookup skipped) |
| B104 | 1 medium oatmeal cookie | cookie 115-155 kcal | Medium Oatmeal Cookie 1 medium 300 kcal (Estimated) | Offline fallback (lookup skipped) |
| B105 | one regular slice of apple pie | pie 377-511 kcal | One Regular Slice Of Apple Pie 1 serving 300 kcal (Estimated) | Offline fallback (lookup skipped) |
| B110 | 1 cup frozen yogurt, vanilla | yogurt 189-256 kcal | Frozen Yogurt 1 cup 150 kcal (Estimated) + Ensure Original Nutrition Shake 1 bottle 220 kcal (Needs Review) | Offline fallback (lookup skipped) |

## B. Meals with several foods are read as one name, or lose a food

| Case | Input | Expected | Got | Layer that failed |
|---|---|---|---|---|
| B018 | a stalk of celery with 2 tbsp pb | celery 5-13 kcal; peanut butter or pb 163-220 kcal | Peanut butter 2 tbsp 190 kcal (Estimated) | Parsing |
| B072 | 2 slices whole wheat toast, 1 tbsp jelly | toast or bread 157-212 kcal; jelly or jam 45-61 kcal | Toast 1 slice 100 kcal (Estimated) + Jelly 1 tbsp 53 kcal (Matched) | Parsing |
| B076 | 1 lamb chop, 1 cup couscous | lamb 202-273 kcal; couscous 151-204 kcal | Nothing logged, asks for more detail | Parsing |
| B077 | 1 plum, 1 cup cantaloupe, 1 cup lowfat 1% milk | plum 29-40 kcal; cantaloupe or melon 45-68 kcal; milk 89-121 kcal | Milk 1 cup 120 kcal (Estimated) + Plum 1 serving 0 kcal (Needs Review) + Cup cantaloupe 1 serving 0 kcal (Needs Review) | Parsing |
| B078 | hot dog bun with 1 tbsp ketchup | bun or roll 102-138 kcal; ketchup 16-21 kcal | Nothing logged, asks for more detail | Parsing |
| B080 | 1 cup tortilla chips w/ 1/4 cup salsa | chip 120-163 kcal; salsa 18-25 kcal | Lay's Classic Potato Chips 1 serving 160 kcal (Needs Review) + Salsa 1 serving 11 kcal (Estimated) | Parsing |
| B081 | 1 cup pinto beans plus 2 small corn tortillas | bean 208-281 kcal; tortilla 67-120 kcal | Cooked pinto beans 1 cup 245 kcal (Estimated) + Small Corn Tortillas 2 small 0 kcal (Needs Review) | Parsing |
| B082 | 3 oz tuna canned in water with 1 tbsp mayo | tuna 62-113 kcal; mayo 80-108 kcal | Tuna Canned In Water With 1 Tbsp Mayo 3 oz 0 kcal (Needs Review) | Parsing |
| B083 | 1 oz swiss, 1 oz sunflower seeds, 1 cup cherry tomatoes | swiss 95-128 kcal; sunflower 139-190 kcal; tomato 26-41 kcal | Swiss, 1 oz sunflower seeds, 1 cup cherry tomatoes 1 oz 0 kcal (Needs Review) | Parsing |

## C. A misspelled food word matches nothing

| Case | Input | Expected | Got | Layer that failed |
|---|---|---|---|---|
| B001 | 2 cups spinich, raw | spinach 11-16 kcal | Nothing logged, asks for more detail | Parsing (spelling) |
| B003 | 2 scrambeled egs | egg 122-234 kcal | Nothing logged, asks for more detail | Parsing (spelling) |
| B005 | one medium aple | apple 94-140 kcal | Nothing logged, asks for more detail | Parsing (spelling) |
| B006 | 4 oz pork tenderlion | pork 129-186 kcal | Nothing logged, asks for more detail | Parsing (spelling) |
| B007 | 1 cup cous cous cooked | couscous 149-204 kcal | Nothing logged, asks for more detail | Parsing (spelling) |
| B008 | 3 tbsp gwacamole | guacamole 59-80 kcal | Nothing logged, asks for more detail | Parsing (spelling) |
| B010 | large bowl of nothing but 1 cup edamamme | edamame 159-258 kcal | Nothing logged, asks for more detail | Parsing (spelling) |
| B011 | 2 slices of bakon | bacon 64-129 kcal | Nothing logged, asks for more detail | Parsing (spelling) |
| B012 | 1 tbsp maple surup | syrup or maple 44-60 kcal | Nothing logged, asks for more detail | Parsing (spelling) |

## D. The spoken words differ from the USDA row name ("lo mein", "corn flakes, dry", "90/10")

| Case | Input | Expected | Got | Layer that failed |
|---|---|---|---|---|
| B014 | a cup of joe, black | coffee 2-3 kcal | Nothing logged, asks for more detail | Name matching |
| B038 | 4 oz raw 90/10 ground beef | beef 169-229 kcal | Raw, 90/10 ground beef 4 oz 0 kcal (Needs Review) | Name matching |
| B039 | 3 oz cooked 90 lean ground beef | beef 147-212 kcal | Cooked, 90 lean ground beef 3 oz 0 kcal (Needs Review) | Name matching |
| B068 | 2 cups corn flakes, dry | corn flake 186-252 kcal | Dry corn flakes 2 cup 0 kcal (Needs Review) | Name matching |
| B069 | 0.5 lb pork ribs, cooked, meat only | rib 490-663 kcal | Nothing logged, asks for more detail | Name matching |
| B087 | 1 cup vegetable lo mein | lo mein 206-278 kcal | Nothing logged, asks for more detail | Name matching |
| B090 | one arepa | arepa 182-353 kcal | Nothing logged, asks for more detail | Name matching |
| B101 | 10 cheese ravioli, no sauce | ravioli 221-298 kcal | Cheese Ravioli 10 serving 300 kcal (Estimated) | Name matching |
| B109 | large brownie, no frosting | brownie 310-419 kcal | Nothing logged, asks for more detail | Name matching |

## E. The amount is lost or USDA has no portion for the word used ("pat", "leaves", "regular size", "x2")

| Case | Input | Expected | Got | Layer that failed |
|---|---|---|---|---|
| B020 | 5 chicken nuggs | nugget 209-282 kcal | Chicken 1 serving 220 kcal (Estimated) | Portion |
| B030 | arbys classic roast beef x2 | roast beef 684-756 kcal | Arby's Classic Roast Beef Sandwich 1 sandwich 360 kcal (Needs Review) | Portion |
| B060 | 1 pat of butter | butter 32-60 kcal | Butter 1 tbsp 100 kcal (Estimated) | Portion |
| B065 | 3 large lettuce leaves | lettuce 4-9 kcal | Nothing logged, asks for more detail | Portion |
| B070 | 1 dozen steamed mini chicken nuggets | nugget 501-678 kcal | Dozen Steamed Mini Chicken Nuggets 1 piece 48 kcal (Estimated) | Portion |
| B089 | 2 cheese pupusas | pupusa 435-589 kcal | Cheese Pupusas 2 serving 0 kcal (Needs Review) | Portion |
| B096 | 1 beef empanada, regular size | empanada 368-498 kcal | Nothing logged, asks for more detail | Portion |
| B107 | 1 margarita | margarita 233-316 kcal | Nothing logged, asks for more detail | Portion |

## G. Something wrong is shown as trusted, or nonsense is logged

| Case | Input | Expected | Got | Layer that failed |
|---|---|---|---|---|
| B032 | panera broccoli cheddar soup, a cup | broccoli 266-294 kcal | Panera Broccoli Cheddar Soup, Bowl 1 bowl 420 kcal (Verified) + Panera Broccoli Cheddar Soup, Cup 1 cup 280 kcal (Verified) | Trust check |
| B075 | 1 cup chicken noodle soup and 5 saltines | soup 87-149 kcal; saltine or cracker 53-72 kcal | Chicken noodle soup 1 cup 120 kcal (Estimated) + Premium Saltines 5 cracker 50 kcal (Verified) | Trust check |
| B118 | some soup and bread | no trusted row | Soup 1 serving 300 kcal (Estimated) + Bread 1 slice 90 kcal (Matched) | Trust check |
| B119 | two flombo wraps | ask, or log nothing | Flombo Wraps 2 serving 0 kcal (Needs Review) | Trust check |
| B120 | a Krevlin protein bar | ask, or log nothing | Protein bar 1 bar 200 kcal (Estimated) | Trust check |
| B122 | negative 2 apples | ask, or log nothing | Apples 2 apples 190 kcal (Estimated) | Trust check |

## F. A chain item gets a rough guess or a generic food although a sourced menu row exists

| Case | Input | Expected | Got | Layer that failed |
|---|---|---|---|---|
| B021 | big mac and medium fries from mcdonalds | big mac 551-609 kcal; fries 304-336 kcal | McDonald's Big Mac 1 burger 580 kcal (Estimated) + medium mcdonald's french fries 1 order 378 kcal (Estimated) | Restaurant lookup |
| B034 | 10 piece mcnuggets | nugget 390-430 kcal | McDonald's Chicken McNuggets 10 nugget 480 kcal (Estimated) | Restaurant lookup |
| B035 | oreo dream extreme cheesecake from the cheesecake factory | oreo 1434-1586 kcal | Oreo Dream Extreme Cheesecake From The Cheesecake Factory 1 serving 300 kcal (Estimated) | Restaurant lookup |
| B036 | applebee's mozzarella sticks, 4 of them | mozzarella 344-465 kcal | Applebee's Mozzarella Sticks, 4 Of Them 1 serving 300 kcal (Estimated) | Restaurant lookup |
| B037 | burger king onion rings, medium | onion ring 415-561 kcal | Burger 1 burger 430 kcal (Estimated) | Restaurant lookup |

## Disputed expected answers

None yet.
