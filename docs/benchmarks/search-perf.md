# Offline food search

The baseline took 27.65 ms per eight local searches with the bundled catalog and 0.08 ms with an empty catalog. Each scan compared query variants to 592 name, brand and alias fields across 107 active foods. It repeatedly normalized and tokenized both sides and computed full edit distances for one-edit matches.

The updated search prepares the bundled fields once on first use and the query variants once per scan. It compares suffixes after the first mismatch for one-edit checks. Caller-supplied catalogs are prepared afresh. No user queries or results are saved by this optimization.

| Eight-query batch | Baseline p50 / p95 (ms) | Updated p50 / p95 (ms) | Median reduction |
| --- | ---: | ---: | ---: |
| Local results | 27.65 / 28.40 | 1.98 / 2.15 | 92.8% |
| Offline response including ranking and identity checks | 41.15 / 42.42 | 6.67 / 6.95 | 83.8% |

Measured in Vitest 4.1.6 on Windows with Node v26.13.1. Both runs used the original brand lexicon. Each mode used five warmup batches followed by 30 measured batches and nearest-rank percentiles. These timings exclude cold startup, HTTP, storage, external providers, AI and rendering.

## Reproduce

Start at revision `04cc8c5` with `tests/food-search-perf.test.ts` copied in. Repeat with only the updated `lib/food-search.ts` added to that setup to isolate this change. From PowerShell run

```powershell
$env:BENCH_FOOD_SEARCH = '1'
npm test -- tests/food-search-perf.test.ts --reporter=verbose
Remove-Item Env:BENCH_FOOD_SEARCH
```

The test fixes the eight inputs and checks their result ordering. Timing is opt-in and has no machine-dependent pass threshold.
