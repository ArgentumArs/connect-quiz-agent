# Security and privacy

## Sensitive local files

Never publish or share `.env`, `.auth/`, `artifacts/`, evaluation datasets, screenshots, traces, or storage-state files. They can contain API keys, active browser-session credentials, course material, or personal information. The repository ignores these paths by default.

Delete `.auth/` when a captured session is no longer needed. Rotate any API key or session that may have been exposed.

## Reporting a vulnerability

Do not include credentials, cookies, question text, screenshots, or session files in an issue. Use a private repository security advisory or contact the maintainer privately, and provide only redacted reproduction details.

## Release checks

Before every release, run `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run format:check`, and `npm pack --dry-run`. Inspect the package file list and verify that no secret-bearing path is included.
