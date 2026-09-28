# Connect Quiz Agent

An instructor-authorized SmartBook browser-assistance project. Version 1 begins with read-only DOM inspection and fails closed on unknown states.

## Prerequisites

- Node.js 22 or newer
- An instructor-authorized SmartBook practice or sandbox assignment
- Manual access through the required learning portal

## Setup

```text
npm install
copy .env.example .env
npm run typecheck
npm test
```

Keep `.env`, `.auth/`, logs, traces, screenshots, and storage-state files private. A Playwright storage-state file can contain active session credentials.

## Safe defaults

- Default mode is `inspect`.
- Automatic submission requires both `RUN_MODE=auto` and `ALLOW_SANDBOX_SUBMISSION=true`.
- Question-content logging and failure screenshots are disabled by default.
- Unknown page states must stop rather than guess.

## Current status

Phases 1–3 are complete. The project validates configuration, normalizes and fingerprints questions, validates answer decisions, applies safe run-mode policy, and classifies/extracts observed Connect states through a read-only Playwright adapter tested against sanitized fixtures. The CLI still performs no live browser actions.

```text
npm run inspect
```

See the project plan, v1 development plan, and Phase 0 DOM reconnaissance documents in this folder.
