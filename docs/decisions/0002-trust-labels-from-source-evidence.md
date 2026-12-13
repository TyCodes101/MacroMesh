# 0002. Trust labels come from source evidence

Status: accepted.

## Context

A model's numeric confidence can be high while the matched food is wrong. A reassuring label on a wrong food is the worst outcome for the person's log.

## Decision

The labels `Verified`, `Matched`, `Estimated` and `Needs Review` reflect where the numbers came from and whether the food identity, amount and preparation were confirmed. A confidence score stays internal and never promotes a label. `lib/nutrition/trust/finalize.ts` is the single exit check on every route that returns food, and it can only demote a label or add a reason. Meal summaries count sources honestly: if two of three foods are estimated, the summary says so.

## Consequences

- New food routes must pass their results through the finalize step.
- `lib/trust.ts` wording has to stay consistent with the source counts.
- When the identity of a food is uncertain, the assistant asks one focused question and remembers the answer rather than guessing.
