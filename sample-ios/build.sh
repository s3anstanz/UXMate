#!/bin/bash
# "build.sh --fixed" builds Tidy without the lost edit, to check that a recheck passes once a bug is fixed.
set -euo pipefail
flags=(-parse-as-library)
[ "${1:-}" = --fixed ] && flags+=(-D FIXED)
cd "$(dirname "$0")"
app=build/Tidy.app
mkdir -p "$app"
sdk=$(xcrun --sdk iphonesimulator --show-sdk-path)
xcrun --sdk iphonesimulator swiftc "${flags[@]}" -sdk "$sdk" -target "$(uname -m)-apple-ios17.0-simulator" \
  -module-cache-path "$PWD/build/modules" Tidy.swift -o "$app/Tidy"
cp Info.plist "$app/"
codesign --force --sign - "$app"
