# Frozen MacroMesh panels, 2026-12-18

SHA-256 over LF bytes. Do not edit the panels. Each case is a single line. Amounts have relative tolerances. Calories are synthetic grading anchors, not dietary guidance. C uses seeded test barcodes and post-OCR data. B assumes the last review for yesterday recall.

- tests/fixtures/zero-wrong-panel-A-2026-12-18.json e73542cecd8e4b6b70189c794cd1a31a61b1db5f1d0506b23d79c8a062ea1dcf
- tests/fixtures/zero-wrong-panel-B-2026-12-18.json 909bdb853df0e99165dc602606876c4d6015bcede59dff3b6be35085a92ed5b8
- tests/fixtures/zero-wrong-panel-C-2026-12-18.json 226fb20049bd524eb8aea93b165baca2dacd3f6ce7dc7c541c2caac191e62f35

## Baseline on 121081c

Run the Node Vitest file tests/score-zero-wrong.test.mjs with MM_FROZEN_STAGE=baseline (or final) and then node scripts/score-frozen.mjs baseline (or final). Start with an empty stage directory prefix. Separate JSONL progress files allow resuming an interrupted capture. See tmp for observations, which stay local.

| Panel | Fully correct | Critical | Major | Minor | Asked | Missing | Range |
|---|---:|---:|---:|---:|---:|---:|---:|
| A | 35 | 2 | 201 | 29 | 16 | 173 | 50 |
| B | 1 | 0 | 119 | 14 | 12 | 116 | 68 |
| C | 75 | 0 | 5 | 0 | 0 | 5 | 0 |

Flags overlap. Counts are cases with one or more flagged turns. A trusted identity or amount mismatch is critical. Missing and extra rows or greater than twofold estimate errors are major. Other amount, label and unnecessary question errors are minor. This is a strict synthetic comparison. Different units use energy as a proxy, and equivalent names may fail the frozen patterns. Chat uses the corpus resolver and mocked persistence. Search grades the first result. Barcode records use synthetic codes. Label and menu cases exercise post-recognition processing, without a camera or model.
