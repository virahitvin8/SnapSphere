# Repository Evaluation Matrix

**Evaluated:** 2026-12-28  
**Method:** Live read-only GitHub API inspection + license audit + fit scoring against SnapSphere requirements (functional match `0–3`, maintenance `0–2`, license clarity `0–2`, integration cost `0–1`, security posture `0–1`, docs/tests `0–1` = max `10`).

---

## 1. Selected Dependencies & Reference Repositories

| Repository | Stars (2026-12-28) | Last Push | Code License | Model / Asset Terms | Score | Decision | Role in SnapSphere |
|---|---:|---|---|---|---|---|---|
| [`fastapi/fastapi`](https://github.com/fastapi/fastapi) | 105,796 | 2026-12-27 | MIT | N/A | 10/10 | **Adopted** | Python REST API, multipart/chunked upload orchestration, OpenAPI schema |
| [`shadcn-ui/ui`](https://github.com/shadcn-ui/ui) | 131,763 | 2026-12-27 | MIT | N/A | 9.5/10 | **Adopted Pattern** | Accessible React UI primitives adapted to Royal Purple × Champagne Gold tokens |
| [`motiondivision/motion`](https://github.com/motiondivision/motion) | 37,524 | 2026-12-27 | MIT | N/A | 9.5/10 | **Adopted** | `motion/react` restrained transitions & modal/toast motion |
| [`transloadit/uppy`](https://github.com/transloadit/uppy) | 31,137 | 2026-12-27 | MIT | N/A | 9.5/10 | **Adopted** | Photographer & USB archive upload UI (`@uppy/core`, `@uppy/react`, `@uppy/xhr-upload`) |
| [`pbakaus/impeccable`](https://github.com/pbakaus/impeccable) | 131,628 | 2026-12-27 | Apache-2.0 | N/A | 9.5/10 | **Adopted Dev Tool** | Deterministic 63-rule anti-slop UI detector (`npx impeccable detect`) & `DESIGN.md` discipline |
| [`Leonxlnx/taste-skill`](https://github.com/Leonxlnx/taste-skill) | 134,172 | 2026-12-27 | MIT | N/A | 9.0/10 | **Adopted Rules** | Editorial copywriting & layout direction (`docs/references/taste-skill.md`) |
| [`google/elephant-goldfish-model`](https://github.com/google/elephant-goldfish-model) | 28,456 | Active | Apache-2.0 | N/A | 9.5/10 | **Adopted Process** | Fresh-eyes "Goldfish" adversarial review protocol (`docs/references/egm-review.md`) |
| [`opencv/opencv_zoo`](https://github.com/opencv/opencv_zoo) | 1,201 | 2026-10-20 | Apache-2.0 | YuNet: MIT; SFace: Apache-2.0 | 9.5/10 | **Adopted** | Offline YuNet face detection + SFace 128-d embeddings (`docs/MODEL_LICENSES.md`) |
| [`pgvector/pgvector`](https://github.com/pgvector/pgvector) | 24,131 | 2026-12-26 | PostgreSQL License | N/A | 9.5/10 | **Adopted (Prod SQL)** | `vector(128)` + HNSW cosine similarity index in `backend/sql/postgres_pgvector.sql` |
| [`kozakdenys/qr-code-styling`](https://github.com/kozakdenys/qr-code-styling) | 3,009 | 2026-02-14 | MIT | N/A | 9.0/10 | **Adopted** | SVG/Canvas styled QR export with unobstructed quiet zone |
| [`zpao/qrcode.react`](https://github.com/zpao/qrcode.react) | — | Active | ISC | Underlying QR generator MIT | 9.0/10 | **Adopted** | Declarative React SVG QR preview inside banners & QR sharing page |
| [`microsoft/playwright`](https://github.com/microsoft/playwright) | — | Active | Apache-2.0 | N/A | 9.5/10 | **Adopted Dev Tool** | End-to-end browser verification |

---

## 2. Evaluated & Rejected / Deferred Candidates

| Repository | Stars / Status | Reason Not Adopted as Core Dependency |
|---|---|---|
| [`vladmandic/human`](https://github.com/vladmandic/human) | 3,432 (MIT code) | Bundled pretrained weights inherit disparate upstream licenses requiring separate audit; Python FastAPI + OpenCV Zoo YuNet/SFace gives deterministic server-side matching with MIT/Apache-2.0 ONNX weights. |
| `InsightFace` pretrained packs (`buffalo_l` / `w600k_r50`) | Research weights | Pretrained model weights carry non-commercial research-only restrictions, incompatible with commercial event deployments. |
| [`minio/minio`](https://github.com/minio/minio) | Archived 2026-04-25 | No longer maintained as of April 2026 per build brief; replaced with private local storage adapter + S3/Cloudflare R2 SigV4 adapter. |
| [`zxing-js/library`](https://github.com/zxing-js/library) | Maintenance mode | Explicitly in maintenance mode; not used for core scanning/generation. |
| [`binaryLady/eventlens`](https://github.com/binaryLady/eventlens) | 4 stars (2026-08-12) | Tiny reference project only; studied Drive ingestion concept, rejected as dependency. |
| [`Minhen96/PartySnap`](https://github.com/Minhen96/PartySnap) | 0 stars (2026-06-15) | Unmaintained/zero-adoption demo; rejected as dependency. |
| `google/go` / `elephant` / `goldenfish` noise hits | 0–6 stars (unrelated) | Unrelated hobby repos (`GoldenFish` memo pad, rootkit PoC, aquarium apps) rejected; user's "elephant and goldenfish" reference resolved to **`google/elephant-goldfish-model`** (28,456 stars, Apache-2.0). |
