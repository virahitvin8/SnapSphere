# SnapSphere native packages

Desktop, Android and iOS show the same bundled animated logo and automatically open https://virahitvin8.github.io/SnapSphere/. No configuration or saved server is used. Offline starts and failed page loads show Retry. Reduced motion follows the device setting.

Embedded navigation is restricted to the HTTPS origin virahitvin8.github.io (default port, no credentials), including other paths on that host. Popups are disabled. No preload, IPC interface, JavaScript interface or WebKit message handler is installed.

Test camera permission, file uploads and downloads on each device. On mobile, the splash and retry screens include a browser link for saving files or ZIPs. Native changes require a new binary.

## Build

From packaging/ with Node 24 run `npm ci` then `node --test check.cjs`. The prepare script generates platform icons from ../frontend/public/icon-1024.png, including a 1024px iOS icon.

- Windows, macOS or Linux — run `npm run desktop` on the target OS. Look in dist/ for NSIS EXE, DMG or AppImage. The runner architecture determines the binary architecture.
- Android — use JDK 17, Android SDK 35 and Gradle 8.11.1. Run `gradle assembleDebug`. Install the debug APK from build/outputs/apk/debug/. Ephemeral CI keys may require uninstalling a previous debug build.
- iOS — on macOS install Xcode and XcodeGen, run `xcodegen generate`, open SnapSphere.xcodeproj and choose a signing team and available bundle ID for device installation. CI archives an unsigned device app as an IPA. Sign and provision before installation.

Desktop distribution certificates and notarization are not configured. Update versions and application IDs together in package.json, build.gradle and project.yml.

## GitHub Actions

Run Native packages manually or add this job under jobs in a calling release workflow:

```yaml
native:
  uses: ./.github/workflows/packages.yml
```

No inputs or inherited secrets are required. A downstream job with `needs: native` can use actions/download-artifact@v4 with pattern `SnapSphere-*`. Uploads are workflow artifacts, not release attachments.

| Artifact | Contents |
| --- | --- |
| SnapSphere-Windows | NSIS installer |
| SnapSphere-macOS | DMG |
| SnapSphere-Linux | AppImage |
| SnapSphere-Android-APK | Debug APK |
| SnapSphere-iOS | SnapSphere-unsigned.ipa |
