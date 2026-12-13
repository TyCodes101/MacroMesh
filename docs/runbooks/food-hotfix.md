# Stop a wrong food in production

Use when a person reports a wrong food (wrong item, wrong numbers or a misleading trust label) and a code fix will take longer than a few minutes. Background: [ADR 0004](../decisions/0004-production-food-hotfix-table.md).

**Adding or changing a row is a production change. Get Tyler's go first.**

1. Reproduce with the exact query or utterance and note the record ID that came back (for example `fdc-2345678`).
2. Pick the smallest action:
   - `review` keeps the result but forces Needs Review.
   - `block` removes the record for matching queries.
   - `replace` swaps the per-100 g numbers; it needs a cited `--source`.
3. List existing rules, then add one with a note naming the report:
   ```bash
   DATABASE_URL=... npx tsx scripts/food-hotfix.ts list
   DATABASE_URL=... npx tsx scripts/food-hotfix.ts add review "id:fdc-2345678" --note "report 2026-12-13: ..." --expires-days 14
   ```
   Load `DATABASE_URL` from the existing secret system; never paste it into chat, files or logs.
4. Wait about a minute (60 s cache) and re-run the query in production. Confirm the label or result changed and nothing else did.
5. Ship the real fix (catalog, search or trust code) with a regression test, then turn the rule off: `npx tsx scripts/food-hotfix.ts off <id>`.
