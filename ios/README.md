# MacroMesh iOS

SwiftUI client for MacroMesh. The Xcode project is `CalorieCompass/CalorieCompass.xcodeproj` (the target keeps its original name; the app ships as MacroMesh).

- `CalorieCompass/` holds the app source, `CalorieCompassTests/` the unit tests and `CalorieCompassUITests/` the UI tests.
- The app calls the production backend by default. Set `CALORIE_COMPASS_BASE_URL` in Info.plist or the scheme environment to point a debug build at a preview or local server (`AppConfig.swift`).
- Keep OpenAI, database and provider keys on the server. The app only talks to the MacroMesh API.
- `BackendContract.md` lists the routes and response shapes the app depends on. Check it before changing an API shape.

Builds: iOS CI runs on GitHub Actions, and TestFlight builds run from `main` on Codemagic. See `docs/runbooks/testflight.md` and `docs/ios/TESTFLIGHT_SIGNING.md`.
