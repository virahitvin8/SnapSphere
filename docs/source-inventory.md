# Workspace Source Inventory

**Inspected Root:** `c:\Users\neela\Desktop\my idea , u suugerst remaining`  
**Inventory Date:** 2026-12-28

---

## 1. Product & Engineering Specifications Found

| Source File | Role & Findings | Usage in `SnapSphere/` |
|---|---|---|
| `SnapSphere_Product_Experience_Specification.pdf` | Authoritative v1.1 product spec: Royal Purple (`#241238` / `#513078`) × Champagne Gold (`#C8A45D`) × Warm Ivory (`#F8F5EF`), Live Events + Past Events/Memory Archive (USB pen-drive import), non-negotiable exact face isolation, configurable guest page text-order & automated persistent notice strip. | Implemented across backend schemas, PDF/banner renderer, and React PWA. |
| `SnapSphere_Antigravity_Engineering_GitHub_Runbook.pdf` | Authoritative v1.1 delivery runbook: `SnapSphere/` project folder claim, 10-agent build split, repo evaluation protocol, GitHub community files, CI/CD, and release gates (`AT` + truthful status reporting). | Followed for `SnapSphere/` repo layout, docs, CI/release workflows, and verification gates. |
| `SnapSphere_Antigravity_Master_Build_Brief.pdf` | 17-page implementation brief: role boundaries, strict guest face isolation tests (`Person A` vs relatives/stage/group), Uppy/FastAPI/pgvector architecture, `AT-01`–`AT-16` acceptance suite, and secret-remediation alert. | Implemented in `docs/API_CONTRACT.md`, `backend/tests/`, and `frontend/`. |
| `SnapSphere_Screens_and_Blueprint.pdf` & `SnapSphere_Blueprint.md` | 10-screen layout structure, role separation, Uppy/Motion/qrcode.react/FastAPI/pgvector/R2/Drive `drive.file` architecture, and QR quiet-zone rules. | Baseline UI layout & API routes. |
| `SnapSphere_BUILD_AGENTS.md` | Multi-agent role boundaries and parallel execution order. | Applied via specialized Antigravity subagents. |
| `files/BUILD_PLAN.md`, `files/prototype.html`, `files/screens.pdf` | OpenCV Zoo YuNet (MIT) + SFace (Apache-2.0) recommendation, `taste-skill` + `impeccable` anti-slop rules, UPI scanner caveat (`Scan with your camera or Google Lens`). | Directly applied for CV pipeline and UI verification. |
| `SnapSphere_Prototype/` (`index.html`, `assets/`, `screenshots/`) | Visual/interaction reference prototype and sample assets (`floral-frame.png`, `gallery-01.jpg`..`06.jpg`). | Sample assets copied into `frontend/public/assets/` and `backend` demo seed; static HTML left untouched in parent workspace as reference. |

---

## 2. Companion Process, Swarm & Workstation Documents

| Source File | Findings | Action Taken |
|---|---|---|
| `AGENTS.md` / `AGENTS (2).md` | Active `[xcW]` bench collaboration & quality rules. | Enforced across every reply, artifact, and project `AGENTS.md`. |
| `01_GitHub_Discovery_Star_Intelligence_Agent.md`, `02_Universal_Repo_Cloner_Multi_Agent_Swarm.md`, `GitHub Star Automation Agent Instructions.md`, `Local Repo Cloner & Multi-Agent Swarm Orchestration.md`, `Anti-Gravity 50,000+...md`, `Antigravity Master Blueprint...md` | Inspection-first bootstrap rules (`reports/bootstrap_report.md` created in parent workspace), explicit approval gates before mutating GitHub stars or mass-cloning into `%USERPROFILE%\GitHub_Archive`. | Inspection-only bootstrap report produced; targeted repo discovery run read-only; no unapproved GitHub star mutations or 50k bulk clones executed. |
| `(INFOSECPIYUSH).docx` | macOS/Linux `agy-byom` + cybersecurity agent installation spec. | Inspected; not applied to Windows host system or mixed into SnapSphere app runtime. |

---

## 3. Credential Hygiene & Missing Local Runtimes

- **Exposed credentials in initial prompt:** A `ghp_...` GitHub PAT and a `fai_...` API key were pasted in the user's initial prompt. Neither secret was stored, logged, or committed; `.env.example` files contain safe placeholders only. Rotate/revoke both credentials before pushing to GitHub.
- **Local environment gaps observed:** `ffmpeg`, `gh` (GitHub CLI), `pnpm`, `uv`, and a running Docker/PostgreSQL daemon were not available on this Windows host during build. Video frame indexing uses OpenCV `cv2.VideoCapture` directly (no `ffmpeg` binary required locally); PostgreSQL + `pgvector` schema is provided and validated syntactically alongside the working local SQLite vector store.
