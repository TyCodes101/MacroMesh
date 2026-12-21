# MacroMesh for iPhone

Draft based on main `8c36562`. Only the four fenced blocks are for App Store Connect. Release build and production behavior remain unverified.

## App Review notes

```
MacroMesh starts in guest mode. No sign-in or demo credentials are needed to log meals. Choose Set up later during onboarding. Sign in with Apple is optional in Profile.

To try logging without AI, open Log → + → Quick Add. Enter 300 calories, tap Review, then Save meal. Open Today to see the meal and updated totals. Apple Health access is optional.

To try AI, type “two eggs and toast” in Log and send it. MacroMesh asks permission before sharing meal descriptions, relevant meal history and preferences with OpenAI to identify foods and portions. Review the suggested items and adjust portions before saving. Nutrition values may be estimates. If you choose to analyze a restaurant menu photo, OpenAI reads the photo to identify dishes.

Choose Not now to decline AI and continue with Food Search, barcode entry, label scanning or Quick Add. Change permission in Profile → AI meal logging.

Under Account in Profile, guests choose Delete my data → Delete all guest data. Signed-in users choose Delete account → Delete account and all meals. The second button confirms deletion.
```

## Description

```
MacroMesh is a calm, fast way to log what you eat and see where your day stands.

LOG IT HOWEVER IS EASIEST
• Describe a meal like “two eggs, toast and a latte” and review the suggested foods and portions.
• Search for foods, scan a barcode or type the number in.
• Scan a nutrition label and confirm the values.
• Quick Add calories and macros when you already know them.
• Save meals you eat often as favorites and review them again before logging.

REVIEW BEFORE LOGGING
Check portions and see which values are estimates. Adjust a portion before saving or edit a saved meal later.

SEE YOUR DAY AT A GLANCE
Check calories, protein and logged meals on Today. Browse past meals in History and follow your weight trend in Progress.

FOLLOW YOUR WEIGHT TREND
Record a weigh-in manually or connect Apple Health to import weight. Turn on weekly updates in Profile if you want your calorie target to follow your trend.

YOUR CHOICES
Start as a guest without signing in. MacroMesh asks permission before sharing meal descriptions and relevant context with OpenAI. Search, barcode, label and Quick Add work without AI. Delete your data or your account from Profile at any time.

Nutrition values are estimates for general information and are not medical advice. Talk to a professional if you are pregnant, have a medical condition, or have a history of disordered eating.
```

## Keywords

```
counter,protein,food,diary,meal,log,barcode,scanner,nutrition,diet,weight,loss,carb,label,intake,AI
```

## Promotional text

```
Describe a meal in plain words, scan a barcode or a nutrition label, then review every item before it is saved. See which values are estimates.
```

## Internal comparison and evidence

Reused the [listing](../docs/app-store/LISTING.md) keywords, promotion and core description. Favorites open review in `LogChatView.reviewReusableMeal`. Removed the one-tap promise and omitted unconfirmed History filters and universal source claims.

- In [iOS sources](../ios/CalorieCompass/), see Onboarding.swift, SessionState.swift and BackendService.swift for setup and guest sessions (`POST /api/session/guest`). Guest use still involves server data.
- LogQuickAddSheet.swift and LogChatView.swift show review, save and consent. RestaurantMenuView.swift discloses photo processing. The [assistant](../lib/ai/runMealAssistant.ts) supports structured matches and estimates via `POST /api/meal-assistant`. Actual provider settings are unknown.
- ProfileView.swift, ProfileDashboard.swift and ProfileAccountViews.swift show settings and confirmations. BackendService.swift calls DELETE on [guest data](../app/api/account/guest/route.ts) or [signed-in accounts](../app/api/account/native/delete/route.ts). AdaptiveTargetsCard.swift describes weekly updates.

## Submit checklist — all unverified

- [ ] Match the approved main revision, production API and selected internal TestFlight build. Confirm signing, version, build number and Apple revocation configuration.
- [ ] On a fresh install decline AI and Health, save and edit a manual meal, check Today and History, export and delete guest data. Confirm a fresh session. Verify Apple sign-in, deletion and revocation with a disposable account.
- [ ] Check consent, menu disclosure, permission changes and manual alternatives on device. Verify provider configuration and data sharing before publishing claims. Live checks require separate approval.
- [ ] Compare archive privacy report, Health permissions and third-party data flows with App Privacy. Verify [privacy](https://macromesh-app.vercel.app/privacy) and [support](https://macromesh-app.vercel.app/support) links.
- [ ] Confirm age rating, export compliance, pricing, availability, rights and reviewer contact. Match the [four screenshots](../docs/app-store/SCREENSHOTS.md) and copy to the build. Confirm guest access requires no credentials.
- [ ] Review the [release checklist](../docs/app-review/SUBMISSION_CHECKLIST.md), select manual release and obtain explicit approval before submission.
