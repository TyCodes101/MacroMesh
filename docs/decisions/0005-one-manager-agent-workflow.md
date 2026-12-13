# 0005. One managing agent

Status: accepted (December 2026).

## Context

Earlier work used Codex with three specialist roles. Running several agents by default cost a lot of usage and produced overlapping checks.

## Decision

The main conversation is the sole manager and implements, tests and reviews directly. The project agents in `.claude/agents/` (`calorie-compass-builder`, `-designer`, `-verifier`) run only under the conditions in the "One manager" section of `AGENTS.md`. The designer and verifier are read-only and have no shell; no agent can start another. Logging triage uses the `calorie-compass-logging` skill on demand.

## Consequences

- The legacy `calorie-compass-*` IDs stay because instructions reference them.
- `.codex/agents/` and `.agents/skills/` remain for Codex. When a role changes, update both copies.
- No hooks or background automation; settings only deny reading and editing local env files.
