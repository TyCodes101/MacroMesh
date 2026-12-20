"""Build the messy real-world input panel (2026-12-20).

Reference foods, per-unit grams and nutrients come from the frozen unseen-100
panel (USDA FDC rows and sourced chain/catalog rows). Only the wording and the
amounts are new. Nutrients scale linearly with the stated amount.
Run once, then freeze: python3 scripts/make-messy-panel.py
"""
import json, hashlib, pathlib

root = pathlib.Path(__file__).resolve().parent.parent
prior = json.loads((root / 'tests/fixtures/unseen-100-2026-12-20.json').read_text())
pool = {}
for case in prior:
    for item in case['turns'][0]['items']:
        unit = item.get('measure') or item.get('unit')
        pool.setdefault((item['source'], unit), item)

OZ = 28.349523125
def ref(source, unit, q, as_unit=None):
    base = pool[(source, unit)]
    base_q = base.get('q', base.get('quantity'))
    factor = q / base_q
    out_unit = as_unit or unit
    if as_unit:  # same food, weight stated in another weight unit
        grams = q * {'g': 1, 'oz': OZ, 'kg': 1000}[as_unit]
        factor = grams / base['grams']
    item = {'source': base['source'], 'basis': base['basis']}
    if base.get('grams') is not None:
        item['grams'] = round(base['grams'] * factor, 4)
    if 'measure' in base or base.get('grams') is not None:
        item['q'] = q; item['measure'] = out_unit
    else:
        item['quantity'] = q; item['unit'] = out_unit
    for k in ('calories', 'protein', 'carbs', 'fat'):
        item[k] = round(base[k] * factor, 4)
    return item

# (group, text, [(source, pool unit, stated q, stated weight unit or None)])
CASES = [
 # voice-to-text: fillers, no punctuation, spelled numbers
 ('voice', "um so for lunch i had like 150 grams of cooked white rice", [('168878','g',150,None)]),
 ('voice', "okay so breakfast was two hard boiled eggs and uh two slices of rye bread", [('173424','egg',2,None),('172684','slice',2,None)]),
 ('voice', "i had a banana this morning", [('173944','medium',1,None)]),
 ('voice', "log 6 ounces of baked cod for dinner please", [('171956','oz',6,None)]),
 ('voice', "uh I ate one cup of cooked brown rice and half a cup of black beans", [('169704','cup',1,None),('173735','cup',0.5,None)]),
 ('voice', "so I just had a Chick-fil-A chicken sandwich", [('chickfila_sandwich','sandwich',1,None)]),
 ('voice', "I had three Eggo homestyle waffles for breakfast", [('snack_eggo_homestyle','waffle',3,None)]),
 ('voice', "dinner tonight was 4 ounces of cooked shrimp with one and a half cups of cooked rice noodles", [('171971','oz',4,None),('168914','cup',1.5,None)]),
 ('voice', "had 2 tablespoons of hummus and 2 falafel patties", [('174289','tbsp',2,None),('172455','patty',2,None)]),
 ('voice', "I drank eight ounces of skim milk", [('171269','floz',8,None)]),
 ('voice', "let's see I had 200 grams of baked sweet potato", [('168483','g',200,None)]),
 ('voice', "lunch was a Subway turkey six inch", [('subway_turkey_6in','sub',1,None)]),
 ('voice', "I had a tablespoon of cream cheese on half a plain bagel", [('173418','tbsp',1,None),('175049','bagel',0.5,None)]),
 ('voice', "i ate 1 cup of oatmeal made with water and 2 teaspoons of honey", [('173905','cup',1,None),('169640','tsp',2,None)]),
 ('voice', "for a snack I had 30 grams of raw cashews", [('170162','g',30,None)]),
 ('voice', "I had a grande caramel macchiato from Starbucks", [('starbucks_caramel_macchiato_grande','grande',1,None)]),
 ('voice', "so I had 5 egg whites scrambled", [('172183','white',5,None)]),
 ('voice', "dinner was one and a quarter cups of cooked spaghetti", [('169737','cup',1.25,None)]),
 ('voice', "I had 125 grams of cooked broccoli with dinner", [('169967','g',125,None)]),
 ('voice', "I ate one Twinkie", [('snack_hostess_twinkies','cake',1,None)]),
 # lowercase run-ons, no commas
 ('runon', "2 slices whole wheat bread 1 tbsp salted butter 6 oz orange juice", [('172688','slice',2,None),('173410','tbsp',1,None),('169098','floz',6,None)]),
 ('runon', "180g plain nonfat greek yogurt 42g blueberries 2 tsp honey", [('170894','g',180,None),('171711','g',42,None),('169640','tsp',2,None)]),
 ('runon', "chicken breast cooked skinless 160g and 150g cooked white rice and 100g cooked broccoli", [('171477','g',160,None),('168878','g',150,None),('169967','g',100,None)]),
 ('runon', "had 3 slices rye bread and 2 hard boiled eggs then a banana", [('172684','slice',3,None),('173424','egg',2,None),('173944','medium',1,None)]),
 ('runon', "120g firm tofu 1 cup cooked brown rice half cup cooked spinach", [('172475','g',120,None),('169704','cup',1,None),('168463','cup',0.5,None)]),
 ('runon', "5 oz cooked atlantic salmon with 125 g boiled asparagus", [('175168','oz',5,None),('168390','g',125,None)]),
 ('runon', "1 cup cooked lentils and 1 cup sliced cucumber and 28g feta", [('172421','cup',1,None),('168409','cup',1,None),('173420','g',28,None)]),
 ('runon', "6 corn tortillas 1 cup cooked black beans 24g cheddar", [('173241','tortilla',6,None),('173735','cup',1,None),('173414','g',24,None)]),
 ('runon', "oatmeal 1 cup cooked in water with 20g walnuts and 1 medium banana", [('173905','cup',1,None),('170187','g',20,None),('173944','medium',1,None)]),
 ('runon', "2 cups chicken noodle soup and 1 slice whole wheat bread", [('172909','cup',2,None),('172688','slice',1,None)]),
 ('runon', "4 medjool dates and 1.5 tbsp smooth peanut butter", [('168191','date',4,None),('174266','tbsp',1.5,None)]),
 ('runon', "150g cooked wild rice 4 oz roasted pork tenderloin", [('168897','g',150,None),('168250','oz',4,None)]),
 ('runon', "1 cup cottage cheese low fat half cup pomegranate arils", [('172182','cup',1,None),('169134','cup',0.5,None)]),
 ('runon', "3 oz smoked salmon half a plain bagel 1 tbsp cream cheese", [('173687','oz',3,None),('175049','bagel',0.5,None),('173418','tbsp',1,None)]),
 ('runon', "100g cooked chickpeas 40g hummus 90g raw red tomatoes", [('173757','g',100,None),('174289','g',40,None),('170457','g',90,None)]),
 ('runon', "12 count chick fil a nuggets and a large waffle fries", [('chickfila_nuggets_12','count',12,None),('chickfila_waffle_fries_large','large order',1,None)]),
 ('runon', "1 cup cooked couscous 120g cooked chickpeas", [('169700','cup',1,None),('173757','g',120,None)]),
 ('runon', "2 cups cooked soba noodles 100g firm tofu", [('168907','cup',2,None),('172475','g',100,None)]),
 ('runon', "8 fl oz unsweetened apple juice and 3 mini babybel", [('173933','floz',8,None),('snack_babybel_original','piece',3,None)]),
 ('runon', "140g raw blackberries 15g chia seeds 170g greek yogurt plain nonfat", [('173946','g',140,None),('170554','g',15,None),('170894','g',170,None)]),
 # emoji and symbols
 ('emoji', "2 hard boiled eggs 🥚🥚 + 1 slice whole wheat bread 🍞", [('173424','egg',2,None),('172688','slice',1,None)]),
 ('emoji', "🍌 1 banana", [('173944','medium',1,None)]),
 ('emoji', "lunch 🍣 4 oz smoked salmon & 150g cooked white rice", [('173687','oz',4,None),('168878','g',150,None)]),
 ('emoji', "5 White Castle sliders 🍔🍔🍔🍔🍔", [('whitecastle_original_slider','slider',5,None)]),
 ('emoji', "1 cup blueberries 🫐 w/ 170g plain nonfat greek yogurt", [('171711','cup',1,None),('170894','g',170,None)]),
 ('emoji', "had 7 oreo thins 🍪", [('snack_oreo_thins','cookie',7,None)]),
 ('emoji', "panera mac and cheese 🧀 1 bowl", [('panera_mac_cheese','bowl',1,None)]),
 ('emoji', "☕ 2 grande lattes from starbucks", [('starbucks_latte_grande','grande',2,None)]),
 ('emoji', "6oz baked tilapia 🐟 + 1 cup cooked spinach", [('175177','oz',6,None),('168463','cup',1,None)]),
 ('emoji', "🍓 1 cup sliced strawberries", [('167762','cup',1,None)]),
 # abbreviations, shorthand, x2, w/, &
 ('shorthand', "2x whole wheat toast w/ 1 tbsp butter", [('172688','slice',2,None),('173410','tbsp',1,None)]),
 ('shorthand', "clif builders choc mint bar x1", [('snack_clif_builders_chocolate_mint','bar',1,None)]),
 ('shorthand', "chkn breast cooked 170g", [('171477','g',170,None)]),
 ('shorthand', "2 david cake batter bars", [('snack_david_cake_batter','bar',2,None)]),
 ('shorthand', "1/2 cup cooked brown rice & 1/2 cup cooked black beans", [('169704','cup',0.5,None),('173735','cup',0.5,None)]),
 ('shorthand', "3/4 cup cooked shelled edamame", [('168411','cup',0.75,None)]),
 ('shorthand', "6 oz OJ", [('169098','floz',6,None)]),
 ('shorthand', "1 tbsp PB", [('174266','tbsp',1,None)]),
 ('shorthand', "8 ct chick fil a grilled nuggets", [('chickfila_grilled_nuggets_8','count',8,None)]),
 ('shorthand', "subway italian bmt footlong", [('subway_italian_bmt_footlong','footlong sub',1,None)]),
 ('shorthand', "2 tsp evoo", [('171413','tsp',2,None)]),
 ('shorthand', "10 ritz whole wheat crackers", [('snack_ritz_whole_wheat','cracker',10,None)]),
 ('shorthand', "1 c cooked couscous", [('169700','cup',1,None)]),
 ('shorthand', "4oz cooked shrimp + 1c cooked rice noodles", [('171971','oz',4,None),('168914','cup',1,None)]),
 ('shorthand', "100 g raw raspberries", [('167755','g',100,None)]),
 # slang and casual framing
 ('slang', "just smashed a whole panera mac and cheese bowl lol", [('panera_mac_cheese','bowl',1,None)]),
 ('slang', "grabbed a chick fil a sandwich on the way home", [('chickfila_sandwich','sandwich',1,None)]),
 ('slang', "post gym: 170g cooked chicken breast skinless + 1 cup cooked white rice", [('171477','g',170,None),('168878','g',158,None)]),
 ('slang', "snacked on 6 hostess powdered donettes ngl", [('snack_hostess_donettes_powdered','donut',6,None)]),
 ('slang', "munched 30g raw pistachios", [('170184','g',30,None)]),
 ('slang', "crushed 5 milano cookies after dinner oops", [('snack_milano_milk_chocolate','cookie',5,None)]),
 ('slang', "my usual: 2 hard boiled eggs and a banana", [('173424','egg',2,None),('173944','medium',1,None)]),
 ('slang', "inhaled a chipotle chicken serving and a white rice serving", [('chipotle_chicken','serving',1,None),('chipotle_white_rice','serving',1,None)]),
 ('slang', "had a clif bar crunchy peanut butter before my run", [('snack_clif_crunchy_peanut_butter','bar',1,None)]),
 ('slang', "dinner = 6 oz baked cod and 125g boiled asparagus", [('171956','oz',6,None),('168390','g',125,None)]),
 ('slang', "breakfast rn: 1 cup oatmeal cooked w/ water", [('173905','cup',1,None)]),
 ('slang', "lowkey ate 2 orders of panda express orange chicken", [('pandaexpress_orange_chicken','serving',2,None)]),
 ('slang', "kinda had an uncrustables grape", [('snack_uncrustables_grape','sandwich',1,None)]),
 ('slang', "tossed back 8 fl oz skim milk", [('171269','floz',8,None)]),
 ('slang', "lunch rn 1 panda express chow mein side", [('pandaexpress_chow_mein','side',1,None)]),
 # typos (common, unambiguous)
 ('typo', "2 hard boild eggs", [('173424','egg',2,None)]),
 ('typo', "1 bananna", [('173944','medium',1,None)]),
 ('typo', "150g cooked brocoli", [('169967','g',150,None)]),
 ('typo', "1 cup cooked spagetti", [('169737','cup',1,None)]),
 ('typo', "100g cooked chikpeas", [('173757','g',100,None)]),
 ('typo', "1 tbsp humus", [('174289','tbsp',1,None)]),
 ('typo', "3 oz smoked salmn", [('173687','oz',3,None)]),
 ('typo', "1 cup cooked lentls", [('172421','cup',1,None)]),
 ('typo', "120g firm tofo", [('172475','g',120,None)]),
 ('typo', "28g feta chesse", [('173420','g',28,None)]),
 # caps, odd spacing, punctuation
 ('caps', "150G COOKED WHITE RICE", [('168878','g',150,None)]),
 ('caps', "2 HARD BOILED EGGS!!!", [('173424','egg',2,None)]),
 ('caps', "Lunch:   5 oz   cooked  atlantic salmon ,  1 cup cooked  brown rice", [('175168','oz',5,None),('169704','cup',1,None)]),
 ('caps', "1 Banana.", [('173944','medium',1,None)]),
 ('caps', "Breakfast - 2 slices rye bread; 1 tbsp salted butter", [('172684','slice',2,None),('173410','tbsp',1,None)]),
 ('caps', "100g...cooked tempeh", [('172467','g',100,None)]),
 ('caps', "Greek Yogurt (plain, nonfat) 200g", [('170894','g',200,None)]),
 ('caps', "1 cup cooked lentils / 1 cup sliced cucumber", [('172421','cup',1,None),('168409','cup',1,None)]),
 ('caps', "2 Mini Babybel Original", [('snack_babybel_original','piece',2,None)]),
 ('caps', "SUBWAY ITALIAN BMT 6 INCH", [('subway_italian_bmt_6in','6-inch sub',1,None)]),
]

# white rice cup reference: one cup = 158 g (USDA 168878 cup portion)
def build():
    out = []
    for n, (group, text, parts) in enumerate(CASES, 1):
        items = []
        for source, unit, q, as_unit in parts:
            if source == '168878' and text.startswith('post gym'):
                item = ref(source, 'g', 158)
                item.update(q=1, measure='cup')
            else:
                item = ref(source, unit, q, as_unit)
            items.append(item)
        out.append({'id': f'M{n:03d}', 'group': group, 'turns': [{'text': text, 'items': items}]})
    return out

if __name__ == '__main__':
    panel = build()
    assert len(panel) == 100, len(panel)
    path = root / 'tests/fixtures/messy-100-2026-12-20.json'
    data = json.dumps(panel, indent=1) + '\n'
    path.write_text(data)
    digest = hashlib.sha256(data.encode()).hexdigest()
    (root / 'tests/fixtures/messy-100-2026-12-20.json.sha256').write_text(digest + '\n')
    print(len(panel), digest)
