# Security Policy

## Supported Versions

| Version | Supported |
|---|---|
| `main` (`0.1.x`) | Yes |

## Reporting a Vulnerability

Do **not** open a public GitHub issue for security, authentication, cross-event isolation, or biometric privacy vulnerabilities.

Report privately to the repository maintainer with:
- Affected route, module, or workflow
- Reproduction steps or proof-of-concept request
- Impact on event scoping, signed URLs, or biometric data isolation

## Secret & Biometric Handling Rules

1. **Zero secrets in Git:** Never commit `.env`, API keys, OAuth client secrets, GitHub PATs, JWT signing keys, or storage credentials. Use `.env.example` placeholders only.
2. **Biometric & media isolation:**
   - Raw guest selfies are processed in volatile memory and discarded immediately after embedding extraction.
   - Face embeddings (`face_occurrences`) are strictly scoped by `event_id` and `model_version` and never exposed in guest responses or browser storage.
   - Private event photos and videos are never committed to Git or exposed via unauthenticated bucket URLs.
3. **Credential rotation:** If any token or key is ever pasted into chat, logs, or commits, revoke and rotate it immediately before pushing or deploying.
