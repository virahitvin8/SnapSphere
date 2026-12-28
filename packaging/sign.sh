#!/usr/bin/env bash
set -euo pipefail

configured() {
  local key count=0
  for key in "$@"; do
    if [[ -n ${!key:-} ]]; then count=$((count+1)); fi
  done
  if (( count && count != $# )); then
    echo "Incomplete signing credentials for $platform" >&2
    exit 1
  fi
  (( count > 0 ))
}

platform=$1
label=$platform
case "$platform" in
  Windows|macOS)
    keys=(CSC_LINK CSC_KEY_PASSWORD)
    if [[ $platform == macOS ]]; then
      keys+=(APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_TEAM_ID)
    fi
    if configured "${keys[@]}"; then
      label=$platform-signed
      export CSC_IDENTITY_AUTO_DISCOVERY=true
      npm run desktop -- --config.forceCodeSigning=true
      if [[ $platform == Windows ]]; then
        powershell.exe -NoProfile -Command 'if ((Get-AuthenticodeSignature (Get-Item dist/*.exe).FullName).Status -ne "Valid") { exit 1 }'
      else
        codesign --verify --deep --strict dist/mac*/SnapSphere.app
        xcrun stapler validate dist/mac*/SnapSphere.app
      fi
    else
      unset CSC_LINK CSC_KEY_PASSWORD APPLE_ID APPLE_APP_SPECIFIC_PASSWORD APPLE_TEAM_ID
      export CSC_IDENTITY_AUTO_DISCOVERY=false
      npm run desktop
    fi ;;
  Android-APK)
    if configured ANDROID_KEYSTORE_BASE64 ANDROID_KEYSTORE_PASSWORD ANDROID_KEY_ALIAS ANDROID_KEY_PASSWORD; then
      label=Android-signed
      umask 077
      store=$(mktemp "$RUNNER_TEMP/store.XXXXXX")
      trap 'rm -f "$store"' EXIT
      printf %s "$ANDROID_KEYSTORE_BASE64" | base64 --decode > "$store"
      signer="$ANDROID_HOME/build-tools/35.0.0/apksigner"
      unset ANDROID_KEYSTORE_BASE64
      export ANDROID_KEYSTORE_PATH="$store"
      gradle --no-daemon assembleRelease
      cp build/outputs/apk/release/*.apk dist/SnapSphere.apk
      "$signer" verify --verbose dist/SnapSphere.apk
    else
      label=Android-debug
      gradle assembleDebug
      cp build/outputs/apk/debug/*.apk dist/SnapSphere.apk
    fi ;;
  iOS)
    build=(xcodebuild -project SnapSphere.xcodeproj -scheme SnapSphere -configuration Release
      -destination generic/platform=iOS -derivedDataPath build)
    if configured IOS_P12_BASE64 IOS_P12_PASSWORD IOS_PROFILE_BASE64; then
      label=iOS-signed
      bash ios-sign.sh "${build[@]}"
    else
      label=iOS-unsigned
      "${build[@]}" CODE_SIGNING_ALLOWED=NO build
      mkdir -p dist/Payload
      cp -R build/Build/Products/Release-iphoneos/SnapSphere.app dist/Payload/
      (cd dist && ditto -c -k --keepParent Payload SnapSphere-unsigned.ipa)
    fi ;;
  *) exit 2 ;;
esac
echo "label=$label" >> "$GITHUB_OUTPUT"
