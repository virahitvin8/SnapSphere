# Contributing to SnapSphere

Thank you for building SnapSphere cleanly and safely.

## Architecture & Development Rules

1. Read `AGENTS.md`, `docs/API_CONTRACT.md`, `docs/DESIGN_SYSTEM.md`, and `docs/MODEL_LICENSES.md` before changing shared schemas, UI tokens, or computer-vision pipelines.
2. **Strict Face Isolation:** Never relax guest matching into full-gallery fallbacks or cross-event leaks without explicit host configuration and isolated tests.
3. **Zero Secrets:** Never commit `.env`, keys, tokens, local SQLite databases, uploaded media, or private wedding photos.

## Branch & Commit Workflow

- Default branch: `main` (always buildable and green).
- Feature branches: `feat/<topic>`, `fix/<topic>`, `docs/<topic>`, `ci/<topic>`.
- Use Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`, `ci:`).

## Local Checks Required Before Opening a PR

Backend:
```powershell
cd backend
.\.venv\Scripts\python.exe -m pytest -v tests
```

Watcher:
```powershell
.\backend\.venv\Scripts\python.exe -m pytest -v watcher/test_watcher.py
```

Frontend:
```powershell
cd frontend
npx tsc --noEmit
npm run build
npx impeccable detect src/
```

## Pull Request Checklist

- [ ] Changed files stay within scoped module boundaries
- [ ] All backend, watcher, and frontend checks pass after the final edit
- [ ] No secrets, personal media, or `node_modules`/`.venv` artifacts staged
- [ ] `CHANGELOG.md` and docs updated for user-facing or API changes
