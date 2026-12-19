"""Build data/fndds-index.json from USDA FoodData Central survey foods (FNDDS) CSV zip.

Usage: python scripts/build-fndds-index.py path/to/FoodData_Central_survey_food_csv_*.zip
No network. Every row keeps its FDC id and original description for audit.

A row only gets a spoken name ("pear", "hot dog") when USDA itself marks it as the plain form of
that food: "Pear, raw", "Shrimp, NFS", or a one-part description. Two rows that would share a
spoken name both lose it, so a lookup never picks between look-alikes. Household portions are
read from USDA's own portion text ("1 medium (2-1/2" dia)" -> medium: grams).
"""
import csv
import io
import json
import re
import sys
import zipfile
from collections import defaultdict
from fractions import Fraction
from pathlib import Path

archive = zipfile.ZipFile(sys.argv[1])
out = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).resolve().parents[1] / 'data/fndds-index.json'


def rows(table):
    path = next(p for p in archive.namelist() if p.split('/')[-1] == table + '.csv')
    return csv.DictReader(io.TextIOWrapper(archive.open(path), encoding='utf8'))


keys = {'1008': 0, '1003': 1, '1005': 2, '1004': 3, '1079': 4, '2000': 5, '1093': 6}
nutrition = defaultdict(lambda: [None] * 7)
for row in rows('food_nutrient'):
    index = keys.get(row['nutrient_id'])
    if index is not None:
        nutrition[row['fdc_id']][index] = round(float(row['amount']), 2)

# "1 medium (2-1/2" dia)", "1 cup, sliced", "1/2 cup", "1 large shrimp", "1 slice".
AMOUNT = r'(\d+\s+\d+/\d+|\d+/\d+|\d+(?:\.\d+)?)'
UNITS = {
    'small', 'medium', 'large', 'extra large', 'cup', 'slice', 'piece', 'tbsp', 'tsp', 'oz', 'fl oz', 'stick', 'link',
    'patty', 'bar', 'cookie', 'muffin', 'bagel', 'tortilla', 'taco', 'burrito', 'sandwich', 'can', 'bottle', 'packet',
    'pancake', 'waffle', 'egg', 'shrimp', 'wing', 'drumstick', 'thigh', 'breast', 'nugget', 'strip', 'scoop', 'roll',
    'bun', 'biscuit', 'donut', 'doughnut', 'container', 'item', 'serving', 'fruit', 'leaf', 'spear', 'stalk', 'floret',
    'grape', 'cherry', 'berry', 'nut', 'kernel', 'chip', 'cracker', 'pretzel', 'sausage', 'frank', 'hot dog', 'meatball',
}
ALIASES = {'tablespoon': 'tbsp', 'teaspoon': 'tsp', 'ounce': 'oz', 'fl oz': 'fl oz', 'extra large': 'extra large'}


def amount(text):
    parts = text.split()
    return float(sum(Fraction(p) for p in parts))


portions = defaultdict(dict)
for row in rows('food_portion'):
    text = (row.get('portion_description') or '').lower().strip()
    match = re.match(AMOUNT + r'\s+(extra large|fl oz|[a-z]+)', text)
    if not match:
        continue
    unit = match.group(2)
    unit = ALIASES.get(unit, unit[:-1] if unit.endswith('s') and unit[:-1] in UNITS else unit)
    if unit not in UNITS:
        continue
    count = amount(match.group(1))
    grams = float(row['gram_weight'])
    if count <= 0 or grams <= 0:
        continue
    # The first USDA portion for a unit is its default ("1 medium" before "1 medium, without skin").
    portions[row['fdc_id']].setdefault(unit, round(grams / count, 2))


def spoken(description):
    """The plain spoken name USDA marks for this row, or None."""
    name = description.lower().replace('"', '')
    parts = [p.strip() for p in name.split(',')]
    head, rest = parts[0], parts[1:]
    if not re.fullmatch(r"[a-z][a-z' -]*", head):
        return None
    if not rest:
        return head
    if rest in (['nfs'], ['raw'], ['plain'], ['cooked', 'nfs'], ['nfs', 'cooked'], ['cooked']):
        return head
    return None


records = []
for food in rows('food'):
    key, description = food['fdc_id'], food['description']
    n = nutrition.get(key)
    if not n or any(v is None for v in n[:4]) or not 0 <= n[0] <= 900:
        continue
    records.append({'f': int(key), 'n': description, 'g': portions.get(key, {}), 'p': [0 if v is None else v for v in n],
                    's': spoken(description)})

# A spoken name two rows share names neither ("pear, raw" and "pear, nfs" both say "pear").
counts = defaultdict(int)
for record in records:
    if record['s']:
        counts[record['s']] += 1
for record in records:
    if record['s'] and counts[record['s']] > 1:
        # Prefer the NFS row when USDA gives one: that is USDA's own default for the bare name.
        nfs = [r for r in records if r['s'] == record['s'] and r['n'].lower().endswith(', nfs')]
        if len(nfs) == 1 and record is not nfs[0]:
            record['s'] = None
for record in records:
    if record['s'] and sum(1 for r in records if r['s'] == record['s']) > 1:
        record['s'] = None

records.sort(key=lambda r: r['f'])
out.write_text('[\n' + ',\n'.join(json.dumps(r, sort_keys=True, separators=(',', ':')) for r in records) + '\n]\n', encoding='utf8')
print(len(records), 'foods,', sum(1 for r in records if r['s']), 'with a spoken name,', sum(1 for r in records if r['g']), 'with household portions')
