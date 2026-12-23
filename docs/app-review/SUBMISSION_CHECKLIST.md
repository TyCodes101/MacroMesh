# Internal release checklist

1. Codex verifies [main checks](https://github.com/TyCodes101/calorie-compass/actions) for the approved release and confirms production matches it.
2. Tyler verifies Apple signing and revocation keys in [Developer Keys](https://developer.apple.com/account/resources/authkeys/list) and [Vercel settings](https://vercel.com/tyler-cox-s-projects1/calorie-compass/settings/environment-variables). Confirm SENTRY_DSN there and NEXT_PUBLIC_SENTRY_DSN for browser reporting. Never paste credentials in the PR.
3. Tyler selects MacroMesh in [Codemagic](https://codemagic.io/apps), sets optional SENTRY_DSN_IOS, checks version and unique build number, then runs MacroMesh iOS App Store Build on main. The TestFlight Upload workflow makes an internal-only build that App Store Connect will not attach to a version.
4. Tyler opens [App Store Connect](https://appstoreconnect.apple.com/apps), selects MacroMesh, then TestFlight and the internal build. Fresh install, skip setup, decline AI and Health, log manually, edit, export to Files and open JSON, delete the test guest and verify a fresh start. Repeat with a disposable Apple account, check revocation and sign-out. Enable AI only for an approved live check.
5. Tyler compares the archive privacy report and App Privacy. Confirm 13 types, including linked Device ID and Other Data for functionality, Fitness, and unlinked Crash Data, Performance Data and Other Diagnostic Data. No tracking. Check support and privacy URLs at [Support](https://macromesh-app.vercel.app/support) and [Privacy](https://macromesh-app.vercel.app/privacy).
6. Tyler answers App Information > Age Rating and the selected build's export compliance questions against the actual build. Verify encryption declarations. Set Pricing and Availability to free.
7. Tyler selects the iOS version and matching build, uploads [screenshots](../app-store/SCREENSHOTS.md), checks metadata and pastes only the public portion of [review notes](REVIEW_NOTES.md). Choose manual release, Add for Review, then Submit for Review once all checks pass.

The app-specific dashboard IDs are not recorded in this repo. Select MacroMesh in each linked account.
