# Agent checks

## Choose the smallest workflow

| Task | Owner | Evidence to return |
| --- | --- | --- |
| Single bug or code question | Manager | Reproduction, first wrong step, focused check |
| Logging or model change | Manager using calorie-compass-logging | Matched offline scores and failing case IDs |
| Requested implementation delegation | Builder with one file set | Scoped diff, check result and open risk |
| Interaction question | Read-only designer under AGENTS.md | Up to three observations with acceptance checks |
| Unresolved nutrition, trust or data-loss risk | Read-only verifier under AGENTS.md | Pass, fail or unverified per criterion and one counterexample for each failure |

Start with the user goal and one measurable acceptance check. Give each permitted worker the question, paths, scope and prior results. Keep at most two independent activities running. Serialize shared writes and database changes. Stop once the criterion passes. After two unsuccessful repairs, report the evidence and reassess the hypothesis. Only the manager reconciles findings and controls a release.

## Evaluate a change

1. Run `npm run qa:agents` before editing. Save the printed JSON path, including for a failing baseline. The npm precheck scans for secret patterns. The two Vitest workers run independent suites with fetch blocked. A failed check exits nonzero.
2. Make the smallest relevant change. Run `npm run qa:agents -- tmp/agent-evals/<baseline>.json` using the actual path. The runner compares the same grader, case IDs and scripted turn counts. It rejects changed fixtures and missing, skipped or failed cases. If you need new fixtures, establish a fresh baseline on the previous implementation first.
3. Inspect each changed outcome. Require all 20 to pass. For a performance claim measure the proposed improvement separately. The ten historical logging examples and ten edit scenarios are regression coverage. Their 30 scripted turns describe test inputs. They do not measure how many turns people need in production. Offline requests consume zero provider tokens. Live cost and accuracy remain unmeasured.
4. The broader `npm run qa:replay` checks save, edit, trust, and repair behavior. Follow AGENTS.md for release checks. Food Intelligence CI saves score reports for 14 days. Reports include revision, dirty state, grader fingerprint and per-case outcome. Do not upload raw transcripts.

## Meal assistant boundaries

Count edits take the deterministic path when possible. A single pending item, a recent unambiguous addition, or a selection within the same pending revision can supply the target. If unclear, keep the meal intact and ask which food. The server returns an optional countFocus with the pending ID, version, item index and name. Ignore stale selection data. Older clients can omit the field.

For a missed food, the server checks the first parse, sends only the omitted parts through at most one repair, and verifies that each retained candidate reduces the omissions. Source checks and explicit review still run. No worker, repair, model score or evaluation can authorize a save or deployment.
