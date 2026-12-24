# Adaptive calorie targets

MacroMesh shows three numbers, **maintain**, **lose** and **gain**, and keeps them current as weight changes. Lose
weight and all three drop, so a fixed target never quietly turns into a plateau. With weekly updates on, the active
daily target moves toward the number that matches the person's goal.

Code: `lib/adaptive-targets/engine.ts` (pure, tested in `tests/adaptive-targets-engine.test.ts`),
`lib/adaptive-targets/service.ts` (database), routes under `app/api/adaptive-targets` and
`app/api/weight-entries/sync`. iOS: `AdaptiveTargets.swift`, `HealthSync.swift`, `AdaptiveTargetsCard.swift`.

## How the engine works

1. **Daily weight.** Several weigh-ins on one day are averaged. Impossible values (under 50 or over 1,000 lb) are dropped.
2. **Trend weight.** An exponential moving average with a smoothing factor of 0.1 per day (about a 10-day memory).
   Gaps compound the factor, so a week away catches up instead of counting as one day. Any single reading is clamped
   to within 2.5% of the trend before it counts, so water swings, a salty dinner or a misread scale barely move it.
3. **Weekly change.** A least-squares slope through the clamped daily weights over the last 21 days.
4. **Intake.** Logged calories per day over the same 21 days, excluding today. A day only counts if it reaches half of
   the current target and at least 800 calories. Half-logged days would make maintenance look far too low, which is
   the most dangerous failure for this kind of feature.
5. **Measured maintenance** = average intake − weekly change × 3,500 / 7. It is held between 70% and 140% of the
   formula estimate (and 1,200 to 6,000 overall) so bad data can't run away.
6. **Blending.** The measurement gets at most 80% weight against the previous estimate (or the formula on the first
   run). More complete days and weigh-ins mean more weight. This carries learning forward week to week.
7. **Three numbers.**
   - Maintain = the estimate.
   - Lose = maintain − the chosen pace × 500 per lb/week, capped at 1% of body weight a week, 25% of maintenance and
     1,000 calories. Under 18, or at a BMI of 18.5 or less, there is no deficit, matching onboarding.
   - Gain = maintain + pace × 500, capped at 0.5% of body weight a week and 500 calories.
8. **Weekly target change.** At most 150 calories per check-in, and changes under 25 are skipped as noise.
9. **Floor.** Never below 1,200 calories (1,600 for ages 13 to 17) or estimated resting energy, whichever is higher. The floor overrides the
   weekly limit: an unsafe target goes straight to the floor.
10. **Goal reached.** Within 0.5 lb of the goal weight, the target switches to maintain.
11. **Protein** stays where the person set it (it follows goal weight, not week-to-week weight). Fat is 25% of
    calories and carbs take the rest.

### When data is sparse

The engine needs 6 weigh-ins spread over at least 14 days and 10 complete logged days in the last 3 weeks. Until
then it uses the formula (Mifflin-St Jeor times activity) at the current trend weight, so the numbers still drop as
weight drops, and it tells the person exactly what's missing. If logging lapses after it has learned someone, it
keeps the learned estimate and shifts it by the formula's change for their new weight instead of starting over.

Apple Health active energy, when shared, replaces half of the self-reported activity estimate in the formula
(resting × 1.2 + 75% of active energy, because watch estimates run high). It only affects the formula; once intake
and weight are measured, they win.

## Check-ins

- `GET /api/adaptive-targets`: settings, the three numbers, last check-in, next check-in day. Never changes anything.
- `PATCH /api/adaptive-targets`: `enabled`, `goalWeightLbs`, `weeklyRateLbs` (0 to 2).
- `POST /api/adaptive-targets/check-in`: runs when updates are on and 7 days have passed (or `force`), at most once
  per day. Saves an `AdaptiveCheckIn` row and updates `dailyCalorieGoal` and `proteinGoal`. The app calls it when
  it comes to the foreground.

## Apple Health

- Off until the person taps Connect Apple Health. Reads body mass, body fat percentage and active energy; writing
  dietary energy is a separate opt-in.
- Smart scales (Withings, Renpho, Eufy and others) write to Apple Health, so they work with no extra integration.
- Weigh-ins sync with an anchored query: first 90 days on connect, then only changes. `POST /api/weight-entries/sync`
  upserts by HealthKit sample UUID (`WeightEntry.externalId`), so repeated syncs never duplicate, and deletions in
  Health remove the matching rows. Manual entries are never touched.
- Dietary energy is written once per finished day with a stable sync identifier, so a rewrite replaces the day.
- Sync runs on app foreground. Background delivery would need an extra entitlement and is not enabled.

Manual weigh-ins keep working for anyone without a scale or Health access.

## Privacy

- `NSHealthShareUsageDescription` and `NSHealthUpdateUsageDescription` are set in the app target.
- `PrivacyInfo.xcprivacy` declares Health (weigh-ins) and Fitness (active energy average), linked, app functionality.
- `/privacy` describes what is read, stored and written, and that health data is never used for ads or shared.
- App Store Connect privacy labels need Health and Fitness under "Data Linked to You", app functionality only.
