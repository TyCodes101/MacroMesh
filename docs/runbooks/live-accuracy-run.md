# Frozen conversation check

The first offline pass is complete. Keep this panel out of routine regression runs until Tyler has read the results. For offline capture the opt-in Vitest file reads MM_FROZEN_INPUT and writes a new MM_FROZEN_OUT. Score captures with `node scripts/score-frozen.mjs <file>`.

## Before any live run

Get separate spend approval. Use a disposable self-hosted preview, never Vercel, production or shared Neon. In a clean clone without env files, use an empty local Postgres database with a new role restricted to this database. Set DATABASE_URL only to this disposable database. Leave other provider credentials, telemetry and all real OpenAI keys out of the app. Allow the app network access only to the local database and gateway. Set OPENAI_API_KEY to `panel-placeholder`, OPENAI_BASE_URL to `http://127.0.0.1:4892/v1`, and OPENAI_MEAL_MODEL to `gpt-4.1-mini`. Build the approved revision and start the isolated preview with `npm run start -- -H 127.0.0.1 -p 4891`. Check local rate limits for 261 turns. Use a clean tmp directory.

Dry run with `node scripts/panel-preview.mjs`. The estimate uses one call per turn, 4,000 context tokens plus one token per three message bytes, 750 output tokens, and repository input/output prices of $0.40/$1.60 per million. Verify current prices before authorizing. The gateway reserves a conservative input byte bound plus message and schema overhead and the full output allowance before every call, including retries. It refuses requests past $2 at those rates. It does not limit unrelated account usage. A refusal, unsupported API shape, rate limit or upstream failure invalidates the run. Never restart under the same approval.

Only in the separate gateway shell, supply PANEL_GATEWAY_KEY from the secret store and set PANEL_ISOLATED=yes after verifying isolation. After approval run once

```
node scripts/panel-preview.mjs --live && node scripts/score-frozen.mjs tmp/live-panel.json
```

Inspect the gateway reservation and preview errors before interpreting results. Keep output local. Stop the preview and discard the database afterwards.
