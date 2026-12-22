# Polish audit, 2026-12-22

I ran the built app against a throwaway local database, with no AI key. I used it as a new and a returning user at 375, 768 and 1280 px, in light and dark. Every item was seen on screen or measured, unless it says "from the code". Web only. SwiftUI was not touched.

Lighthouse mobile, local server: landing page 91 performance / 100 accessibility, Today 87 / 96, meal logger 80 / 100. A production run may differ.

## Top 15

| # | Severity | Screen | Problem | Fix |
|---|---|---|---|---|
| 1 | High | Logger | Your own message is nearly unreadable: black on dark green (contrast 2.0), white on mint in dark mode (1.1). AA needs 4.5. | Use the on-accent text color in the bubble. |
| 2 | High | Logger, first open | A phone opens the page scrolled 1,100 px down, on empty Favorites and Templates cards. The greeting is off screen. | Open at the top, with a short greeting and the text box. Move the lists behind the + button. |
| 3 | High | Logger, failed send | If the connection drops, the text box is empty and a reload loses the message. You can then save the meal, and it says "All set" without the food that failed. | Keep the text in the box until it is sent. Say what is not in the meal before saving. |
| 4 | High | Review a meal | Three foods take about 1,300 px, and the screen jumps to the bottom, so you never see the totals first. | One compact row per food: name, amount, calories, source. Keep the total and Save in view. |
| 5 | High | Review, Today, History | The same meal says "0 matched, 3 estimated" in review and "1 of 3 matched, 33% source coverage" once saved. | One counting rule everywhere, in plain words. |
| 6 | High | Review | Rows say "AI estimate" when no AI ran, and a USDA food says "Estimated" without saying what was estimated. | Name the real source and the guessed part, such as "USDA, usual size". |
| 7 | High | Logger, evenings | A meal saved the same evening was called "yesterday's dinner". The server compares days in UTC (from the code). | Use the person's own time zone. |
| 8 | Medium | Review | Five buttons share the space under a meal, and each food has a large Favorite button that squeezes its text into a third of the row. | One main Save button. Put the rest in a menu. |
| 9 | Medium | Today, Insights | After one meal the score is "100/100 consistency", beside "0 of 7 days near target". | Show no score until there are enough days. |
| 10 | Medium | Today, Insights | The calorie chart cuts off its own numbers ("2200" shows as "200") and shows days as "12-15". | Make room for the labels and use weekday names. |
| 11 | Medium | Every page, phone | Many tap targets are under 44 px: back 31, send 38, list settings 32, Edit 36, the Privacy link 12 tall. | 44 px minimum everywhere. |
| 12 | Medium | Today, History | Small gray text fails AA contrast (3.4 on white): macro goals, meal times, source counts. | Darken the shared tertiary text color. |
| 13 | Medium | Logger, History, onboarding | React reports the server page and the browser page don't match, so it redraws the page on load. | Render times and saved lists the same way on both sides. |
| 14 | Medium | Tablet and desktop | The phone tab bar floats over the content at 1280 px, and the logger's card doesn't line up with the text box. | A top navigation from 768 px, and one column width in the logger. |
| 15 | Low | Today, new user | "Welcome back, Guest" on a first visit, three messages that nothing is logged, and "Copy yesterday" with no yesterday. | One welcome line and one action. Show Copy yesterday only when there is a meal to copy. |

## Smaller things
- "1 days", "2 banana", "2 egg", "1 meals per logged day".
- Suggestion chips turn into tall circles on a phone.
- Insights repeats Today's numbers, then adds filler text under each one.
- Onboarding repeats the full medical notice on every step, and step 1 asks for nothing important.
- The first tab says "Dashboard" but the page says "Today".
- The landing page stays light in dark mode. This may be on purpose.
- A bare "a banana" shows 122 calories, and a banana inside a list shows 105.

## What already works
- Delete asks first and names the meal. Loading shows a skeleton. A failed save keeps the meal and offers Retry.
- Nothing scrolls sideways at any of the three widths.

## Not checked
- Real AI answers and their speed, a real phone, screen readers, and the barcode and label cameras.
