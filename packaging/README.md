# SnapSphere launchers

Every host launcher opens [the live rooms app](https://virahitvin8.github.io/SnapSphere/) through the local animated screen in `connect.html`. The production Electron entry point is `rooms.cjs`. Android uses `MainActivity.java`, iOS uses `App.swift`. They require network access. Browser guests and photographers need only their own links.

## Packaging

Install Node 24 and run `npm ci` from this directory. The prepare step generates platform icons from the same 1024 px artwork. Run `node --test rooms.test.cjs` to verify the startup URL, retry behavior, icon dimensions and shared SVG.

- Windows, macOS, Linux — run `npm run desktop` on that OS.
- Android — JDK 17, Android SDK 35, Gradle 8.11.1. Local `gradle assembleDebug` produces a debug build for testing. The protected v0.4.0-beta workflow uses `assembleRelease` and signs its artifact separately.
- iOS — Xcode and XcodeGen on macOS. The distributed unsigned IPA needs an Apple profile and distribution certificate. Use Safari installation for ordinary iPhone use.

## Release controls

[packages.yml](../.github/workflows/packages.yml) builds the five platforms. The Android signing job downloads only the unsigned APK, uses secrets from the protected GitHub environment, and checks the public certificate fingerprint before publishing. Never commit keystores or passwords. Keep the same signing identity for upgrades. The protected signing rule currently targets v0.4.0-beta. Extend its environment and tag protections to the next release before publishing another signed APK.

Desktop publisher signing requires trusted Windows or Apple credentials. Web updates arrive through the hosted app. Shell updates require new builds. The older local-server code in this directory is retained separately and is excluded from the installed app.
