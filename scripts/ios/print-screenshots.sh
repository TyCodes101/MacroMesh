#!/usr/bin/env bash
# Prints the screenshots in a test result to the job log as small base64 JPEGs, one per line:
#   SHOT | <name> | <base64>
# For reading a run from somewhere that can open the log but not the uploaded files.
set -euo pipefail
result="$1"
[ -d "$result" ] || exit 0
out="$(mktemp -d)"
xcrun xcresulttool export attachments --path "$result" --output-path "$out" >/dev/null
OUT="$out" node -e '
  const fs = require("fs"), { execFileSync } = require("child_process");
  const out = process.env.OUT;
  for (const test of JSON.parse(fs.readFileSync(out + "/manifest.json", "utf8"))) {
    for (const shot of test.attachments ?? []) {
      if (!/\.(png|jpe?g|heic)$/i.test(shot.exportedFileName)) continue;
      const jpeg = out + "/small.jpg";
      execFileSync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "45", "-Z", "1000", out + "/" + shot.exportedFileName, "--out", jpeg], { stdio: "ignore" });
      const name = (shot.suggestedHumanReadableName ?? shot.exportedFileName).replace(/_\d+_[0-9A-F-]{36}/i, "");
      console.log(`SHOT | ${name} | ${fs.readFileSync(jpeg).toString("base64")}`);
    }
  }'
