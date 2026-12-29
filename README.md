<p align="center"><img width="84" src="frontend/public/icon-192.png" alt="SnapSphere aperture"></p>

# SnapSphere

[**Create a room**](https://virahitvin8.github.io/SnapSphere/) · [Workflow](#how-it-works) · [Promo & deck](#product-walkthrough) · [Downloads](https://github.com/virahitvin8/SnapSphere/releases/tag/v0.4.0-beta) · [Build status](https://github.com/virahitvin8/SnapSphere/actions)

Built for **every event** — conferences, college fests, weddings, receptions, birthdays, farewells, and family gatherings. A host creates one room, the photographer gets a private upload link, and guests scan a separate QR to find their photos with a selfie. **Only the host might want to install the app.** Everyone can use the browser.

![SnapSphere live walkthrough across events](docs/screens/snapsphere-demo.gif)

## How it works

![SnapSphere end-to-end event photo workflow](docs/media/snapsphere-workflow.jpg)

## 1. Create your room

Open [SnapSphere](https://virahitvin8.github.io/SnapSphere/), enter names or a room title, choose the occasion and select **Create room**. Use **Other** for any occasion you want to name yourself. No server address or password is needed.

![Room with separate photographer and guest controls](docs/screens/rooms/02-share.png)

- **Copy upload link** and send it privately to the photographer. If the link gets shared accidentally, use **Replace link**.
- **Design & print banner** creates the sign for your guests. The guest QR never contains the upload key.
- **Open on another device** gives you a private host recovery link. Save it securely before clearing site data or changing phones. Anyone holding that link can manage the room. Refresh your saved link after replacing an invitation.

## 2. Put the QR near the stage

![Banner studio with a movable centered QR and font and theme controls](docs/screens/rooms/03-banner.png)

Edit the title and instructions. Choose a floral or classic theme (`Wisteria`, `Rose`, `Haldi`, `Paper`, `Plum`, `Dusk`), drag any block (`header`, `QR`, `art`, `footer`) directly on the poster, or use **−**, **+** and **Center**. Open **Personalize text & color** for handwriting, a date, venue or note, and a custom background. Choose **Print** or **Download PNG**. Test a printed copy with a phone camera. Payment-only scanners may reject web links.

The QR codes in these screenshots belong to a paused demonstration room. Print the banner from your own room.

<p align="center">
<img src="docs/media/sample-banner-birthday.jpg" width="40%" alt="Sample birthday venue QR banner">
<img src="docs/media/sample-banner-wedding.jpg" width="40%" alt="Sample wedding venue QR banner">
</p>

## 3. Upload from the camera

![Camera upload interface showing a processed photo](docs/screens/rooms/04-photographer.png)

Open the photographer link and choose **Select photos & videos**. For a connected camera or SD card, use **Automatic camera folder upload** in a compatible desktop browser. Select only the event folder. Keep the card connected, the tab open and the computer online. The browser checks that folder every six seconds, skips subfolders and avoids duplicate files. A disconnected camera cannot send photos.

Large photos are automatically optimized in the browser; MP4 videos and files up to 50 MB each work on the Supabase Storage fallback, and up to 5 GB per file when Cloudflare R2 (`r2-sign`) is enabled. The first upload downloads the face models. Wait for **Ready** (photos without detected faces are still stored and marked **Ready (no face indexed)**). Videos use sampled frames, so short appearances can be missed.

## 4. Find and download your photos

<p align="center">
<img src="docs/screens/rooms/05-scan.png" width="40%" alt="Guest consent and selfie">
<img src="docs/screens/rooms/06-gallery.png" width="40%" alt="Matching photo and ZIP selection">
</p>

Scan the sign or open the guest link. Read the consent notice and take or choose a well-lit selfie with just one face. Download an original or choose **Select all** and **ZIP**. If photos are still arriving, search again later. Use **Finish & clear gallery** on a shared device.

## Product walkthrough

![SnapSphere 12-slide product walkthrough](docs/media/snapsphere-walkthrough.gif)

- **Walkthrough deck:** [View 12-slide PDF](docs/media/snapsphere-walkthrough.pdf) · [Download editable PowerPoint (PPTX)](docs/media/SnapSphere_Cinematic_Morph.pptx)
- **Promo video (24s, 4:5 vertical, 1080×1350):** [Watch or download MP4](docs/media/snapsphere-promo.mp4)

<p align="center">
<a href="docs/media/snapsphere-promo.mp4"><img src="docs/media/snapsphere-promo-poster.jpg" width="320" alt="Play SnapSphere 24-second promo video (MP4)"></a>
</p>

Sample QR codes in the banners, deck, and video belong to demonstration rooms.

## Install and update

| Device | How to start |
| --- | --- |
| iPhone or iPad | Open the [site](https://virahitvin8.github.io/SnapSphere/) in Safari, then Share → Add to Home Screen. The unsigned IPA requires Apple signing. |
| Android | Install from the browser or use the release-signed APK from [Downloads](https://github.com/virahitvin8/SnapSphere/releases/tag/v0.4.0-beta). Older debug APKs have a different key. Save your host link before removing one. |
| Windows, macOS and Linux | Use the site or the EXE, DMG or AppImage. Desktop preview builds lack publisher certificates. |

Use the browser if a mobile wrapper cannot print or save a file. Hosted screens update on a new online load. The web app checks for updates on resume, reconnect and every 15 minutes. It does not force-reload during uploads. Native shell changes require an updated package.

## Privacy and limits

The hosted beta uses GitHub Pages, Supabase PostgreSQL and a private Supabase Storage bucket. The guest selfie is processed on the device. A numerical face measurement is sent for comparison within the room. A match grants 15 minutes of access to the matching files. Face search can miss people or return a wrong match and does not prove identity. A group photo can include other people. Use only photos you have permission to process.

The host can **Pause room** to block new access, including existing download tickets, and then **Delete room** once paused (active rooms require pausing first). Pausing does not delete stored originals, face measurements, or already downloaded copies; deleting a paused room removes its room records and R2 media. Keep an independent backup.

## Build and verify

- [Room app](frontend/src/rooms.tsx) · [Database and private bucket](supabase/migrations/202612290001_snap_rooms.sql) · [Pages deployment](.github/workflows/rooms.yml)
- [Native builds](packaging/README.md) · [Self-hosted studio](docs/SELF_HOSTED.md) · [Security](SECURITY.md)
- [SVG and PNG artwork](frontend/public/brand/) · [Installer icons](packaging/assets/) · [Screenshots](docs/screens/rooms/) · [Media, video & decks](docs/media/) · [Model licenses](docs/MODEL_LICENSES.md)

With Node 24, run `npm ci` then `npm run rooms` in `frontend` using the project URL and browser publishable key from the environment template. Serve `dist-rooms` at `/SnapSphere/`. Replace the published origin in `src/roomApi.ts` and the native launchers if deploying a fork. Never put a database password or service key in a frontend build.

The [live smoke test](frontend/tests/rooms-live.mjs) creates a test room and uploads a sample image. It decodes the exported QR with OpenCV, tests a separate photographer session and a simulated mobile guest, compares ZIP contents to the original, checks invitation revocation and pauses the room. It requires Edge and the backend test environment.

The interface uses [Font Awesome](https://github.com/FortAwesome/Font-Awesome), [Iconify](https://github.com/iconify/icon-sets), [Lucide](https://github.com/lucide-icons/lucide) and self-hosted fonts. Face detection and matching use [OpenCV Zoo](https://github.com/opencv/opencv_zoo) with [ONNX Runtime Web](https://github.com/microsoft/onnxruntime).
