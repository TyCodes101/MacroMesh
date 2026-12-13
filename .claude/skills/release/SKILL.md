---
name: release
description: Merge an approved MacroMesh PR to production and, when asked, ship the iOS app to internal TestFlight. Use only when Tyler asks to merge, deploy, release or ship a build.
disable-model-invocation: true
---

# MacroMesh release

Production changes need Tyler's explicit go for this specific release. Earlier approvals do not carry over.

## Web and API (merge to main)

Follow [deploy-web.md](../../../docs/runbooks/deploy-web.md):

1. Confirm scope: PR HEAD commit, file list, no unrelated older work. Merge `main` into the branch if it moved, and re-run only what the merge affected.
2. Confirm CI passed on that HEAD with real test counts, and read any migration.
3. Merge with the HEAD sha pinned. Watch the Vercel production deploy reach READY, check runtime errors, and run `node scripts/verify-production-backend.mjs --expected-commit <sha>`.
4. Smoke the changed flow in production and report what was exercised.

## iOS (internal TestFlight)

Follow [testflight.md](../../../docs/runbooks/testflight.md):

1. The change must be on `main`, and production must be on the same commit or newer.
2. Look for an existing Codemagic build of that commit before starting one.
3. Report each stage separately: build, signing, upload, Apple processing, tester availability. Say a build is on the phone only after it installs and launches.

Never submit to external testers or App Store review from this skill.
