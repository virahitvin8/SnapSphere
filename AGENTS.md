# SnapSphere — Project Rules & Invariants

**Product:** SnapSphere — Scan · View · Download (Live Event Photo Delivery + Past Event Memory Archives)  
**Canonical Contracts:** `docs/API_CONTRACT.md`, `docs/DESIGN_SYSTEM.md`, `docs/MODEL_LICENSES.md`

---

## Core Invariants

1. **Strict Guest Face Isolation:**
   - Every uploaded photo and video is indexed by face inside its exact `event_id`.
   - Raw guest selfie bytes are processed strictly in volatile memory and discarded immediately after extracting the 128-d SFace embedding.
   - Guest `/gallery`, `/thumbnail`, `/download`, and `/download-zip` routes MUST strictly enforce membership in `search_sessions.matched_media_ids_json` for that `event_id` when `search_token` is supplied or when `gallery_browse_enabled` is false.
   - When zero faces clear the calibrated threshold (`strict = 0.42`, `balanced = 0.363`), return `0` matches — NEVER pad results with relatives, same-stage guests, or the full event gallery.

2. **Decoupled Event State vs. Publish State:**
   - A past `event_date` or `event_state = 'archived'` NEVER automatically disables an event QR.
   - Guest QR routes remain reachable as long as `publish_state = 'published'` and `public_link_enabled = true`, until the host explicitly deactivates the event or retention expires.

3. **Zero Secrets & Biometric Safety:**
   - Never commit `.env`, API keys, GitHub PATs, OAuth client secrets, JWT signing keys, `pin_hash`, private wedding photos, selfies, embeddings, or local SQLite databases.
   - Keep QR payloads strictly to public HTTPS event URLs (`https://<origin>/e/<slug>`).

4. **Visual & Model Licensing Rules:**
   - Preserve the Premium Western Editorial palette (`#241238` Royal Plum, `#513078` Regal Purple, `#8060A8` Amethyst, `#C8A45D` Champagne Gold, `#F8F5EF` Warm Ivory, `#E9E0F1` Soft Lilac) with WCAG AA contrast (`>= 4.5:1`).
   - Ship ONLY MIT/Apache-2.0 OpenCV Zoo ONNX models (`face_detection_yunet_2023mar.onnx` MIT + `face_recognition_sface_2021dec.onnx` Apache-2.0). Never ship non-commercial academic weights.

5. **Truthful Verification:**
   - Never report tests, builds, pushes, or deployments as passing unless actually executed and observed after the final edit.
