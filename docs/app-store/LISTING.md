# MacroMesh App Store listing (version 1.0)

Paste-ready copy for App Store Connect → My Apps → MacroMesh → iOS App 1.0. Every claim below matches what the release candidate (#76) and #78 actually do. Character counts are measured against Apple's limits.

Replaces `docs/app-store-connect-metadata.md`, which still describes the older build (Sign in with Apple "not implemented", web-only deletion) and should not be used.

## Name and subtitle

| Field | Value | Length / limit |
| --- | --- | --- |
| Name | `MacroMesh` | 9 / 30 |
| Subtitle | `Calorie & Macro Tracker` | 23 / 30 |

Why this subtitle instead of "Track meals and macros": App Store search indexes the name, subtitle and keywords together, and people search for "calorie", "macro" and "tracker" far more than "meals". Putting them in the subtitle frees the keyword field for other terms.

## Keywords (100 characters max)

```
counter,protein,food,diary,meal,log,barcode,scanner,nutrition,diet,weight,loss,carb,label,intake,AI
```

99 / 100. Rules followed: commas with no spaces; no words already in the name or subtitle (calorie, macro, tracker); no plurals of words already present; no competitor names (Apple rejects those under 2.3.7).

## Promotional text (170 max, editable any time without review)

```
Describe a meal in plain words, scan a barcode or a nutrition label, then review every item before it is saved. Calories and macros you can check, not guess.
```

157 / 170.

## Description (4,000 max)

```
MacroMesh is a calm, fast way to log what you eat and see where your day stands.

LOG IT HOWEVER IS EASIEST
• Describe it: type "two eggs, toast and a latte" and MacroMesh breaks it into items with portions.
• Search: find foods from structured nutrition databases, including branded products.
• Scan a barcode with the camera, or type the number in.
• Scan a nutrition label and confirm the values.
• Quick Add calories and macros when you already know them.
• Save meals you eat often as favorites and log them again in a tap.

NOTHING IS SAVED UNTIL YOU REVIEW IT
Every meal opens as a review card first. Adjust a portion and the calories update. Each item shows where its numbers came from (a restaurant's published nutrition, a food database, a product record, or an estimate) so you can tell a verified value from a best guess.

FIX ANYTHING LATER
Open any saved meal from Today or History to change a portion, edit a value or delete it. Values you type yourself are marked as your own edit.

SEE YOUR DAY AT A GLANCE
Today shows calories left, protein, meals logged and your streak. History groups meals by day and searches by food, date or macros. Progress charts your weight trend.

PRIVATE BY DEFAULT
Start as a guest with no account. Sign in with Apple only if you want your data tied to an account. Describing meals in your own words uses AI, and MacroMesh asks before sending anything; search, barcode, label and Quick Add work without it. Delete your data or your account from Profile at any time.

Nutrition values are estimates for general information and are not medical advice. Talk to a professional if you are pregnant, have a medical condition, or have a history of disordered eating.
```

About 1,750 / 4,000.

**After #79 merges** (reminders and first-run setup), add this block after "SEE YOUR DAY AT A GLANCE":

```
GET STARTED IN A MINUTE
Answer a few questions to get a personal calorie and protein target, or skip and set it later. Optional mealtime reminders stay quiet once that meal is logged.
```

Do not add it before that build is the one under review: Apple rejects descriptions that mention features the build does not have (2.3.1).

## What's New (version 1.0)

Leave blank for the first version. App Store Connect does not show it for 1.0.

## Screenshot captions

Apple shows the first three screenshots in search results, so they carry the pitch. Captions are for the text band above each frame if the screenshots are framed; keep them to two short lines.

| # | Screen | Caption (headline / sub) | Notes on the current capture |
| --- | --- | --- | --- |
| 1 | Log, review card | **Describe it. Review it.** / Nothing is saved until you check it. | Lead with the review card, the thing competitors don't do. Recapture: the current `03-review-meal.png` shows the old "LogBot" header bleeding behind the "Log" title (fixed in #78) and a McDonald's item (see trademark note). |
| 2 | Today | **Know where your day stands** / Calories left, protein and meals at a glance. | `01-today.png` works as is. |
| 3 | Food Search | **Numbers you can trace** / Every food shows its source. | `02-food-search.png` shows Oikos, Chobani and Brooklea product names; see trademark note. A generic search such as "oatmeal" or "chicken breast" avoids the question. |
| 4 | History | **Fix anything later** / Edit or delete any saved meal. | Recapture on a build with #78 so the edit sheet can be shown. |
| 5 | Profile or Progress | **Private by default** / Start as a guest. Delete anytime. | `05-profile.png` shows the name "Tyler" and two "Add weight" empty states. Recapture with a neutral name (or the default "Guest"), a couple of logged weigh-ins, and the targets card fully in frame. |

### Trademark note

Screenshots that feature third-party brand names or logos (McDonald's, Oikos, Chobani) can be rejected under Guideline 5.2.1 unless you have permission. It is not always enforced for incidental database results, but it is an avoidable risk on a first submission. Use generic foods in all marketing screenshots; the app still shows brands to real users.

### Capture checklist

- 6.9" iPhone (1320 × 2868), which App Store Connect scales down for smaller sizes.
- Light mode, status bar at 9:41 with full signal and battery (the simulator's `xcrun simctl status_bar booted override --time 9:41 --batteryState charged --batteryLevel 100 --cellularBars 4`).
- A guest profile with a neutral display name, a few days of meals so streaks and History look lived-in, and no error or offline banners.
- No personal data, real email addresses, or debug text.

## App Review notes

Use `docs/app-review/REVIEW_NOTES.md` unchanged. It already covers guest access, the AI consent prompt, and both deletion paths.
