#!/usr/bin/env bash
set -euo pipefail
umask 077
tmp=$(mktemp -d "$RUNNER_TEMP/ios.XXXXXX")
chain="$tmp/app.keychain-db"
password=$(openssl rand -hex 24)
profile=""
cleanup() {
  if [[ -n $profile ]]; then rm -f "$profile"; fi
  security delete-keychain "$chain" || true
  rm -rf "$tmp"
}
trap cleanup EXIT
printf %s "$IOS_P12_BASE64" | base64 -D > "$tmp/app.p12"
printf %s "$IOS_PROFILE_BASE64" | base64 -D > "$tmp/app.mobileprovision"
security create-keychain -p "$password" "$chain"
security unlock-keychain -p "$password" "$chain"
security import "$tmp/app.p12" -k "$chain" -P "$IOS_P12_PASSWORD" -T /usr/bin/codesign
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$chain" >/dev/null
security list-keychains -d user -s "$chain" "$HOME/Library/Keychains/login.keychain-db"
security cms -D -i "$tmp/app.mobileprovision" > "$tmp/profile.plist"
read_field() { /usr/libexec/PlistBuddy -c "Print :$1" "$tmp/profile.plist"; }
uuid=$(read_field UUID)
team=$(read_field TeamIdentifier:0)
[[ $uuid =~ ^[A-Fa-f0-9-]+$ && $team =~ ^[A-Z0-9]+$ ]]
read_field ProvisionedDevices >/dev/null
[[ $(read_field Entitlements:get-task-allow) == false ]]
dir="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"
mkdir -p "$dir"
test ! -e "$dir/$uuid.mobileprovision"
profile="$dir/$uuid.mobileprovision"
cp "$tmp/app.mobileprovision" "$profile"
"$@" archive -archivePath "$tmp/app.xcarchive" CODE_SIGN_STYLE=Manual \
  DEVELOPMENT_TEAM="$team" CODE_SIGN_IDENTITY="Apple Distribution" PROVISIONING_PROFILE_SPECIFIER="$uuid"
cat > "$tmp/export.plist" <<EOF
<plist version="1.0"><dict>
<key>method</key><string>release-testing</string>
<key>signingStyle</key><string>manual</string>
<key>teamID</key><string>$team</string>
<key>manageAppVersionAndBuildNumber</key><false/>
<key>provisioningProfiles</key><dict>
<key>app.snapsphere.client</key><string>$uuid</string>
</dict></dict></plist>
EOF
xcodebuild -exportArchive -archivePath "$tmp/app.xcarchive" -exportPath "$tmp/export" -exportOptionsPlist "$tmp/export.plist"
cp "$tmp"/export/*.ipa dist/SnapSphere.ipa
ditto -x -k dist/SnapSphere.ipa "$tmp/check"
codesign --verify --deep --strict "$tmp/check/Payload/SnapSphere.app"
