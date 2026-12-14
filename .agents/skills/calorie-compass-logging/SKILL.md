---
name: calorie-compass-logging
description: Reproduce, fix, and verify MacroMesh meal-logging regressions involving food parsing, nutrition sources and trust labels, saved corrections, learned foods, or dashboard nutrition totals.
---

# MacroMesh logging regression workflow

Start with the reported utterance or edit, expected result, and affected surface. Use synthetic fixtures for missing repro data. Trace the normal entry point and consult [the nutrition contract](../../../docs/NUTRITION_PIPELINE.md) and [the production resolution path](../../../docs/FOOD_RESOLUTION_PIPELINE.md) as relevant.

## Implement and verify

The coordinating agent follows the steps below. If you were assigned the builder or verifier role, carry out that role directly.

1. Follow "One manager" in AGENTS.md. The main agent implements and verifies directly by default.
2. Only the manager decides whether independent review is necessary. Share existing evidence and scope any review to the unresolved question.
3. Resolve findings and check affected behavior directly. Report what passed and any remaining gaps.

## Compare behavior

Before changing prompts, routing or repair logic, run `npm run qa:agents` and keep the printed JSON path. Run `npm run qa:agents -- <path>` after the change. Read the [checkpoint action](../../../docs/runbooks/agent-checks.md#checkpoint-decisions) before another attempt. Pass the latest comparable JSON when checking the next repair. Inspect changed cases individually. Correct a failed invariant at its first wrong stage, then rerun the same case. Stop after two repair attempts and report unresolved cases. Use `npm run qa:replay` for the broader save and edit paths. See [agent checks](../../../docs/runbooks/agent-checks.md).

## Select checks for the change

Choose from these checks based on coverage. Reuse equivalent passing results and avoid running overlapping suites twice.

- For parsing and conversation, check that named items and portions survive through review and only save on explicit confirmation. Run `npm run qa:assistant` or the relevant conversation or client test.
- For source and serving changes, verify the matched identity, serving basis, and trust badge. Use the relevant cases from `npm run test:food-search` or `npm run test:food-intelligence`, and `npm run test:release-food` for cross-pipeline changes.
- For a saved correction, check that the same meal ID persists, unrelated items and source metadata remain correct, and affected calories/macros update in the dashboard. Check that portion-only changes do not create a learned food. Start with `npm test -- tests/meal-logging-regression-hardening.test.ts tests/meal-edit-learns-corrections.test.ts tests/dashboard-aggregation.test.ts`.
- Pilot case: log “2 rice cakes with peanut butter and blueberries,” confirm both toppings appear, save, then correct the rice-cake quantity to one. Verify the original meal is updated, both toppings remain, and the dashboard reflects the recalculated totals. If checks cover these stages separately, report the combined flow as unverified.

Follow the repository verification gates for normal code changes. Use local fixtures for repeatable checks and preserve the distinction between mocked evidence and live or end-to-end behavior.
