## Summary
Describe the changes and reference the milestone or issue.

## Verification Run
- [ ] Backend & CV pytest (`pytest -v backend/tests`)
- [ ] Watcher tests (`python -S -m unittest discover -s watcher`)
- [ ] Frontend `npx tsc --noEmit` & `npm run build`
- [ ] Anti-slop UI check (`npx impeccable detect frontend/src/`)

## Security, Privacy & Licensing Check
- [ ] No secrets, tokens, private photos, or raw selfies committed
- [ ] Face-search isolation and event scoping verified
- [ ] Any new dependencies or model weights documented in `docs/MODEL_LICENSES.md` / `docs/repo-evaluation-matrix.md`
