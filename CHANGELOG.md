# Changelog

## 0.1.0 — 2026-11-30

Initial release candidate.

- Authenticated Chrome/Edge session capture for authorized SmartBook practice assignments.
- Read-only inspection and suggestion modes.
- Guarded selection, human-confirmed submission, and explicitly enabled automatic mode.
- Gemini, OpenAI, Anthropic, and mock provider contracts with schema validation, retry policy, budgets, and redacted auditing.
- Manual handoff for unsupported, image-dependent, low-confidence, review-required, and disagreeing questions.
- Repeated-question support with a fresh decision and verified lifecycle per occurrence.
- Bounded readiness waits for delayed Confidence and Next controls.
- Operator-configured positive submission and action limits without hard-coded 25/100 ceilings.
- Sanitized bundled release policy selecting the evaluated paid Gemini route.
- Production dependency audit clean after updating Zod to 4.6.6.
