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

## Manual session capture

The controlled browser uses installed Chrome because the downloaded Playwright Firefox build is blocked on this machine. Authentication remains manual.

1. Optionally set `LOGIN_START_URL` in `.env` to your authorized learning portal.
2. Run `npm run auth`.
3. Log in manually and open the authorized practice quiz.
4. Return to the terminal and press Enter.

This writes credential-bearing browser state and private quiz metadata beneath `.auth/`, which is ignored by Git. Delete that directory when the session is no longer needed.

## Read-only live inspection

After session capture, run:

```text
npm run inspect
```

The command navigates only within the captured quiz origin, classifies the page, and prints a redacted summary. It does not select an answer, click confidence, or advance the quiz. Set `LOG_QUESTION_CONTENT=true` only when displaying question and option text is acceptable.

## Diagnostics and run ledger

Each execution receives a unique run ID and writes structured JSONL events beneath `artifacts/runs/`. The events include state fingerprints, counts, diagnostic codes, and final status. Question and option text are excluded unless `LOG_QUESTION_CONTENT=true`; credentials, tokens, cookies, authorization values, URLs with private query data, and common personal identifiers are redacted.

Failure screenshots and Playwright traces are independently opt-in with `CAPTURE_FAILURE_SCREENSHOTS=true` and `CAPTURE_FAILURE_TRACES=true`. These files can contain page content, so keep them private. `ARTIFACT_RETENTION_DAYS` defaults to 7, but automatic removal occurs only when `PRUNE_EXPIRED_ARTIFACTS=true`. Pruning is restricted to run directories beneath the configured project-local `ARTIFACTS_DIR`.

The `artifacts/` directory is ignored by Git. Remove it when its diagnostics are no longer needed.

## Current status

Phases 1–5 are complete. Manual session capture and repeated read-only live inspection have been validated against the authorized SmartBook environment. The project validates configuration, normalizes and fingerprints questions, validates answer decisions, applies safe run-mode policy, classifies/extracts observed Connect states through a read-only Playwright adapter, and records redacted run diagnostics with guarded lifecycle accounting.

```text
npm run inspect
```

See the project plan, v1 development plan, and Phase 0 DOM reconnaissance documents in this folder.
