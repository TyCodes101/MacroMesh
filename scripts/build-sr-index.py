"""Build the offline exact-match index from the USDA SR Legacy (April 2018) CSV zip.
Usage: python scripts/build-sr-index.py path/to/archive.zip
No network. FDC ids and original descriptions are retained for audit.
"""
import csv
import io
import json
import re
import sys
import zipfile
from collections import defaultdict
from pathlib import Path

archive = zipfile.ZipFile(sys.argv[1])


def rows(table):
    path = next(p for p in archive.namelist() if p.split('/')[-1] == table + '.csv')
    return csv.DictReader(io.TextIOWrapper(archive.open(path), encoding='utf8'))


keys = {'1008': 'calories', '1003': 'protein', '1004': 'fat', '1005': 'carbs',
        '1079': 'fiber', '2000': 'sugar', '1093': 'sodium'}
nutrition = defaultdict(dict)
for row in rows('food_nutrient'):
    key = keys.get(row['nutrient_id'])
    if key:
        nutrition[row['fdc_id']][key] = float(row['amount'])

portions = defaultdict(list)
for row in rows('food_portion'):
    portions[row['fdc_id']].append(row)


def names(description):
    # Keep preparation, species and qualifiers. Only simplify unambiguous forms.
    name = description.lower()
    head, *rest = name.split(', ')
    if len(rest) == 1 and rest[0] in ('raw', 'cooked', 'fresh', 'dried', 'dry', 'uncooked'):
        yield rest[0] + ' ' + head
        yield head + ' ' + rest[0]
    if head in ('cheese', 'nuts', 'seeds', 'spices') and rest:
        yield ' '.join(rest) + (' cheese' if head == 'cheese' else '')
        # Bare adjectives and other food names cannot identify a cheese.
        if head == 'cheese' and len(rest) == 1 and rest[0] not in (
                'cream', 'blue', 'brick', 'caraway', 'mexican blend', 'monterey', 'swiss'):
            yield rest[0]
        if head == 'seeds':
            yield ' '.join(rest[::-1]).removesuffix(' seed') + ' seeds'
    if head == 'nuts' and len(rest) == 2 and rest[-1:] == ['dried']:
        yield rest[0]
    if head == 'nuts' and len(rest) == 3 and rest[-1:] == ['without salt added']:
        yield rest[1] + ' ' + rest[0]
    if head == 'nuts' and rest[-1:] == ['blanched']:
        yield 'blanched ' + rest[0].split(' or ')[0]
    if head == 'yogurt' and rest[:2] == ['greek', 'plain'] and len(rest) == 3:
        yield 'plain ' + rest[2] + ' greek yogurt'
        yield 'greek yogurt plain ' + rest[2]
    if rest[-3:] == ['cooked', 'boiled', 'without salt'] or rest[-4:] == ['cooked', 'boiled', 'drained', 'without salt']:
        if len(rest) == 4 and rest[0] in ('mature seeds', 'cooked'):
            yield 'boiled ' + head
            yield 'cooked ' + head
    if head in ('peas', 'beans') and rest[1:] == ['mature seeds', 'cooked', 'boiled', 'without salt']:
        yield 'boiled ' + rest[0] + ' ' + head
        yield 'cooked ' + rest[0] + ' ' + head
    if head == 'plantains' and len(rest) == 2:
        yield rest[1] + ' ' + rest[0] + ' plantain'
    if head == 'fish' and rest[-1:] == ['cooked'] and len(rest) == 3:
        yield 'cooked ' + rest[1] + ' ' + rest[0]
        yield 'baked ' + rest[1] + ' ' + rest[0]
    if name == 'passion-fruit, (granadilla), purple, raw':
        yield 'purple passion fruit'
    if name.endswith(', dried, uncooked') or name.endswith(', dried, sulfured, uncooked'):
        yield 'dried ' + head
    if name.endswith(', raw, traditional varieties'):
        yield 'raw ' + head
    if head == 'raisins' and rest[-1:] == ['seedless']:
        yield rest[0] + ' raisins'
    if head == 'seeds' and rest[:2] == ['sesame butter', 'tahini'] and 'unspecified' in name:
        yield 'tahini'


def menu(name, measures):
    if not re.match(r"^(?:McDONALD'S|BURGER KING|WENDY'S|KFC|POPEYES|SUBWAY|TACO BELL|PIZZA HUT|DOMINO'S)\b", name, re.I):
        return
    if not measures:
        return
    measure = measures[0]
    unit = measure['modifier'].lower().split()[0].rstrip(',')
    if unit == 'inch' and float(measure['amount']) == 6:
        unit = 'sub'
    elif float(measure['amount']) != 1 or unit not in (
            'item', 'sandwich', 'strip', 'slice', 'thigh', 'breast', 'wing', 'drumstick',
            'serving', 'burrito', 'biscuit', 'wrap', 'breadstick', 'package', 'regular', 'piece'):
        return
    return unit, float(measure['gram_weight'])


records = []
for food in rows('food'):
    key, description = food['fdc_id'], food['description']
    n = nutrition[key]
    if not {'calories', 'protein', 'carbs', 'fat'} <= n.keys() or not 0 < n['calories'] <= 900:
        continue
    # Each Frosty size is a separate serving. Never infer one for an unsized order.
    if description == "WENDY'S, Frosty Dairy Dessert":
        for measure in portions[key]:
            size = measure['modifier'].split()[0]
            if size in ('junior', 'small', 'medium', 'large') and float(measure['amount']) == 1:
                records.append(dict(fdcId=int(key), name=description.replace('Frosty', size + ' Frosty'),
                                    aliases=[], grams={'serving': float(measure['gram_weight'])},
                                    per100g=n))
        continue
    # Only count-sized portions can be used for discrete pieces. A package
    # weight must never become the weight of one piece.
    menu_size = menu(description, portions[key])
    if not menu_size and int(food['food_category_id']) not in (1, 2, 9, 11, 12, 15, 16, 20):
        continue
    aliases = [] if menu_size else sorted(set(a for a in names(description) if re.fullmatch('[a-z ]+', a)))
    if not (menu_size or aliases):
        continue
    records.append(dict(fdcId=int(key), name=description, aliases=aliases,
                        grams=dict([menu_size]) if menu_size else {'g': 1}, per100g=n))

path = Path(__file__).resolve().parents[1] / 'data/sr-index.json'
path.write_text('[\n' + ',\n'.join('  ' + json.dumps(r, sort_keys=True) for r in records) + '\n]\n', encoding='utf8')
print(len(records), 'references')
