#!/bin/bash
# From the repo root on a Mac, pass a booted, dedicated simulator UDID.
set -euo pipefail
device=${1:?Pass the store simulator UDID}
out=$(mktemp -d)
echo "Capture directory $out"
node scripts/food-intelligence-ui-mock-server.mjs >"$out/foods.log" 2>&1 &
food=$!
node scripts/ios/onboarding-ui-mock.mjs >"$out/setup.log" 2>&1 &
setup=$!
trap 'kill "$food" "$setup" 2>/dev/null || true' EXIT
for route in 8765/tour/filled/api/dashboard 8766/health/api/session; do
  curl --retry 5 --retry-connrefused --fail --silent "http://127.0.0.1:$route" >/dev/null
done
for appearance in light dark; do
  for size in large accessibility-extra-extra-large; do
    xcrun simctl ui "$device" appearance "$appearance"
    xcrun simctl ui "$device" content_size "$size"
    run="$out/$appearance-$size"
    xcodebuild -project ios/CalorieCompass/CalorieCompass.xcodeproj -scheme CalorieCompass \
      -destination "platform=iOS Simulator,id=$device" -parallel-testing-enabled NO \
      -only-testing:CalorieCompassUITests/DesignTourUITests \
      -only-testing:CalorieCompassUITests/OnboardingUITests \
      -resultBundlePath "$run.xcresult" test
    xcrun xcresulttool export attachments --path "$run.xcresult" --output-path "$run"
  done
done
