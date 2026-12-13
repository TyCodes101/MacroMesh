---
name: refactor
description: Restructure MacroMesh code without changing behavior, such as splitting a large file, removing duplication or dead code, or renaming internals. Use when asked to refactor, clean up or simplify code.
---

# MacroMesh refactor

A refactor changes structure, not behavior. If behavior must change, split that into its own PR.

1. **Pin behavior first.** Find the tests that cover the code (`grep` the exports in `tests/`). If coverage is thin, add a characterization or snapshot test on the current output before moving anything. Run it green on the untouched code.
2. **Respect the high-risk zones.** `lib/ai/runMealAssistant.ts`, `lib/nutrition/` and `lib/nutrition/trust/` decide which food a person gets. Removing a hardcoded estimate or matcher there can change results for real meals; gate it on the replay sweeps (`docs/REPLAY_SWEEPS.md`, $0 OpenAI) and get Tyler's OK before merging.
3. **Keep names that ship.** Do not rename API fields, `X-Calorie-Compass-*` headers, storage or keychain keys, bundle IDs, the Xcode target or the `calorie-compass-*` agent and skill IDs as part of a refactor (see "Names that stay" in `docs/architecture.md`).
4. **Small steps.** Move or delete in small commits, running the pinned tests after each. Before deleting "unused" code, search `app/`, `lib/`, `scripts/`, `tests/`, `.github/workflows/` and `ios/` for every reference, including string route paths and env var names.
5. **Finish.** Run `npm run lint`, `npm run typecheck`, `npm test` and `npm run build` once on the combined change. Report what moved, what was deleted, and the before and after test counts.
