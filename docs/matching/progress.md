# Food matching progress

Plan: take the 125-case benchmark to 125/125, with a separate holdout to catch overfitting.

## State

- The 125-case benchmark behind the recorded 96/125 is not in this repository or its history. No benchmark score exists for current code yet.
- The holdout is `tests/fixtures/match-holdout.json`: 78 cases, each food with its USDA record, label or restaurant source. Allowed calories are 15% either side of the accepted USDA readings, and 5% either side of a published label or menu figure. Do not tune against single cases.
- Holdout runs so far are offline, with no AI model. They measure what people get when OpenAI is down, not normal use.

## Score the holdout offline

```bash
MM_FROZEN_INPUT=tests/fixtures/match-holdout.json MM_FROZEN_OUT=tmp/holdout.json npx vitest run tests/unseen-panel.test.ts
node scripts/grade-match.mjs tests/fixtures/match-holdout.json tmp/holdout.json --misses
```

The output file must not exist before the run.

## Log

| Change | Benchmark | Holdout (offline) | Holdout (live) | Latency | Cost per match |
|---|---|---|---|---|---|
| Baseline at 79f3f1f | not available | 39/78, 0 wrong rows trusted | not run | not measured | not measured |
