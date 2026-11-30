# Release checklist

## One-time decisions

- Keep the package `private` and `UNLICENSED` unless the distribution policy changes.
- Confirm the private repository URL and collaborator list.
- Add a private security-reporting contact to `SECURITY.md`.

## Before each release

1. Verify current model availability and pricing, then update the dated pricing catalog if required.
2. Run a complete release evaluation when the prompt, model, routing, or pricing catalog changes.
3. Generate the public policy artifact:

   ```text
   npm run policy:bundle -- <private-report.json> config/approved-release-report.json
   ```

4. Confirm that the public policy has an empty `observations` array and contains no course content.
5. Run:

   ```text
   npm ci
   npm test
   npm run typecheck
   npm run lint
   npm run format:check
   npm run build
   npm pack --dry-run
   ```

6. Inspect the package file list. It must not include `.env`, `.auth/`, `artifacts/`, evaluation datasets, screenshots, traces, or logs.
7. Test the packed artifact in a clean working directory with a newly created `.env` and non-production credentials.
8. Increment the package version and write release notes.

The 0.1.0 release candidate completed a clean temporary-directory installation rehearsal on Windows on 2026-11-30. The installed CLI passed `config-check` and loaded the bundled approved model policy.

Actual repository creation, collaborator invitations, tagging, and release upload are intentionally manual operations.
