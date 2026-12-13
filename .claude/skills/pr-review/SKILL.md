---
name: pr-review
description: Review a MacroMesh pull request or local diff before merge for wrong-food risk, trust-label honesty, data loss, iOS contract breaks and missing evidence. Use when asked to review a PR or a change.
---

# MacroMesh PR review

Review as the manager. Do not start a specialist unless "One manager" in AGENTS.md calls for one.

## Gather

1. Read the PR's HEAD commit, file list and description. For a local change use `git diff` against the merge base. Include new files.
2. Note the acceptance criteria and which checks already ran on that exact commit, with test counts. A green job with no expected tests is missing evidence.

## Check, in this order

1. **Wrong food.** Can any path now return a food the person did not name, drop a named food, change an explicit amount, unit, brand or preparation, or present an uncertain match as `Verified` or `Matched`? Does every route that returns food still pass through `lib/nutrition/trust/finalize.ts`?
2. **Trust copy.** Does `lib/trust.ts` or the review card still describe source counts honestly? A confidence score must never promote a label.
3. **Data.** Do saves stay explicit and idempotent? Does an edit keep the meal ID, unrelated foods, source metadata and notes, and refresh Today? Do portion-only edits stay out of learned foods? Read every migration in `prisma/migrations/`; it runs on production at deploy.
4. **Contracts.** Any change to an API response shape, `X-Calorie-Compass-*` header, storage or keychain key, or route that the shipped iOS app uses? Check `ios/BackendContract.md` and the Swift decoder.
5. **Scope.** Unrelated files, leftover debug code, secrets, files owned by another open PR, or `codex/*` work folded into a `claude/*` PR.
6. **Evidence.** Are there tests for the changed behavior, including a case that failed before the fix? For food changes, were the offline gates run (`npm run accuracy:gate`, `npm run reliability:nutrition`, `npm run qa:assistant`)?

## Report

Lead with blocking findings: file and line, what goes wrong, a concrete input that shows it. Then non-blocking notes. Then what was verified and what was not. Do not run the full suite again if it already passed on the same commit. Post review comments on GitHub only when asked.
