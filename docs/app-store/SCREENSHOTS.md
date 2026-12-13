# iPhone store captures

[Apple specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/) list 1260 x 2736, 1290 x 2796 and 1320 x 2868 portrait for the largest iPhone class. Use iPhone 16 Pro Max at 1320 x 2868. Never stretch a 390 x 844 QA image. If distributing for iPad, add the required 13-inch set from a separate tablet run.

Run the [design tour](https://github.com/TyCodes101/calorie-compass/actions/workflows/ios-ci.yml) on a Mac or use its large light fixture job. DesignTourUITests uses scripts/food-intelligence-ui-mock-server.mjs on localhost. Check actual image dimensions before uploading. Use first-week-screenshots for onboarding QA only.

| Order | Caption | Synthetic scene |
|---|---|---|
| 1 | See your day at a glance | Filled Today with breakfast, lunch and dinner |
| 2 | Review each food before you save | Mixed-source meal with servings |
| 3 | Pick the food you meant | Three choice options, only after chips ship and a matching fixture exists |
| 4 | Add a packaged food | Enter Barcode with a synthetic code |
| 5 | Revisit recent meals | History with two populated days |
| 6 | Follow your progress | Progress with sample weight entries |

## Release candidates

The iOS CI job captures Today, Log, History and Progress with local synthetic data. In the first-week-screenshots artifact, open log-review and match the store-01 through store-04 attachments using the manifest. Confirm portrait pixel dimensions, legibility and the absence of warnings or overlays before uploading. The selected simulator falls back to smaller devices when Pro Max is unavailable. Never upload the entire QA bundle.
