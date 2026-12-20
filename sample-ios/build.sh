#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
app=build/Tidy.app
mkdir -p "$app"
sdk=$(xcrun --sdk iphonesimulator --show-sdk-path)
xcrun --sdk iphonesimulator swiftc -parse-as-library -sdk "$sdk" -target "$(uname -m)-apple-ios17.0-simulator" \
  -module-cache-path "$PWD/build/modules" Tidy.swift -o "$app/Tidy"
cp Info.plist "$app/"
codesign --force --sign - "$app"
