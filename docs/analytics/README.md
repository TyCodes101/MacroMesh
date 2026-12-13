# MacroMesh usage statistics

The iPhone app sends the following events to MacroMesh’s own Postgres through `POST /api/events`. The request uses a random install UUID and carries no account credentials or cookies. New installs and account or guest data deletion reset the UUID. App version, build, platform and event time are included. App opens and meal saves also include a calendar date for local-day retention. Event time is clamped to within 24 hours of receipt.

| Event | Properties |
| --- | --- |
| `app_first_open`, `app_open` | `sessionMode` (guest, account), `localDay` (calendar date only) |
| `onboarding_started` | None |
| `onboarding_step_completed` | `step` (welcome, about, goal, reminders) |
| `onboarding_completed` | `goal` (lose, maintain, gain), `remindersOn` (boolean) |
| `onboarding_skipped` | `atStep` (welcome, about, goal, reminders) |
| `ai_consent_answered` | `granted` (boolean) |
| `meal_review_shown` | `source` (chat, search, barcode, label, quick_add, custom, repeat), `itemCountBucket` (1, 2–3, 4+) |
| `meal_saved` | `source`, `itemCountBucket`, `edited`, `isFirstMeal` (booleans), `localDay` |
| `meal_save_failed` | `category` (offline, timeout, server, validation) |
| `meal_corrected` | `kind` (portion, food, macro, delete) |
| `reminder_toggled` | `slot` (breakfast, lunch, dinner, weighIn), `on` (boolean) |
| `reminder_opened` | `slot` |
| `signed_in_with_apple`, `account_deleted`, `guest_data_deleted`, `review_prompt_requested` | None |

Events contain no meal text, food names, nutrition values, personal measurements, account ID, name, email, IP address, user agent or advertising ID. The rate limiter uses a separate hashed IP counter. The event endpoint has no access to app account data and never logs event properties.

Turn off **Share usage stats** in **Profile → Privacy & About** to stop collection and clear the local queue. Cleanup targets events older than 400 days once per UTC day when events arrive. The preference is independent of crash diagnostics and AI consent.

Run [queries.sql](queries.sql) in the Neon SQL editor after the release migration. These metrics count installs, not people. They reflect participating devices and received events. Local-day queries use the calendar date on the phone and fall back to the event’s UTC date if it was unavailable.
