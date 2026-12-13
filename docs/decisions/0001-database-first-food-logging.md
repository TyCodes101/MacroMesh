# 0001. Database-first food logging

Status: accepted, shipped in PR #95 (December 2026).

## Context

When the chat model returned calories and macros directly, the numbers drifted between runs and could not be traced to a source. The product rule is "never an inaccurate food result; empty beats wrong."

## Decision

The model's job is to name each food and its amount in the person's own words. Nutrition numbers come from structured data: the local verified catalog, then USDA FoodData Central, then configured providers. A model estimate is the last fallback and is always shown as Estimated.

## Consequences

- Every saved food carries a source, a serving basis and assumptions.
- Coverage gaps show up as Estimated or Needs Review rather than as confident wrong numbers, so catalog and search coverage work matters.
- Changes to the assistant prompt must not reintroduce model-supplied numbers for foods the database can resolve.
