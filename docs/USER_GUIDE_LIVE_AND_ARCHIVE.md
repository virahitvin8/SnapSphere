# SnapSphere User Guide — Live Events & Past Event Archives

## 1. Using SnapSphere During a Live Function

1. **Create Event:** Sign in (or click **Enter Demo Studio** to test), click **Create Event**, select any function type (Wedding, Reception, Birthday, Naming Ceremony, Corporate, Conference, or custom), enter names, date, and venue.
2. **Design Banner & Guest Page:** Open **Banner Studio** -> choose **Royal Purple & Champagne Gold** (or any of the 8 templates), select your preferred text order (`names_first`, `event_first`, `welcome_first`, or `scan_first`), customize the welcome message and automated guest notice strip, and export print-ready **PNG**, **PDF**, or **SVG QR**.
3. **Display Sign Near Stage / Entrance:** Print the poster with the short fallback URL visible. Advise guests to **"Scan with Phone Camera or Google Lens"** (wallet/UPI apps prioritize payment QRs and may ignore web URLs).
4. **Photographer Upload:**
   - Open **Photographer Upload** and generate a revocable event invite token (`ss_inv_...`).
   - On the photographer's laptop, either drag-and-drop / select the `DCIM` card folder in the browser uploader OR run the automatic card watcher:
     ```powershell
     python watcher/card_watcher.py --token ss_inv_... --watch-dir D:\DCIM --label "Stage Cam 1"
     ```
   - *(Note: An unplugged SD card cannot upload by itself; keep the card reader connected to a laptop with internet.)*
5. **Live Guest Flow:** Guests scan the QR -> read the automated status banner -> consent and take a live selfie -> view **only** photos & videos where their face is matched -> download originals or a ZIP bundle.

---

## 2. Importing a Past Wedding / Old Event From a Pen Drive

1. Open **Past Events & USB Import** (`/archive/import`) or click **Import Past Event (Pen Drive / USB)** on the Host Dashboard.
2. Create a Past Event (`event_state: archived`, `publish_state: published`) or select an existing archived event to append another batch.
3. Plug your pen drive into the laptop and click **Choose USB / Pen-Drive Folder** (`webkitdirectory`).
4. Review the pre-upload local scan (accepted JPG/PNG/MP4 counts, skipped unsupported files, duplicate filenames, and estimated storage size), then start the resumable upload.
5. Wait for background face indexing to complete in **Photo Processing**, download the **Import Report** (`JSON` or `CSV`), and click **Publish Archive & Open QR**.
6. Your archive QR remains live indefinitely regardless of how old the event date is, until you explicitly click **Deactivate QR**.
