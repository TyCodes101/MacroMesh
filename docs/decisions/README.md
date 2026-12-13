# Decisions

Short records of choices that shape the code. Add one when a choice would surprise a new contributor or is expensive to reverse. Keep each under a page: context, decision, consequences.

| ADR | Decision |
| --- | --- |
| [0001](0001-database-first-food-logging.md) | The AI names the food and amount; the database supplies the numbers |
| [0002](0002-trust-labels-from-source-evidence.md) | Trust labels come from source evidence, never from a confidence score |
| [0003](0003-neon-with-isolated-preview-database.md) | Neon Postgres via Vercel, with a separate preview database |
| [0004](0004-production-food-hotfix-table.md) | Fix a wrong food in production with a database row, not a deploy |
| [0005](0005-one-manager-agent-workflow.md) | One managing agent; specialists only when explicitly warranted |
