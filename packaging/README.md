# SnapSphere native packages

No URL, secret, backend, or frontend build is needed to compile. On launch, enter the root of a trusted HTTPS deployment, including a port if needed. The local screen pre-fills the last origin when web storage is available. Relaunch to switch servers. A real deployment with a valid TLS certificate is required to use the app.

Serve the PWA at / with SPA route fallback and configure its API, Supabase and public links on the server. Web changes arrive through ordinary HTTPS loads subject to HTTP and service worker caching. Use revalidation for HTML and the service worker. Webview service worker support varies. Native changes require a new binary.

No preload, IPC interface, JavaScript interface or WebKit message handler is installed. The wrappers restrict main navigation to the selected server and disable new windows. Cross-origin sign-in redirects and popup flows may require changes to the hosted app. On phones use Open in browser for downloads when saving individual files or ZIPs. Test uploads, downloads and camera flows on each device. Android supports document selection and requests camera permission for video capture on the chosen HTTPS origin only.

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
