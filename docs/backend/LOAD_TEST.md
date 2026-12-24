# Load test (2026-12-04)

Two parts: the plain backend routes, load-tested locally, and the AI logging route, measured from the simulated-user runs against preview deployments. AI routes were not load-tested directly, because every request spends real OpenAI money and previews share the production database.

## Backend routes (History, Today, save, edit, delete)

**Setup:** a production build (`next build && next start`) on a 4-core container with Postgres 16 holding 2,000 users, 600,000 meals and 1.8 million food items (`scripts/db/perf-seed.sql`, with the migration from this PR). `scripts/load/backend-load-test.mjs` runs N virtual users, each signed in as its own seeded user from its own IP, with about one action per second each: 35% History (30% of those also load an older page), 35% Today, 30% save a meal (half then edit it), then delete it. Rate limiting ran through the Postgres counter store, as in production.

| Concurrent users | Requests/s | History p50 / p95 | Today p50 / p95 | Save p50 / p95 | Errors |
| --- | --- | --- | --- | --- | --- |
| 100 | 144 | 13 / 28 ms | 10 / 29 ms | 23 / 60 ms | none |
| 300 | 257 | 222 / 753 ms | 294 / 772 ms | 646 / 1,248 ms | none |

- At 100 concurrently active people (which already means thousands of daily users), every route answers in well under 100 ms at p95.
- At 300 the single server process tops out at about 250 requests a second. During that run the Node process was at 220% CPU while Postgres sat at 10 to 20% per connection, so the limit is the app server, not the database. On Vercel each function instance has its own CPU and instances are added as traffic grows, so this isn't a ceiling in production.
- Rate limits behaved: with no think time, one user saving nonstop got 429 after 60 writes a minute, as configured. With realistic pacing, nobody hit a limit.
- Prisma held 9 connections (its default for 4 CPUs). On Vercel each instance opens its own pool, so `DATABASE_URL` must be Neon's **pooled** (`-pooler`) string, which accepts up to 10,000 client connections. Migrations use `DATABASE_URL_UNPOOLED`.

Reproduce:

```bash
psql "$LOCAL_URL" -f scripts/db/perf-seed.sql
# map seeded users to guest sessions (local throwaway database only)
psql "$LOCAL_URL" -c "UPDATE \"User\" SET email = (substr(md5(id),1,8)||'-'||substr(md5(id),9,4)||'-4'||substr(md5(id),14,3)||'-a'||substr(md5(id),18,3)||'-'||substr(md5(id),21,12))||'@guest.caloriecompass.local' WHERE id LIKE 'u%'"
DATABASE_URL="$LOCAL_URL" npx next build && DATABASE_URL="$LOCAL_URL" npx next start -p 3456 &
LOAD_USERS=100 LOAD_SECONDS=30 LOAD_THINK_MS=1000 node scripts/load/backend-load-test.mjs
```

The script refuses any host other than localhost unless `LOAD_ALLOW_REMOTE=yes`.

## AI meal logging (`/api/meal-assistant`)

From the last eight simulated-user runs (141 meals each, 4 at a time, real OpenAI and nutrition lookups):

| | p50 | p95 |
| --- | --- | --- |
| Time to log one described meal | 9.0 to 10.6 s | 15 to 23 s |

- This is the slowest thing in the app by far, and it was already this slow before this PR's changes.
- Each request makes about 3 gpt-4.1-mini calls, and each call takes about 3 to 7 seconds (`openai.intent` timings in the logs) even though it returns only 35 to 200 tokens. The calls run one after another, so their latency adds up.
- Cost isn't the issue: about $0.0012 per meal message.
- Fixing it is food-pipeline work (`lib/ai/runMealAssistant.ts`), which this PR stays out of. Options worth measuring there: run independent calls in parallel, stream the reply, and check whether the structured-output schema or prompt size explains the per-call time.

## Launch-rush check (2026-12-16)

Production's Neon compute is capped at **0.25 CU** (about a quarter of one CPU, 1 GB RAM) on the Free plan, so this run squeezed the local Postgres to match: a cgroup with a 25% CPU quota and a 1 GB memory limit. Same seed (2,000 users, 600,000 meals), same script, one `next start` process on 4 cores, rate limits through the Postgres counter store.

| Database | Concurrent users | Requests/s | Today p50 / p95 | Save p50 / p95 | Postgres throttled | Errors |
| --- | --- | --- | --- | --- | --- | --- |
| 0.25 CPU | 100 | 139 | 11 / 363 ms | 21 / 287 ms | 35% of periods | none |
| 0.25 CPU | 200 | 192 | 269 / 580 ms | 397 / 996 ms | 97% of periods | none |
| 0.25 CPU | 300 | 190 | 757 / 1,072 ms | 1,089 / 1,904 ms | saturated | none |
| 1 CPU | 300 | 278 | 304 / 714 ms | 451 / 1,278 ms | no (Node is the limit) | none |

- At prod's size the database, not the app, is the ceiling: about 190 requests a second, or roughly 150 to 200 people using the app at the same moment. Past that nothing fails, it just slows down.
- Query time is tiny (pg_stat_statements: 38,000 statements took 1.5 s of execution in a 20 s run). The CPU goes to per-statement overhead, about 12 statements per request. Rate-limit upserts are 11% of statements.
- On the Free plan the 0.25 CU cap should stay: a bigger cap burns the 100 CU-hours a month faster, and running out suspends the database until the 1st. On a paid plan, set autoscaling to 0.25 to 2 CU.

### AI logging while OpenAI is overloaded

`scripts/load/openai-overloaded-mock.mjs` makes every OpenAI call wait 1.5 s and answer 429, then `scripts/load/ai-burst.mjs` sends 200 meal messages at once from 200 guests on 200 IPs (no money spent).

| | One message | 200 at once (p95) |
| --- | --- | --- |
| Before | 15.1 s | 18.1 s |
| After | 1.9 s (first), 0.07 s while paused | 2.3 s |

- Before, the main parser's OpenAI client kept the SDK's default two retries, and the SDK sleeps for `Retry-After` on a 429, so every message sat out the 12 s parser timeout before falling back.
- Now that client has `maxRetries: 0` like the other six, and the fetch wrapper in `lib/observability/openai-usage.ts` pauses OpenAI calls on that instance for the `Retry-After` time (at most 30 s, 10 s if none) after a 429, or 5 minutes when the account is out of credit (`insufficient_quota`). Callers get the same 429 at once and take their existing no-AI path. Each pause logs `openai.rate_limited` or `openai.quota_exhausted` to Sentry.
- All 200 still got a reviewable meal with the same items and labels as before the change.

Reproduce:

```bash
OPENAI_API_KEY=sk-test-not-real NODE_OPTIONS="--import ./scripts/load/openai-overloaded-mock.mjs" npx next start -p 3457 &
N=200 node scripts/load/ai-burst.mjs
```

## Mixed crowd, with chat and food search (2026-12-24)

The runs above left out chat and search. This one mixes everything: 100 people on one `next start` process, 514,000 meals (40 accounts with three years of logging), a pool of 5 connections, and faked OpenAI (1.5 s) and food databases (0.3 s). Nothing left the machine.

Old and new code took turns under the same conditions, two 20-second rounds each. Both rounds are shown as p50 / p95 in ms.

| 100 people at once | Before | After |
| --- | --- | --- |
| Today | 231 / 1,171 and 497 / 2,669 | 58 / 362 and 69 / 296 |
| Save a meal | 443 / 1,564 and 537 / 3,075 | 98 / 554 and 124 / 396 |
| Food search | 2,245 / 4,438 and 2,586 / 4,956 | 1,808 / 3,241 and 2,034 / 3,286 |
| Chat message | 2,929 / 5,401 and 3,234 / 5,105 | 1,738 / 4,128 and 1,846 / 4,190 |

- The limit was CPU in the app server, not the database. Each food search read the whole catalog about 110 ms at a time, and everyone else on that instance waited. It is now about 57 ms, with identical results.
- Exporting a three-year account blocked the instance for about 7 s. It now takes about 1 s.
- At 300 people one process is still saturated: no errors, but some waits reach 10 s. Vercel adds instances before that point. A pool of 20 connections did not help.
- When OpenAI stops answering, three long timeouts in a row start a 30 s pause (`openai.not_answering`), then one call checks. Messages sent during the pause answer in about 0.1 s instead of about 15 s.
