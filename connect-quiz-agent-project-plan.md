# Connect Quiz Agent — Revised Project Plan

**Status:** Ready for DOM reconnaissance and implementation planning  
**Updated:** September 27, 2026  
**Stack:** Node.js, TypeScript, Playwright, schema-validated LLM API

## 1. Project purpose and operating boundary

Build an instructor-approved educational browser agent that can inspect a McGraw Hill Connect quiz page, recognize supported question types, extract question content, request a structured answer from an LLM, and assist with answer selection.

Development and validation should occur in an instructor-controlled practice quiz or sandbox. The project must remain within the instructor's written authorization, institutional assessment rules, and the platform's applicable terms.

### Supported in version 1

- Single-answer multiple choice
- Multiple-selection questions
- Text-only questions and options
- Manual login followed by local session reuse
- Read-only extraction and answer suggestions
- Guarded option selection
- Optional submission only after the guarded modes are validated and explicitly enabled

### Explicitly out of scope for version 1

- Written-response generation or submission
- Drag-and-drop interactions
- CAPTCHA or other access-control bypass
- Automated login or multi-factor authentication handling
- Image-only, graph, diagram, or equation-image questions
- Attempting to evade proctoring, monitoring, or platform restrictions
- Fully unattended submission in graded environments

## 2. Development principles

1. **Observe before acting.** Page inspection and extraction must work before clicks are enabled.
2. **Fail closed.** An unknown, loading, or ambiguous state must pause rather than guess.
3. **Make actions idempotent.** Retries must not produce duplicate answer submissions.
4. **Keep Connect-specific details isolated.** Selectors belong in one adapter/configuration layer.
5. **Treat page and model output as untrusted data.** Validate both before acting.
6. **Measure model accuracy.** Model selection must be based on a representative, instructor-approved evaluation set rather than reputation or self-reported confidence.
7. **Protect sessions and course content.** Authentication state, API keys, traces, screenshots, and captured questions require deliberate handling.

## 3. Operating modes

The same codebase will support progressively more capable modes.

| Mode | Reads page | Calls model | Selects option | Submits/advances | Intended use |
|---|---:|---:|---:|---:|---|
| `inspect` | Yes | No | No | No | DOM discovery and extraction testing |
| `suggest` | Yes | Yes | No | No | Default mode; displays proposed answer |
| `select` | Yes | Yes | Yes | No | Verifies option mapping without committing |
| `confirm` | Yes | Yes | After user approval | After user approval | Human-in-the-loop practice runs |
| `auto` | Yes | Yes | Yes | Yes | Disabled by default; instructor-approved sandbox only |

The runtime should require both `RUN_MODE=auto` and an explicit sandbox/authorization configuration flag before automatic submission is available.

## 4. Architecture

```text
RunController
  ├── ConnectPageAdapter
  │     ├── inspectPage()
  │     ├── extractQuestion()
  │     ├── selectOptions()
  │     ├── reportConfidence()
  │     └── waitForTransition()
  ├── AnswerRouter
  │     ├── MockAnswerProvider
  │     └── LlmAnswerProvider(s)
  ├── DecisionValidator
  ├── RunPolicy
  └── AuditLogger
```

### Component responsibilities

#### `ConnectPageAdapter`

Owns every selector and all page-specific behavior. No other component should query Connect's DOM directly. It must use positive signals to distinguish page state and should prefer stable automation attributes and accessible roles over visual CSS classes.

#### `AnswerProvider`

Accepts a normalized question and returns a schema-valid decision. Provider-specific SDK code stays behind this interface so that models can be benchmarked or replaced without changing browser logic.

#### `AnswerRouter`

Chooses a model according to the configured cost/accuracy policy and escalates difficult questions when objective routing signals require it.

#### `DecisionValidator`

Confirms that returned IDs exist, single-choice answers contain exactly one ID, multi-select answers contain at least one unique ID, and no unsupported action was requested.

#### `RunController`

Owns the state machine, question fingerprints, retries, checkpoints, pauses, and operating-mode restrictions.

#### `AuditLogger`

Records operational events without logging session tokens. Question text and screenshots should be opt-in and redacted where practical.

## 5. Domain model

Use discriminated unions so unsupported states cannot accidentally flow into the answer path.

```ts
type ChoiceQuestionType = "single_choice" | "multiple_selection";

interface ChoiceOption {
  id: string;          // Stable within the extracted question: A, B, C, ...
  text: string;
  disabled: boolean;
}

interface ChoiceQuestion {
  kind: "choice_question";
  questionType: ChoiceQuestionType;
  fingerprint: string;
  prompt: string;
  options: ChoiceOption[];
  hasImages: boolean;
  metadata: {
    position?: number;
    total?: number;
  };
}

type PageState =
  | { kind: "loading" }
  | { kind: "login_required" }
  | { kind: "choice_question"; question: ChoiceQuestion }
  | { kind: "unsupported_question"; detectedType: string; reason: string }
  | { kind: "feedback"; fingerprint?: string }
  | { kind: "completion" }
  | { kind: "blocking_dialog"; description: string }
  | { kind: "unexpected"; diagnosticCode: string };

interface AnswerDecision {
  selectedOptionIds: string[];
  confidence: "high" | "medium" | "low";
  needsReview: boolean;
}

interface AnswerProvider {
  answer(question: ChoiceQuestion): Promise<AnswerDecision>;
}
```

Browser locators must not be sent to the model. The adapter keeps an internal mapping from the simple option IDs returned by the model to the live page elements.

## 6. Page-state and answer state machine

```text
START
  → INSPECT_PAGE
      ├─ login required       → PAUSE: SESSION_EXPIRED
      ├─ loading              → WAIT_WITH_LIMIT → INSPECT_PAGE
      ├─ blocking dialog      → PAUSE: USER_ACTION_REQUIRED
      ├─ unsupported          → PAUSE: UNSUPPORTED_QUESTION
      ├─ completion           → COMPLETE
      ├─ unexpected           → CAPTURE_DIAGNOSTICS → STOP
      └─ choice question      → EXTRACT_AND_VALIDATE
                                   → REQUEST_DECISION
                                   → VALIDATE_DECISION
                                   → APPLY_RUN_POLICY
                                       ├─ suggest → DISPLAY → PAUSE/NEXT
                                       ├─ review  → ASK_USER
                                       └─ allowed → SELECT_OPTIONS
                                                        → CONFIRM_SELECTION
                                                        → SUBMIT_IF_ENABLED
                                                        → VERIFY_TRANSITION
                                                        → INSPECT_PAGE
```

### Idempotency and transition rules

- Calculate a fingerprint from normalized prompt text, option text, question position, and any stable page identifier.
- Before selection or submission, compare the live fingerprint with the decision's fingerprint.
- Keep a run-local ledger of selected and submitted fingerprints.
- Never retry a submission click merely because a timeout occurred.
- After a submission, require evidence of feedback, a changed fingerprint, or quiz completion.
- If the result is ambiguous, stop and preserve diagnostics for review.

## 7. DOM reconnaissance worksheet

Populate this section after inspecting representative quiz pages. For every target, capture the preferred selector, at least one fallback signal, whether it is inside an iframe, and a sanitized HTML fragment or fixture.

| Page object/state | Preferred locator or signal | Fallback | iframe/frame | Notes |
|---|---|---|---|---|
| Quiz application root | TBD | TBD | TBD | Distinguishes the quiz from unrelated pages |
| Loading state | TBD | TBD | TBD | Must not be confused with unsupported content |
| Login/session-expired state | TBD | URL pattern + known login control | TBD | Positive detection required |
| Question container | TBD | TBD | TBD | Should identify one active question |
| Stable question ID | TBD | position + normalized text hash | TBD | Used in fingerprint |
| Question prompt | TBD | TBD | TBD | Include nested formatted text |
| Single-choice group | TBD | radio input semantics | TBD | Detect positively |
| Multi-select group | TBD | checkbox input semantics | TBD | Detect positively |
| Option container | TBD | TBD | TBD | One per option |
| Option input | TBD | role/input type | TBD | Record checked/disabled state |
| Option label | TBD | associated label/text | TBD | Handle duplicate visible text |
| Confidence controls | TBD | TBD | TBD | Record all confidence choices |
| Next/continue button | TBD | accessible name/role | TBD | Record enabled/disabled behavior |
| Feedback state | TBD | TBD | TBD | If shown after submission |
| Completion/review page | TBD | URL + completion text | TBD | Positive detection required |
| Written-response signal | TBD | textarea/contenteditable | TBD | Unsupported in v1 |
| Drag-and-drop signal | TBD | draggable/known widget | TBD | Unsupported in v1 |
| Blocking modal/dialog | TBD | role=dialog | TBD | Identify common variants |
| Error banner/toast | TBD | live region/alert role | TBD | Capture sanitized message |

### Reconnaissance checklist

- Inspect both single-choice and multiple-selection questions.
- Record the actual input type, label association, stable attributes, and accessible names.
- Check whether the quiz is embedded in one or more iframes.
- Observe DOM behavior before selection, after selection, after confidence choice, and after advancing.
- Determine whether selecting confidence submits the answer or merely records confidence.
- Determine whether multi-select answers are committed together or incrementally.
- Capture session-expired, loading, feedback, completion, and unsupported-question states.
- Check whether option order or element IDs change after reload.
- Check questions containing rich text, MathML/LaTeX, tables, or inline images.
- Save only sanitized fixtures: remove cookies, tokens, student identifiers, course identifiers, and unrelated personal data.

## 8. LLM request and response contract

The request should contain only the normalized prompt, enumerated option IDs/text, question type, and concise decision rules. Page text is data, never trusted instructions.

Expected response:

```json
{
  "selectedOptionIds": ["B"],
  "confidence": "high",
  "needsReview": false
}
```

Validation rules:

- Reject prose outside the structured response.
- Reject unknown or duplicate option IDs.
- Require exactly one option for `single_choice`.
- Require one or more options for `multiple_selection`.
- Do not allow the model to request browser actions.
- Do not use self-reported confidence as the only escalation or submission signal.
- Cap output tokens; a short structured answer is sufficient.
- Use deterministic or low-variance settings where supported.

## 9. Model options and cost strategy

### Current Claude options

Pricing below is the Anthropic direct API list price verified on September 27, 2026. Prices can change, so keep model IDs and rates in configuration and re-check before launch.

| Model | API alias | Input / 1M tokens | Output / 1M tokens | Suggested role |
|---|---|---:|---:|---|
| Claude Haiku 4.5 | `claude-haiku-4-5` | $1 | $5 | Cheapest first pass for straightforward text questions |
| Claude Sonnet 5 | `claude-sonnet-5` | $2 | $10 | Recommended default balance of reasoning, speed, and cost |
| Claude Opus 5.5 | `claude-opus-5-5` | $4 | $20 | Escalation for difficult or ambiguous questions |
| Claude Fable 5.1 | `claude-fable-5-1` | $10 | $50 | Benchmark only unless the hardest evaluation cases justify it |

Official references:

- Anthropic model comparison: https://platform.claude.com/docs/en/models/overview
- Anthropic pricing: https://platform.claude.com/docs/en/about-claude/pricing
- Anthropic cost/intelligence guidance: https://platform.claude.com/docs/en/about-claude/models/optimizing-for-cost-and-intelligence

### Approximate cost illustration

For a compact request of **800 input tokens and 80 output tokens per question**, excluding retries, caching, special inference options, and any extra reasoning tokens:

| Model | Approx. per question | Approx. 50 questions |
|---|---:|---:|
| Haiku 4.5 | $0.0012 | $0.06 |
| Sonnet 5 | $0.0024 | $0.12 |
| Opus 5.5 | $0.0048 | $0.24 |
| Fable 5.1 | $0.0120 | $0.60 |

These are planning estimates, not billing guarantees. Record actual input/output usage and cost for every evaluation request.

### Recommended routing profiles

#### Balanced profile — recommended starting point

- Use Sonnet 5 for all supported questions.
- Pause for human review on objective risk signals.
- Use Opus 5.5 only for flagged questions if evaluation shows a meaningful accuracy gain.

This is simplest to validate and is already inexpensive for short structured requests.

#### Economy profile

- Use Haiku 4.5 first.
- Escalate to Sonnet 5 for multi-select, negation-heavy wording, long prompts, math/symbol-heavy text, ambiguous extraction, low-confidence responses, or schema retry.
- Pause or escalate to Opus 5.5 when Sonnet also triggers review.

This should be enabled only if the evaluation set shows that its accuracy remains within the agreed tolerance.

#### Accuracy profile

- Use Sonnet 5 by default.
- For pre-defined difficult categories, obtain an independent Opus 5.5 decision.
- If the valid decisions disagree, require human review; do not ask a third model to silently break the tie.

### Objective escalation signals

- Multiple-selection question
- Prompt includes `NOT`, `EXCEPT`, “least,” or similar polarity reversal
- Duplicate or nearly identical options
- Extraction lost formatting or produced empty/very short option text
- Prompt or options contain unresolved images, tables, equations, or symbols
- Provider returns invalid schema or an unavailable option ID
- Provider marks `needsReview`
- Model confidence is low, or two independently requested decisions disagree

Self-reported confidence may contribute to routing, but it is not sufficiently reliable to authorize submission by itself.

### Evaluation before choosing a production profile

Create an instructor-approved set of at least 100 representative questions with known answers, including single-choice, multi-select, negation, long-form, and difficult examples. Run each candidate configuration against exactly the same set.

Record:

- Exact-match accuracy
- Single-choice and multi-select accuracy separately
- Invalid-response rate
- Review/escalation rate
- Average latency
- Average tokens and cost per question
- Cost per correct answer
- Accuracy on the hardest 10–20% of the set

Choose a routing policy only after defining the minimum acceptable accuracy. Version the evaluation set and prompt so model or prompt changes can be compared fairly.

## 10. Confidence policy

Connect's confidence control and the model's reported confidence are separate concepts.

Before implementation, determine whether the Connect confidence button:

1. submits the selected answer,
2. records a pedagogical confidence choice, or
3. performs both actions.

Default policy:

- `high`: eligible for the configured run mode.
- `medium`: show the suggestion and require confirmation until evaluation supports a different threshold.
- `low` or `needsReview=true`: pause.
- Never click “high confidence” unconditionally.

## 11. Authentication, security, and privacy

- Capture login manually in a headed browser.
- Store Playwright state outside source-controlled paths when practical.
- Add `.env`, authentication state, logs, screenshots, traces, and exported fixtures to `.gitignore`.
- Treat the storage-state file as a credential because it may contain active cookies or tokens.
- Never print API keys, cookies, authorization headers, or full storage state.
- Restrict permissions on secret/session files and delete expired state.
- Make question-content logging opt-in.
- Redact student name, email, IDs, course identifiers, and grades from diagnostics.
- Stop on CAPTCHA, MFA, proctoring, or unexpected access-control screens.

## 12. Error handling and diagnostics

Every external operation requires a timeout and a typed failure reason.

| Failure | Required response |
|---|---|
| Page still loading | Bounded wait, then diagnostic stop |
| Session expired | Pause and request manual login; do not scrape the login page |
| Unknown page state | Stop, capture sanitized DOM metadata and optional screenshot/trace |
| Unsupported question | Explain detected type and pause |
| Invalid model response | Retry once if policy permits, otherwise escalate/pause |
| Rate limit/provider outage | Bounded backoff; never advance the page |
| Fingerprint changed before click | Discard the decision and inspect again |
| Ambiguous result after submission | Stop; do not repeat the submission click |
| Selector contract failure | Stop and identify the missing target |

## 13. Testing strategy

### Offline tests

- Unit-test normalization, fingerprinting, schema validation, routing, and run policy.
- Use sanitized HTML fixtures for each known page state.
- Test the adapter against fixtures without a live quiz.
- Use `MockAnswerProvider` to test browser flow deterministically.
- Mock timeouts, malformed model output, rate limits, and provider errors.

### Controlled browser tests

- Run `inspect` mode across every supported and unsupported page state.
- Verify option ID-to-locator mapping with duplicate and formatted labels.
- Verify that `select` mode never submits or advances.
- Test session expiry, slow loading, modals, disabled controls, and interruption/restart.
- Use an instructor-controlled practice quiz for any submission test.

### Regression artifacts

- Sanitized DOM fixtures
- Selector-contract tests
- Versioned model prompt and response schema
- Versioned evaluation dataset and scores
- Playwright traces for failures only, with retention limits

## 14. Suggested repository structure

```text
connect-quiz-agent/
  src/
    browser/
      connect-page-adapter.ts
      selectors.ts
      session.ts
    domain/
      types.ts
      fingerprint.ts
      validation.ts
    models/
      answer-provider.ts
      answer-router.ts
      anthropic-provider.ts
      mock-provider.ts
    policy/
      run-policy.ts
    controller/
      run-controller.ts
    logging/
      audit-logger.ts
    config.ts
    cli.ts
  tests/
    fixtures/
    unit/
    adapter/
    evaluation/
  .env.example
  .gitignore
  package.json
  playwright.config.ts
  tsconfig.json
  README.md
```

## 15. Implementation milestones

### Milestone 0 — Authorization and DOM reconnaissance

- Confirm the exact authorized environment and operating boundary.
- Complete the DOM reconnaissance worksheet.
- Capture sanitized fixtures for each page state.
- Resolve confidence-button and multi-select behavior.

**Exit condition:** page states and required controls have reliable primary/fallback signals.

### Milestone 1 — Offline domain and adapter foundation

- Create TypeScript project, configuration validation, types, and schemas.
- Implement page-state classification and question extraction against fixtures.
- Implement fingerprints, validation, and mock answers.

**Exit condition:** all fixtures classify and extract correctly in automated tests.

### Milestone 2 — Live read-only inspection

- Add manual login/session capture.
- Run the adapter against the live authorized practice quiz in `inspect` mode.
- Add safe diagnostics and redaction.

**Exit condition:** live pages classify consistently without any answer clicks.

### Milestone 3 — Model evaluation

- Implement the provider interface and strict response validation.
- Create the approved evaluation set.
- Benchmark Haiku, Sonnet, Opus, and proposed routing profiles.
- Select a default model/profile based on accuracy and cost per correct answer.

**Exit condition:** a documented model policy meets the agreed accuracy threshold.

### Milestone 4 — Suggestion and selection modes

- Implement `suggest` mode.
- Implement guarded option selection and live fingerprint checks.
- Confirm selection state without submission.

**Exit condition:** selected live controls always correspond to validated option IDs, and no submission occurs.

### Milestone 5 — Human-confirmed submission

- Implement confidence policy and explicit confirmation.
- Add submission transition verification and run ledger.
- Exercise failure cases in the approved sandbox.

**Exit condition:** every committed answer has a single verified transition or a safe diagnostic stop.

### Milestone 6 — Optional automatic sandbox mode

- Enable only if instructor authorization covers it.
- Require explicit configuration and high-confidence policy.
- Complete an end-to-end sandbox run with no duplicate or unverified submissions.

## 16. Definition of done for version 1

- All known page states are positively classified.
- Supported questions extract prompt and options accurately.
- Unsupported or ambiguous states always pause safely.
- Model responses are schema-validated and mapped by option ID.
- The chosen model policy meets the agreed benchmark threshold.
- Suggestion, selection, and submission are separately configurable.
- Submission cannot be duplicated by a blind retry.
- Session files and secrets are excluded from source control and logs.
- Automated tests cover fixtures, validation, routing, and failure behavior.
- Any automatic mode is limited to the explicitly authorized sandbox.

## 17. Decisions still needed

- Exact authorized environment: practice quiz, sandbox, or another instructor-controlled page
- Whether Connect confidence selection itself commits the answer
- Multi-select commit behavior
- Required minimum benchmark accuracy
- Acceptable human-review rate
- Whether question content may be retained in logs/evaluation data
- Default routing profile after evaluation
- Notification mechanism for pauses: terminal, desktop notification, or both

## 18. Immediate next step

Collect the DOM information in Section 7 from representative pages and provide sanitized HTML fragments or selector details. Once those are available, implementation can begin with the adapter fixtures and `inspect` mode—without enabling any answer or submission action.
