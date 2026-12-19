"""Build data/usda-table.json from the official USDA FoodData Central CSV downloads.

Usage:
  python scripts/build-usda-table.py FoodData_Central_survey_food_csv_2024-10-31.zip \
      FoodData_Central_sr_legacy_food_csv_2018-04.zip

Download both from https://fdc.nal.usda.gov/download-datasets. No network here.
Every row keeps its FDC id, its USDA description and USDA's own portion text, so any number the
app shows can be traced back to a USDA record. Matching spoken names to rows happens in
lib/nutrition/usdaTable.ts, not here.

Row: {"f": fdc id, "t": "F" (FNDDS) | "S" (SR Legacy), "n": description,
      "p": [kcal, protein, fat, carbs, fiber, sugar, sodium] per 100 g,
      "m": [[portion text, grams], ...]}  "Quantity not specified" is USDA's typical amount.
"""
import csv
import hashlib
import io
import json
import sys
import zipfile
from collections import defaultdict
from pathlib import Path

out = Path(__file__).resolve().parents[1] / 'data/usda-table.json'
# SR Legacy files use nutrient ids, FNDDS files use the older nutrient numbers.
NUTRIENTS = {'1008': 0, '1003': 1, '1004': 2, '1005': 3, '1079': 4, '2000': 5, '1093': 6,
             '208': 0, '203': 1, '204': 2, '205': 3, '291': 4, '269': 5, '307': 6}
# SR Legacy stores some energy only as Atwater-specific values.
ENERGY_FALLBACK = {'2047', '2048'}


def tables(archive):
    names = {p.split('/')[-1]: p for p in archive.namelist()}

    def rows(table):
        return csv.DictReader(io.TextIOWrapper(archive.open(names[table + '.csv']), encoding='utf8'))
    return rows


records = []
sources = []
for path in sys.argv[1:]:
    raw = Path(path).read_bytes()
    sources.append({'file': Path(path).name.split('-', 1)[-1] if Path(path).name[8:9] == '-' else Path(path).name,
                    'sha256': hashlib.sha256(raw).hexdigest()})
    archive = zipfile.ZipFile(io.BytesIO(raw))
    rows = tables(archive)
    units = {row['id']: row['name'] for row in rows('measure_unit')}
    nutrition = defaultdict(lambda: [None] * 7)
    fallback = {}
    for row in rows('food_nutrient'):
        index = NUTRIENTS.get(row['nutrient_id'])
        if index is not None:
            nutrition[row['fdc_id']][index] = round(float(row['amount']), 2)
        elif row['nutrient_id'] in ENERGY_FALLBACK:
            fallback.setdefault(row['fdc_id'], round(float(row['amount']), 2))
    portions = defaultdict(list)
    for row in rows('food_portion'):
        grams = float(row['gram_weight'] or 0)
        if grams <= 0:
            continue
        text = (row['portion_description'] or '').strip()
        if not text:
            unit = units.get(row['measure_unit_id'], '')
            unit = '' if unit == 'undetermined' else unit
            text = ' '.join(part for part in (row['amount'], unit, row['modifier']) if part).strip()
        if not text or text.lower().startswith('guideline amount'):
            continue
        portions[row['fdc_id']].append((int(row['seq_num'] or 0), text, round(grams, 2)))
    kind = 'F' if 'survey' in path else 'S'
    for food in rows('food'):
        key = food['fdc_id']
        n = nutrition.get(key)
        if n is None:
            continue
        if n[0] is None:
            n[0] = fallback.get(key)
        if any(v is None for v in n[:4]) or not 0 <= n[0] <= 902:
            continue
        records.append({'f': int(key), 't': kind, 'n': food['description'].strip(),
                        'p': [0 if v is None else v for v in n],
                        'm': [[text, grams] for _, text, grams in sorted(portions.get(key, []))]})

records.sort(key=lambda r: (r['t'] != 'F', r['f']))
body = ',\n'.join(json.dumps(r, separators=(',', ':'), ensure_ascii=False) for r in records)
out.write_text('{"sources":' + json.dumps(sources) + ',\n"foods":[\n' + body + '\n]}\n', encoding='utf8')
print(len(records), 'foods,', sum(r['t'] == 'F' for r in records), 'FNDDS,', sum(r['t'] == 'S' for r in records), 'SR Legacy')
