# Meal quality and runtime

## Offline stress test

From PowerShell, set these process variables for the command only. The usual corpus gate still runs in CI.

~~~powershell
$env:MM_STRESS = '1'
$env:MM_CORPUS_OUT = Join-Path $env:TEMP 'meal-stress.jsonl'
try { npm run qa:corpus } finally { Remove-Item Env:MM_STRESS, Env:MM_CORPUS_OUT }
~~~

The generator joins known, sourced servings into 5,000 distinct conversations absent from the original panel, including 1,251 follow-ups. Each group has 1,000 cases. The five groups cover custom restaurant orders, ordinary restaurant orders, slang, branded foods and measured generic foods. These are new combinations of existing foods, not independent live samples. The grader checks expected items and their calorie ranges. It does not assign new total ranges for composed meals.

| Offline worst turn | Before | After |
|---|---:|---:|
| Confidently wrong | 28 | 0 |
| Right trusted | 17 | 3 |
| Right estimated | 1,010 | 1,039 |
| Estimate off | 2,174 | 2,221 |
| Incomplete | 1,771 | 1,737 |

The zero only covers the most serious grader category. A separate weighed side can now be flagged for review where the old combined bowl had passed an aggregate range. Inspect the JSONL for missing foods, review flags and portions. The adjacent summary reports local handler time excluding network, live providers and device rendering.

## Runtime sample

Pipe matching Vercel JSONL windows to the summarizer in a linked project. Never save raw production logs to a fixture. Use the same time bounds for both queries.

~~~powershell
$end = (Get-Date).ToUniversalTime()
$start = $end.AddDays(-1).ToString('o')
$until = $end.ToString('o')
& {
  vercel logs --environment production --json --limit 10000 --since $start --until $until
  vercel logs function-invocations --environment production --json --limit 10000 --since $start --until $until
} | node scripts/meal-runtime.mjs
~~~

The cost estimate uses existing OpenAI usage events for assistant POST requests. Calls without usage events, provider fees and platform costs are excluded. The identified-user average covers only turns with an intent identity. Duration percentiles measure function runtime. Successful meal POSTs may include manual logs and idempotent retries, so the ratio is a workload measure, not an attribution to individual meals. Check limits and missing events before comparing windows.
