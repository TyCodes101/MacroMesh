# Notes for App Review

Open MacroMesh to start in guest mode. You can log meals without signing in. In Log, use Food Search, Enter Barcode, Scan Label, or Quick Add. Review the values before saving.

If you submit a meal description in Log, MacroMesh asks for permission to share what you type in Log and Food Search, plus meal context (the current meal, recent and favorite meals, food preferences and what is left of today's targets), with OpenAI to identify foods and portions. Choose **Not now** to continue using the food tools. Change your choice with the **AI logging** switch in **Profile**.

Guests can export their data from **Profile → Export account data** and delete it from **Profile → Delete my data**. If you sign in with Apple, you can delete your account from **Profile → Delete account**. Both actions ask for confirmation.

Apple Health is optional. You can choose "Log weight" in Profile without granting access. In Profile, "Update calories and protein weekly" lets the app adjust your calorie target based on your weight trend. A single weigh-in does not immediately reset your goal. If you allow it, MacroMesh writes your daily calories to Apple Health.

Calorie, protein and fat targets link to their formulas and published sources under **Where the numbers come from**. You can open it from goal setup, from the calorie target in Profile, and from Profile → Privacy & About. The same page is at https://macromesh-app.vercel.app/sources.

Nutrition values are estimates and are provided for meal tracking. MacroMesh is not a medical device and does not provide medical advice. There are no in-app purchases.

For the reviewer, try "two eggs and toast" with AI permission, or use Quick Add without permission. In Log, tap **+** (More food tools) to enter a barcode or scan a label, confirm portions, then save. No demo credentials are needed.

## Internal verification table (omit when pasting)

| [Review guideline](https://developer.apple.com/app-store/review/guidelines/) | Implementation and evidence | Remaining verification |
|---|---|---|
| 1.4.1 | Onboarding.swift and ProfileSheets.swift disclose estimates and medical limits. NumberSourcesView in Onboarding.swift cites each formula with a link. BackendService.swift uses Mifflin-St Jeor with adult age, height, weight, sex adjustment and activity. Missing inputs use a weight fallback. Floor 1,200 kcal, loss adjustment capped at 500 and zero for teens. Set up later skips setup. | These are product limits, not clinical recommendations. Check large text on device. |
| 5.2.2 | FoodDataCredit in MealReviewCard.swift credits fatsecret and Open Food Facts in search results, on the review card and in NumberSourcesView. | Confirm the fatsecret line is in the store description. |
| 5.1.2(i) | AI logging consent is stored via AIMealLoggingConsent. Profile lets the user change it. Log offers manual tools. | Test decline, privacy link, menu photo consent and Estimated assumption copy on the release build. Review UI belongs to #143. |
| 5.1.1(v) | ProfileAccountViews.swift exposes export and a single destructive confirmation for both identities. AccountExportTests covers encoded filenames and temporary file removal. account-lifecycle-route tests cover Apple revocation and revoked session rejection. | A repeat DELETE with a revoked session is unauthorized. Do not treat that as proof of a second successful delete. Verify Files, local reset and Apple revocation on device. |
| 5.1.1 | PrivacyInfo.xcprivacy lists 13 categories including Fitness, Other Data and Device ID. Crash, performance and other diagnostics are unlinked for functionality. Sentry 8.49.0 ships its own [manifest](https://github.com/getsentry/sentry-cocoa/blob/8.49.0/Sources/Resources/PrivacyInfo.xcprivacy). | Compare archive privacy report with the actual store answers. No access to published labels. |
| 5.1.3 | Project HealthKit strings describe weight, body fat, energy and optional dietary energy writes. | Deny permissions and confirm manual logging. Review outgoing context before asserting no health data is shared. |
| 2.1, 2.3 | No matching TestFlight Beta or not-enabled placeholder in native app sources. Use the current screenshot plan. | Verify the release build and listing on the phone. |
| 4.8, 3.1 | Guest access and optional Apple sign-in in Profile. No purchase required. | Smoke test sign-in and free availability. |
