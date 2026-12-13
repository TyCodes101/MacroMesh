# Ship an iOS build to TestFlight

Builds are internal TestFlight only. Never submit to external testers or App Store review as part of a TestFlight request.

## Facts

- Codemagic workflow `ios-testflight` (`codemagic.yaml`) builds and uploads only from `main` and is started by hand in Codemagic. It fails fast on any other branch.
- A manual GitHub Actions fallback exists: `.github/workflows/testflight-upload.yml` (workflow_dispatch, type `UPLOAD` to confirm).
- A TestFlight upload does not deploy the backend. The app calls `https://calorie-compass-chi.vercel.app`.
- `docs/TESTFLIGHT_UPDATE_WORKFLOW.md` describes an older branch-based flow; this page supersedes it.

## Steps

1. Make sure the iOS change is merged to `main` and production is on the same commit or newer ([RELEASE_CHECKLIST.md](../RELEASE_CHECKLIST.md)).
2. Look for an existing Codemagic build for that commit before starting one. Avoid duplicate builds.
3. Start `ios-testflight` on `main` in Codemagic (Tyler, or with his go).
4. Track each stage separately: compile and tests, signing, archive, upload, Apple processing (often 10 to 30 minutes), availability to internal testers.
5. Only call the build "on the phone" after it is installed from TestFlight and launches. Then run the post-promotion checks in [RELEASE_CHECKLIST.md](../RELEASE_CHECKLIST.md) (log a meal, save, see it on Today and History).

## When it fails

Read the failing step's log in Codemagic (the full `xcodebuild` log is an artifact). Signing failures usually mean the App Store profile is missing an entitlement such as Sign in with Apple. Do not change app code to satisfy a flaky UI test; compare the visible view to the intended behavior first.

## Optional native crash reports

Set SENTRY_DSN_IOS in the [Codemagic application environment](https://codemagic.io/apps). The archive script creates a temporary plist for the app. Inspect the signed app for the key without printing it. Empty or disabled diagnostics keep Sentry off. Enable sharing in Profile > Privacy & About on a test device. Verify only generic error or crash category and release fields reach Sentry. This deliberately sacrifices stack detail. MetricKit remains the existing crash and hang source. Confirm the privacy report and SDK manifest before submission.
