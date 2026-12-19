# MacroMesh preview validation

This is a plan only. Wait for Tyler to say “yes live run”. Use an isolated preview, synthetic users, new storage and a dedicated shared spend counter. Never point it at production. Keep nightly runs off.

## Budget

Use a hard $3 total ceiling. Set OPENAI_DAILY_SPEND_CAP_USD=2.50 on the preview, restart it and confirm the value is active. The app records costs after responses, so that flag alone cannot guarantee the ceiling. Run serially and reserve worst-case input and maximum output cost before each call. Reject requests without a known price or token bound, retries included. Stop if accrued spend plus the next reservation could exceed $3. Require free provider access or count its maximum charge too. If a hard preflight limit cannot be enforced, do not start.

Using the repo's gpt-4.1-mini cost table, 370 calls averaging 3,000 input and 400 output tokens cost about $0.68. Three such calls per case cost about $2.04. Recheck pricing, model, token counts and turn counts before approval. These are planning estimates.

## Procedure

1. Check the A and B SHA-256 values in the [panel record](../benchmarks/zero-wrong-panels.md). Keep expected answers out of all requests.
2. Replay the same user turns against the preview with model and providers enabled. Preserve state within a case and reset it between cases. Record route, flags, items, question, provider, latency and usage under the case ID. Stop on budget refusal. Report missing requests separately.
3. Use the same response shape as tests/score-zero-wrong.test.mjs with a fresh preview prefix. Grade through scripts/score-frozen.mjs and run the wrongFoodOracle on independently specified evidence where available. Compare identical IDs and denominators. Report correct, critical, major, minor, asked, missing and range, plus all new trusted errors.
4. Offline mocked parsing can miss meals a model would understand. A model can also introduce new errors. Offline results do not establish live trust or provider accuracy. Keep the two reports separate.

