# SnapSphere Product Specification Summary

For the complete endpoint and DTO definitions, see `docs/API_CONTRACT.md`.

## 1. Core Outcomes

1. **Universal Function Support:** Supports weddings, receptions, engagements, mehendi, sangeet, birthdays, anniversaries, baby showers, corporate events, conferences, festivals, and custom celebrations.
2. **Live Events & Past Events / Memory Archive:**
   - **Live & Upcoming:** Real-time camera-card batch uploads during or right after a function.
   - **Past Events Archive:** Import historical wedding/function folders from a USB pen drive into the host dashboard, run the identical YuNet+SFace pipeline, and publish a persistent QR code that never expires solely because the event date has passed.
3. **Non-Negotiable Exact Face Isolation:**
   - Guests scan the QR, read the privacy notice, opt in with a live selfie, and see **only** photos and video clips where their own face clears the calibrated threshold.
   - Group photos containing the guest are included; relatives-only photos, same-stage strangers, and unrelated events are excluded.
   - Zero confident matches returns an empty result with retake guidance — never the full album unless the host explicitly enabled `gallery_browse_enabled`.
4. **Guest Page Studio & Persistent Automated Notices:**
   - Hosts configure Royal Purple × Champagne Gold (or 7 additional editorial/floral) themes, text hierarchy (`names_first`, `event_first`, `welcome_first`, `scan_first`), welcome messaging, and automated status notices (`auto` backed by real queue counts or `manual`) that remain visible until turned off.
