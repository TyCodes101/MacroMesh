# Dashboard weekly calorie trend

Measured the in-memory `buildWeeklyTrendFromMeals` helper on Windows with Node v26.13.1 and Vitest 4.1.6. The dashboard reads 14 days for week-over-week comparisons. The chart shows only the last seven. The original helper formatted dates and accumulated all nutrients for every meal. The new helper computes an index from the UTC timestamp and adds only calories for those seven days.

| Synthetic meals over 14 days | Baseline median µs | Updated median µs | Reduction |
| --- | ---: | ---: | ---: |
| 56 (four per day) | 47.93 | 5.63 | 88.2% |
| 5,600 (stress case) | 3,864.24 | 22.46 | 99.4% |

The typical case saves about 42 microseconds per call. These timings exclude the database, network, other dashboard calculations and rendering. They measure no end-to-end latency change.

## Reproduce

Run from the repository root in PowerShell. For the baseline use revision `04cc8c5` with the same `tests/dashboard-perf.test.ts` copied in. Repeat on the updated revision with identical dependencies.

```powershell
$env:BENCH_DASHBOARD = '1'
npm test -- tests/dashboard-perf.test.ts --reporter=verbose
Remove-Item Env:BENCH_DASHBOARD
```

Each case warms up for 20 calls. The median covers 15 batches of 500 calls for 56 meals or 5 calls for 5,600 meals. The test checks an output checksum outside each timed batch. Timings vary with machine load and have no CI threshold.
