# Connect Quiz Agent — Initial v1 Development Plan

**Status:** Initial execution plan  
**Updated:** September 27, 2026  
**Companion document:** `connect-quiz-agent-project-plan.md`

## 1. v1 objective

Deliver a reliable, instructor-approved browser assistant for an authorized McGraw Hill Connect practice environment that can:

1. reuse a manually authenticated browser session;
2. identify the current page and question state;
3. extract text-based single-choice and multiple-selection questions;
4. obtain a structured answer from a configurable LLM;
5. validate and display the answer suggestion;
6. optionally select the corresponding page controls;
7. submit only under the configured guarded policy;
8. verify that the page transitioned successfully; and
9. stop safely when the page, question, session, or model response is unsupported or ambiguous.

Development and submission testing must remain inside the instructor-authorized practice or sandbox environment.

## 2. Definition of the v1 boundary

### Included

- Node.js and TypeScript application
- Playwright browser automation
- Manual login and Playwright storage-state reuse
- Single-answer multiple-choice questions
- Multiple-selection questions
- Text-based prompts and options
- `inspect`, `suggest`, `select`, and `confirm` modes
- Optional `auto` mode for an explicitly authorized sandbox
- Configurable model provider and model routing
- Strict model-response validation
- Operational logging, redacted diagnostics, and run summaries
- Unit, fixture, integration, and controlled end-to-end tests

### Deferred beyond v1

- Written responses
- Drag-and-drop questions
- Image-, graph-, or diagram-dependent reasoning
- OCR
- CAPTCHA, MFA, proctoring, or access-control automation
- Unattended graded-assessment operation
- Hosted service, multi-user accounts, or remote session storage
- General-purpose support for other learning platforms

## 3. Delivery strategy

Development proceeds from least risky to most state-changing:

```text
DOM reconnaissance
  → offline page classification and extraction
  → live read-only inspection
  → model suggestion
  → option selection without submission
  → human-confirmed submission
  → optional authorized sandbox automation
```

No later phase begins until the previous phase's exit gate is satisfied. Submission code must not be enabled while extraction or option mapping remains unreliable.

## 4. Phase 0 — Confirm constraints and collect DOM evidence

### Goals

Establish the authorized operating boundary and collect enough sanitized browser evidence to build the page adapter without guessing.

### Inputs needed from the project owner

- Confirmation of the exact authorized practice or sandbox environment
- HTML fragments, attributes, and/or Playwright locator observations for representative pages
- Whether the quiz is inside an iframe
- Examples of single-choice and multiple-selection questions
- Examples of loading, feedback, completion, and expired-session states
- Observed confidence-button behavior
- Observed multi-select commit behavior

### Tasks

- [ ] Record the authorization boundary and prohibited environments.
- [ ] Determine whether the quiz content is inside an iframe or nested frames.
- [ ] Identify the quiz application root.
- [ ] Identify positive signals for loading and ready states.
- [ ] Identify the active question container and any stable question ID.
- [ ] Identify prompt, option group, input, label, and disabled-state elements.
- [ ] Identify distinct radio and checkbox semantics.
- [ ] Identify every confidence control and its effect.
- [ ] Identify next/continue controls and enabled/disabled behavior.
- [ ] Identify feedback and completion states.
- [ ] Identify login/session-expired state.
- [ ] Identify common modal, alert, and error states.
- [ ] Identify written-response and drag-and-drop signals so they can be rejected safely.
- [ ] Observe whether IDs or DOM structure change after reload.
- [ ] Capture sanitized HTML fixtures for each known state.
- [ ] Remove tokens, cookies, personal identifiers, grades, and course identifiers from fixtures.

### Deliverables

- Completed DOM reconnaissance worksheet
- Sanitized page-state fixtures
- Initial selector inventory with primary and fallback signals
- Written description of submission and transition behavior

### Exit gate

Every v1 page state and control has a positive primary signal, a fallback where practical, and at least one sanitized example fixture.

## 5. Phase 1 — Repository and tooling foundation

### Goals

Create a predictable TypeScript project with quality checks and safe defaults.

### Tasks

- [ ] Initialize the repository and Node.js package.
- [ ] Select and document the supported Node.js version.
- [ ] Configure TypeScript in strict mode.
- [ ] Install and configure Playwright.
- [ ] Add a test runner compatible with TypeScript.
- [ ] Add linting and formatting.
- [ ] Add scripts for build, type-check, lint, unit tests, fixture tests, and controlled browser runs.
- [ ] Create the agreed source and test directory structure.
- [ ] Add `.env.example` containing names but no secrets.
- [ ] Add `.gitignore` entries for `.env`, authentication state, logs, traces, screenshots, and local evaluation artifacts.
- [ ] Add initial README instructions for setup and safe operating modes.
- [ ] Add a configuration loader that validates environment values at startup.
- [ ] Ensure the default run mode is `inspect` or `suggest`, never `auto`.

### Initial configuration surface

```text
RUN_MODE=inspect
QUIZ_URL=
MODEL_PROVIDER=anthropic
MODEL_PROFILE=balanced
PRIMARY_MODEL=
ESCALATION_MODEL=
API_KEY=
AUTH_STATE_PATH=
ALLOW_SANDBOX_SUBMISSION=false
LOG_QUESTION_CONTENT=false
CAPTURE_FAILURE_SCREENSHOTS=false
```

The real variable name for the provider API key should be provider-specific. Configuration errors must be reported without printing secret values.

### Deliverables

- Installable and buildable project skeleton
- Validated configuration system
- Safe `.gitignore` and example environment file
- Passing empty/smoke test suite

### Exit gate

A clean checkout can be installed, built, type-checked, linted, and tested using documented commands without any credential committed to source control.

## 6. Phase 2 — Domain types, validation, and run policy

### Goals

Define the contracts that prevent ambiguous page or model state from reaching browser actions.

### Tasks

- [ ] Implement the discriminated `PageState` union.
- [ ] Implement normalized `ChoiceQuestion` and `ChoiceOption` types.
- [ ] Implement `AnswerDecision` and provider interfaces.
- [ ] Add runtime schemas for all boundary data.
- [ ] Implement prompt and option text normalization.
- [ ] Implement deterministic question fingerprinting.
- [ ] Implement decision validation for single- and multi-select questions.
- [ ] Implement run-mode restrictions.
- [ ] Implement confidence/review policy.
- [ ] Define typed operational error codes.
- [ ] Unit-test every valid and invalid state transition.

### Required policy behavior

- Unknown page state stops the run.
- Unsupported questions pause without calling the model.
- A decision may reference only option IDs present in the current question.
- Single-choice decisions require exactly one option.
- Multi-select decisions require one or more unique options.
- A changed fingerprint invalidates the pending decision.
- Low-confidence or review-required decisions do not submit.
- `auto` requires both the correct mode and explicit sandbox authorization configuration.

### Deliverables

- Domain types and schemas
- Fingerprinting and normalization utilities
- Run and confidence policy modules
- Unit tests for validation and policy

### Exit gate

Invalid page states and model decisions are rejected deterministically, and all operating-mode restrictions are covered by tests.

## 7. Phase 3 — Connect adapter against offline fixtures

### Goals

Implement all Connect-specific DOM behavior behind one adapter and validate it without accessing the live quiz.

### Tasks

- [ ] Create a centralized selector/locator configuration.
- [ ] Load each sanitized fixture in Playwright.
- [ ] Implement top-level page-state inspection.
- [ ] Implement frame discovery if the quiz uses an iframe.
- [ ] Implement loading-state detection with bounded waiting.
- [ ] Implement login/session-expiry detection.
- [ ] Implement active-question detection.
- [ ] Implement single-choice versus multiple-selection detection.
- [ ] Extract prompt content while preserving meaningful formatting.
- [ ] Extract option text and checked/disabled state.
- [ ] Assign simple stable option IDs such as `A`, `B`, and `C`.
- [ ] Keep ID-to-locator mappings internal to the adapter.
- [ ] Detect unsupported question types positively.
- [ ] Detect blocking dialogs, alerts, feedback, and completion.
- [ ] Add selector-contract errors that identify the missing page target.
- [ ] Test duplicate labels, empty labels, hidden inputs, disabled options, and nested markup.

### Deliverables

- `ConnectPageAdapter` read-only methods
- Central selector inventory
- Fixture-based adapter test suite
- Classification and extraction test report

### Exit gate

Every sanitized fixture is classified correctly, supported questions extract exactly as expected, and unsupported/unknown fixtures fail closed.

## 8. Phase 4 — Authentication and live read-only inspection

### Goals

Validate the offline adapter against the authorized live environment without selecting or submitting answers.

### Tasks

- [x] Implement a headed manual-login command.
- [x] Save Playwright storage state to the configured local path.
- [x] Warn that storage state may contain active session credentials.
- [x] Verify storage-state and secret files are ignored by version control.
- [x] Implement authenticated browser launch.
- [x] Detect expired or invalid storage state.
- [x] Navigate only to the captured authorized quiz origin.
- [x] Implement read-only `inspect` mode.
- [x] Print a redacted page-state summary.
- [x] Print extracted question type and option IDs/text only when content logging is allowed.
- [x] Compare repeated live observations with fixture expectations.
- [x] Confirm no selector or fixture changes were required by the first live validation.
- [x] Add bounded timeouts for navigation, page readiness, and extraction.

### Deliverables

- Login/session-capture workflow
- Authenticated launch workflow
- Live `inspect` mode
- Updated fixture and selector coverage

### Exit gate

Repeated live inspection runs classify every tested state correctly without clicking answer, confidence, or navigation controls.

## 9. Phase 5 — Diagnostics, logging, and run ledger

### Goals

Make failures understandable while limiting sensitive-data retention.

### Tasks

- [x] Implement structured operational events.
- [x] Create a unique run ID for each execution.
- [x] Implement a run-local question ledger keyed by fingerprint.
- [x] Record inspection, decision, selection, submission, transition, pause, and failure events.
- [x] Never record cookies, API keys, authorization headers, or raw storage state.
- [x] Make question-text logging opt-in.
- [x] Add redaction utilities for known personal identifiers.
- [x] Add optional screenshot and Playwright-trace capture for failures.
- [x] Apply retention and naming rules to diagnostic artifacts.
- [x] Add an end-of-run summary with counts and final status.

### Deliverables

- Audit logger
- Question/run ledger
- Redacted failure diagnostics
- Run summary format

### Exit gate

Every stop condition produces a useful diagnostic code and summary without exposing credentials or retaining question content unless explicitly enabled.

## 10. Phase 6 — Model-provider integration and evaluation harness

### Goals

Integrate model calls behind a stable interface and select a model policy using measured accuracy and cost.

### Tasks

- [x] Implement `MockAnswerProvider` for deterministic tests.
- [x] Implement Gemini, OpenAI, and Anthropic providers behind one contract.
- [x] Keep provider SDK details outside the controller and adapter.
- [x] Build the strict structured-response schema.
- [x] Delimit question content as untrusted data in the prompt.
- [x] Send option IDs and text, never locators or selectors.
- [x] Cap response size.
- [x] Add request timeout, rate-limit handling, bounded retry, and provider error mapping.
- [x] Record token usage, latency, configured model, and estimated cost.
- [ ] Build an instructor-approved evaluation dataset with known answers.
- [ ] Include single-choice, multi-select, negation, ambiguous wording, long prompts, and difficult examples.
- [ ] Benchmark Haiku, Sonnet, Opus, and any proposed routing cascade.
- [x] Implement exact-match, invalid-response, escalation, latency, usage, total-cost, and cost-per-correct metrics.
- [x] Measure performance separately for single-choice and multi-select.
- [ ] Inspect performance on the hardest 10–20% of the evaluation set.
- [ ] Select and document the v1 model profile and review thresholds.

### Initial candidate profiles

- **Balanced:** Sonnet by default; Opus only for flagged difficult cases.
- **Economy:** Haiku first; escalate to Sonnet based on objective risk signals.
- **Accuracy:** Sonnet first; obtain an independent Opus decision for predefined difficult categories and require review on disagreement.

### Deliverables

- Mock and production answer providers
- Strict response validator
- Model router
- Versioned evaluation dataset
- Model comparison report and selected v1 policy

### Exit gate

The selected model profile meets the agreed accuracy threshold on the versioned evaluation set, and no invalid provider response can reach browser action code.

## 11. Phase 7 — Suggestion mode

### Goals

Complete the read-only question-to-answer workflow.

### Tasks

- [x] Implement `suggest` mode in the controller.
- [x] Inspect and extract the current live question.
- [x] Submit the normalized question to the answer router.
- [x] Validate the returned decision.
- [x] Re-check the live question fingerprint before displaying the decision.
- [x] Display selected option IDs and labels clearly.
- [x] Display confidence, escalation path, and review status.
- [x] Support a manual refresh/retry without advancing the page.
- [x] Ensure no assessment control is clicked in this mode.
- [x] Add integration tests with the mock provider.

### Deliverables

- End-to-end `suggest` workflow
- Human-readable suggestion display
- Integration tests proving that suggestion mode is read-only

### Exit gate

Supported live questions consistently produce validated suggestions, while unsupported or ambiguous states pause without model or browser misuse.

## 12. Phase 8 — Option selection without submission

### Goals

Verify that validated option IDs map to the correct live controls without committing an answer.

### Tasks

- [x] Implement adapter methods for selecting and clearing supported controls.
- [x] Re-inspect the page immediately before selection.
- [x] Reject selection if the fingerprint changed.
- [x] Select exactly one radio option for single-choice questions.
- [x] Select the complete intended checkbox set for multi-select questions.
- [x] Avoid toggling a checkbox that is already in the desired state.
- [x] Verify checked state after each selection.
- [x] Confirm that selection alone does not submit the question.
- [x] Implement `select` mode without confidence or next-button clicks.
- [x] Add tests for duplicate labels, reordered options, disabled inputs, and partial multi-select failure.

### Deliverables

- Guarded selection methods
- Live `select` mode
- Selection verification tests

### Exit gate

Every selected browser control corresponds to a validated option ID, checked state is verified, and selection mode cannot submit or advance.

**Live validation:** Passed on an authorized practice question. The intended option was visibly selected, the run ledger recorded one selection and zero submissions, and the user's later manual submission confirmed the suggested answer was correct.

## 13. Phase 9 — Human-confirmed submission and transition verification

### Goals

Add a controlled commit path with explicit approval and strong post-action verification.

### Tasks

- [x] Finalize the mapping between model confidence and Connect confidence controls.
- [x] Implement a clear pre-submission summary.
- [x] Require explicit user confirmation in `confirm` mode.
- [x] Re-check page state, fingerprint, and selected controls after confirmation.
- [x] Click the correct confidence/submit control exactly once.
- [x] Mark the ledger as submission-pending before the click.
- [x] Wait for a verified result: feedback, changed fingerprint, or completion.
- [x] Mark the ledger as submitted only after verified transition evidence.
- [x] If the result is ambiguous, stop without clicking again.
- [x] Advance only when the next action is positively identified and allowed (v1 confirm mode intentionally does not click Next Question).
- [x] Test browser closure/interruption handling, network delay, session expiry, and modal appearance around submission.

### Deliverables

- `confirm` mode
- Confidence-control policy
- Submission ledger and transition verifier
- Controlled end-to-end test record

### Exit gate

Every committed sandbox answer produces one verified transition or one safe diagnostic stop, with no blind submission retry.

**Live validation:** Passed on an authorized practice question. After the user's explicit `submit` command, confirm mode performed one confidence click and recorded one submission, one verified feedback transition, and zero failures. No Next Question control was clicked.

## 14. Phase 10 — Optional automatic sandbox mode

### Goals

Enable limited automatic progression only if it remains authorized and all previous gates are satisfied.

### Prerequisites

- Written authorization explicitly covers automatic sandbox operation.
- `confirm` mode has completed representative runs without duplicate or unverified submission.
- The selected model policy meets the agreed evaluation threshold.
- Unsupported and ambiguous states reliably fail closed.

### Tasks

- [x] Require both `RUN_MODE=auto` and `ALLOW_SANDBOX_SUBMISSION=true`.
- [x] Display a startup warning and configured target URL.
- [x] Restrict navigation to the authorized host and expected quiz route.
- [x] Apply the model confidence/review threshold.
- [x] Stop on model disagreement, low confidence, unsupported content, preselected controls, or extraction quality warnings.
- [x] Add a configurable maximum number of questions/actions per run.
- [x] Add a user-accessible emergency stop.
- [x] Add per-question and per-run cost caps.
- [x] Complete short, then progressively longer sandbox runs.
- [x] Review the full run ledger and diagnostics after each trial.

### Deliverables

- Explicitly gated `auto` mode
- Action and cost limits
- Emergency-stop behavior
- End-to-end sandbox validation report

### Exit gate

An authorized end-to-end sandbox run completes within configured limits, with every action recorded and no duplicate, unsupported, or unverified submission.

**Initial live validation:** A one-question authorized practice run completed at the configured limit with one selection, one submission, one feedback-verified transition, and zero failures. The 12-event audit ledger contained no prompt text, option text, or API-key labels. Automatic submission was disabled again immediately after the trial. Progressively longer trials remain pending.

**Progressive-run observation:** A three-question authorized run verified its first selection, submission, and feedback transition with zero failures. After Next, Connect presented a drag-and-drop question containing choice-like fallback markup, which the first classifier treated as an ambiguous transition; it still performed no model call or assessment action on that question. The adapter now makes Connect's explicit `awd-probe-type-*` marker authoritative. Unsupported and image-dependent questions enter a manual handoff in the same browser: the user answers, submits, and advances, then types `resume`; the controller continues only after reinspection confirms a supported choice question. Budgets and action limits remain cumulative, and `stop` remains available. Automatic submission was disabled again after the trial.

**Completed multi-question validation:** The repeated three-submission trial successfully exercised the manual handoff. Auto mode verified one correct submission, paused without a model call or assessment action on the unsupported question, resumed only after the user manually answered and advanced, and then verified two more correct submissions. The run reached its configured limit with three selections, three submissions, three verified transitions, two Next clicks, one handoff/resume pair, zero failures, and `$0.000492` total model cost. All 33 audit events were free of prompt text, option text, and credential labels. Automatic submission was disabled again after the trial.

**Repeated-question handling:** Connect may intentionally repeat practice questions. Auto mode now reports and audits each repeated occurrence, obtains a fresh decision for the current option ordering, and permits a new guarded ledger lifecycle only after the previous attempt had a verified transition. Identical content and render fingerprints are supported after a verified Next transition; action, submission, and cost limits continue across repeats.

## 15. Phase 11 — Hardening and regression testing

### Goals

Prepare v1 for repeatable local use and predictable failure behavior.

### Test matrix

- [ ] Single-choice question with 2, 3, 4, and 5+ options
- [ ] Multiple-selection question with one and multiple correct selections
- [ ] Duplicate or near-duplicate option text
- [ ] Long prompt and long option text
- [ ] Negation and `EXCEPT` wording
- [ ] Nested formatting, MathML/LaTeX text, tables, and symbols
- [ ] Hidden, disabled, pre-selected, or reordered options
- [ ] Slow loading and delayed control availability
- [ ] Session expiry before extraction and before submission
- [ ] Blocking modal, toast, and error banner
- [ ] Model timeout, rate limit, provider outage, and invalid schema
- [ ] Fingerprint change during model request
- [ ] Navigation failure after submission
- [ ] Browser closure and interrupted run
- [ ] Feedback and completion pages
- [ ] Written-response and drag-and-drop rejection
- [ ] Unknown page structure and selector-contract failure
- [ ] Every operating mode's forbidden actions

### Additional tasks

- [ ] Run full unit, fixture, integration, and sandbox suites.
- [ ] Inspect logs for secrets or unapproved retained content.
- [ ] Review timeouts and retry counts.
- [ ] Confirm no retry can duplicate submission.
- [ ] Confirm all stop conditions return a clear user-facing explanation.
- [ ] Confirm the default configuration remains non-submitting.
- [ ] Pin or lock dependencies and review known security issues.
- [ ] Validate setup on a clean local environment.

### Deliverables

- Regression test suite
- Test matrix results
- Security and privacy review notes
- Known-limitations list

### Exit gate

All critical tests pass, no unresolved issue can cause unintended submission, and known limitations are documented.

## 16. Phase 12 — Documentation and v1 release

### Goals

Package the project so a permitted user can install, configure, operate, troubleshoot, and stop it safely.

### Tasks

- [ ] Complete README setup instructions.
- [ ] Document manual login and session refresh.
- [ ] Document every run mode and its allowed actions.
- [ ] Document required configuration and secret handling.
- [ ] Document model profiles and how the selected policy was evaluated.
- [ ] Document DOM selector maintenance and fixture updates.
- [ ] Document common pauses and diagnostic codes.
- [ ] Document how to stop an active run.
- [ ] Document how to delete session state, logs, traces, and screenshots.
- [ ] Document known limitations and unsupported question types.
- [ ] Add an operator preflight checklist.
- [ ] Add a change log and version identifier.
- [ ] Perform a clean-install release rehearsal.
- [ ] Tag the v1 release only after the release checklist passes.

### Deliverables

- Complete README and operator guide
- Troubleshooting and selector-maintenance guide
- Evaluation summary
- Release checklist and v1 tag

### Exit gate

A permitted user can complete a clean setup and controlled practice run using only the documentation, with safe defaults and clear recovery steps.

## 17. Cross-cutting requirements

These apply throughout every phase.

### Security and privacy

- Never commit API keys or Playwright storage state.
- Treat session state as a credential.
- Do not log cookies, headers, tokens, or raw storage state.
- Keep question logging disabled by default.
- Redact personal and course identifiers from diagnostics.
- Stop on access-control, proctoring, CAPTCHA, or MFA screens.

### Reliability

- Use bounded waits and typed errors.
- Detect page state positively before every consequential action.
- Re-check the fingerprint after every asynchronous model request.
- Verify selection state before submission.
- Verify transition after submission.
- Never blindly retry a commit action.

### Maintainability

- Keep selectors inside the Connect adapter.
- Keep providers behind `AnswerProvider`.
- Keep routing and run policies configurable and testable.
- Version fixtures, prompts, schemas, and evaluation data.
- Prefer accessible roles and stable automation attributes over styling classes.

### Cost control

- Cap model output tokens.
- Record actual token usage and cost.
- Add per-question and per-run limits.
- Base routing changes on evaluation results.
- Optimize for cost per correct answer, not only price per token.

## 18. Primary dependencies and critical path

```text
Authorization and DOM evidence
  → fixture set
  → page adapter
  → live inspect mode
  → model evaluation and suggestion mode
  → verified selection
  → confirmed submission
  → optional sandbox automation
  → hardening and release
```

The largest early dependency is the DOM reconnaissance package. Model integration can be developed against normalized sample questions in parallel, but browser selection and submission should wait until the adapter is proven against fixtures and live read-only inspection.

## 19. Anticipated v1 risks and mitigations

| Risk | Likely impact | Planned mitigation |
|---|---|---|
| Connect DOM changes | Extraction or selectors fail | Central adapter, fallback signals, fixture contract tests |
| Loading mistaken for unsupported content | Incorrect pause or bad extraction | Separate positive loading and ready states |
| Session expiry | Login page treated as quiz content | Positive login detection and immediate pause |
| Duplicate option text | Wrong control clicked | Model returns internal option IDs, not text |
| Page changes during model request | Stale answer applied | Fingerprint re-check before selection/submission |
| Invalid or injected model instruction | Unsafe decision | Delimited untrusted content and strict schema validation |
| Poor model accuracy | Wrong suggestion | Versioned benchmark, routing, escalation, human review |
| Model confidence is miscalibrated | Unsafe automatic action | Objective routing signals and guarded modes |
| Multi-select partial selection | Incomplete answer | Desired-set comparison and checked-state verification |
| Submission retry duplicates action | Corrupted quiz state | Pending ledger state and no blind commit retry |
| Logs expose sensitive data | Privacy/security incident | Redaction, opt-in content logging, ignored artifacts |
| Provider pricing/model changes | Unexpected cost or failure | Configurable model IDs, usage recording, periodic revalidation |

## 20. v1 completion checklist

The release is complete only when all applicable items are true.

- [ ] Authorization boundary is documented.
- [ ] DOM worksheet and sanitized fixture set are complete.
- [ ] Project installs, builds, lints, type-checks, and tests cleanly.
- [ ] All supported page states classify correctly.
- [ ] Unsupported and ambiguous states fail closed.
- [ ] Supported question extraction is verified against fixtures and live inspection.
- [ ] Authentication/session state is protected and refreshable.
- [ ] Model output is strictly validated.
- [ ] The selected model policy meets the agreed evaluation threshold.
- [ ] Suggestion mode is proven read-only.
- [ ] Selection mode maps IDs to the correct controls and cannot submit.
- [ ] Confirm mode requires approval and verifies every transition.
- [ ] No commit action is blindly retried.
- [ ] Logs and diagnostics do not expose credentials.
- [ ] The regression matrix passes.
- [ ] Operator, maintenance, and troubleshooting documentation is complete.
- [ ] Optional auto mode, if included, is explicitly gated and sandbox-only.
- [ ] A clean-install release rehearsal succeeds.

## 21. First working session agenda

1. Review and confirm the v1 boundary.
2. Review the collected DOM tags and sanitized HTML fragments.
3. Fill the companion plan's DOM reconnaissance worksheet.
4. Decide the initial selector hierarchy and fixture names.
5. Bootstrap the TypeScript/Playwright repository.
6. Implement the first two page states: loading and supported choice question.
7. Add the first fixture-based classification and extraction tests.
8. End the session with a working `inspect` command against offline fixtures.
