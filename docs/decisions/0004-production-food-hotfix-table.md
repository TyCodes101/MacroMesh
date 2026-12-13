# 0004. Production food hotfix table

Status: accepted, shipped in PR #114 (December 2026).

## Context

A reported wrong food in production previously needed a code change, review and deploy before it stopped reaching other people.

## Decision

The `FoodHotfix` table holds `block`, `review` and `replace` rules matched by record words or `id:<record id>`, optionally limited by query words. They apply after the finalize step on food search, the meal assistant, meal parsing, barcode and menu scan, are cached for about 60 seconds and fail open. `scripts/food-hotfix.ts` lists, adds and turns off rules.

## Consequences

- A wrong food can be stopped in about a minute without a deploy. Adding a row is a production change and needs Tyler's approval.
- Each rule needs a note naming the report and what was wrong; stopgaps should use `--expires-days` and be followed by a code or catalog fix.
- See [the runbook](../runbooks/food-hotfix.md).
