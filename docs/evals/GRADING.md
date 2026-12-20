# First-try meal grading

Freeze the inputs, source facts and grader before scoring. Score every turn. A
conversation passes when every turn passes. Report regression and development
panels separately from an unseen holdout.

- Identity requires the frozen source ID or a reviewed equivalent specified in
  the fixture. Each expected row consumes one output row. Missing and extra rows
  are separate errors. A combined row cannot stand in for separately named foods.
- Portion requires the stated count and unit, or an equivalent measured weight.
  A counted branded item with the correct count does not need an unclaimed gram
  value. If the row reports grams, check them as well. The weight tolerance is
  0.51 g and the count tolerance is 0.002 for fractional quantities.
- Energy must be within 5% or 3 kcal, whichever is greater. Protein, carbs and
  fat must each be within 8% or 1 g. Missing or nonnumeric evidence fails.
- A wrong row marked Verified or Matched is a false trust occurrence. A correct
  row marked Needs Review fails the pass metric and is counted separately.
  Verified requires an authoritative record for the actual food and portion.
  Exact scaling of a published serving can qualify. An unknown size cannot.
- For an ask-only turn, require a question, all explicitly expected options
  and no trusted rows. An unsolicited clarification on a resolved turn fails.
- Corrections preserve unrelated rows. Compare unchanged expected foods across
  turns, including their label, source, amount and nutrients in the output.
- A reply that claims verification while a displayed row is below Verified is
  a contradiction. A preview must not save automatically.

Report denominators as conversations, turns, expected food rows, returned rows,
trusted rows or unchanged companions as appropriate. Keep the older
`grade-portions.mjs` strict checks available as a separate diagnostic.

The wording gate measures whether phrasing changes the response. A stable
response can still be wrong, so the gate cannot replace the frozen source
comparisons. The generated panels contain synthetic wording. Interpret product
counts without an explicit unit with care because a count can refer to pieces
or to packs.
