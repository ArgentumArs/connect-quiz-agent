# Connect Quiz Agent

An instructor-authorized SmartBook browser-assistance project. Version 1 begins with read-only DOM inspection and fails closed on unknown states.

## Prerequisites

- Node.js 22 or newer
- Installed Google Chrome or Microsoft Edge
- An instructor-authorized SmartBook practice or sandbox assignment
- Manual access through the required learning portal
- A paid Gemini API key for the bundled model policy

## Install from source

```text
npm ci
copy .env.example .env
npm run typecheck
npm test
```

On macOS or Linux, use `cp .env.example .env`. On Windows PowerShell, use `npm.cmd` if the system execution policy blocks `npm.ps1`.

Set `GEMINI_API_KEY` in `.env`. The default `MODEL_RELEASE_REPORT_PATH=bundled` loads the sanitized release policy shipped in `config/approved-release-report.json`; it contains aggregate evaluation results but no prompts, option text, course content, credentials, or per-question observations.

## Private distribution

Authorized collaborators should be granted access to the private GitHub repository and clone it into a dedicated working directory:

```text
git clone <private-repository-url>
cd BrowserAuto
npm ci
copy .env.example .env
npm.cmd run config:check
```

On macOS or Linux, use `cp .env.example .env` and `npm run config:check`. Each collaborator must provide their own paid API key, capture their own authorized browser session, and keep their `.env`, `.auth/`, artifacts, and datasets local.

Maintainers can also create an installable private archive with `npm pack`. The compiled archive exposes the following commands after local installation:

```text
npx connect-quiz-agent auth
npx connect-quiz-agent inspect
npx connect-quiz-agent auto
```

Source checkouts use `npm run auth`, `npm run inspect`, and `npm run auto` (`npm.cmd` on affected Windows PowerShell installations).

Keep `.env`, `.auth/`, logs, traces, screenshots, and storage-state files private. A Playwright storage-state file can contain active session credentials.

## Safe defaults

- Default mode is `inspect`.
- Automatic submission requires both `RUN_MODE=auto` and `ALLOW_SANDBOX_SUBMISSION=true`.
- Question-content logging and failure screenshots are disabled by default.
- Unknown page states must stop rather than guess.

## Manual session capture

The controlled browser uses installed Chrome or Edge. Authentication remains manual and is never delegated to the model.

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

The command navigates only within the captured quiz origin, classifies the page, and prints a redacted summary. It may acknowledge the exact, non-assessment “Assignment Tips” onboarding dialog when that dialog prevents the question from loading; this action is recorded in the audit log. It does not select an answer, click confidence, or advance the quiz. All unknown dialogs still pause the run. Set `LOG_QUESTION_CONTENT=true` only when displaying question and option text is acceptable.

## Diagnostics and run ledger

Each execution receives a unique run ID and writes structured JSONL events beneath `artifacts/runs/`. The events include state fingerprints, counts, diagnostic codes, and final status. Question and option text are excluded unless `LOG_QUESTION_CONTENT=true`; credentials, tokens, cookies, authorization values, URLs with private query data, and common personal identifiers are redacted.

Failure screenshots and Playwright traces are independently opt-in with `CAPTURE_FAILURE_SCREENSHOTS=true` and `CAPTURE_FAILURE_TRACES=true`. These files can contain page content, so keep them private. `ARTIFACT_RETENTION_DAYS` defaults to 7, but automatic removal occurs only when `PRUNE_EXPIRED_ARTIFACTS=true`. Pruning is restricted to run directories beneath the configured project-local `ARTIFACTS_DIR`.

The `artifacts/` directory is ignored by Git. Remove it when its diagnostics are no longer needed.

## Phase 6 model evaluation

The model layer is provider-neutral and currently supports Gemini, OpenAI, Anthropic, and deterministic mocks. Provider responses are schema-constrained, validated again locally, costed from a dated catalog, and kept outside browser code. Phase 6 does not perform browser actions.

Approved evaluation data belongs in `evaluation/datasets/*.jsonl`. That path is ignored by Git because even sanitized course content should remain local. Records must conform to `evaluation/dataset.schema.json`. The report records the source file's SHA-256, item count, tag distribution, prompt version, exact model IDs, and pricing-catalog version.

To build the known-answer dataset from the authorized practice assignment without hand-writing JSON, run:

```text
npm run eval:capture
```

The controlled browser watches while the operator manually answers, submits, and advances practice questions. It records the question before submission and the revealed correct answer afterward, stops automatically at 100 unique supported questions, and never clicks an answer, confidence, or navigation control. Image-dependent questions remain excluded. The resulting local file is `evaluation/datasets/approved-v1.jsonl` and remains ignored by Git.

Run the 30-question iteration stage before the release stage:

```text
npm run eval -- --stage=iteration --provider=gemini --tier=paid --dataset=evaluation/datasets/approved-v1.jsonl
npm run eval -- --stage=release --dataset=evaluation/datasets/approved-v1.jsonl --iteration-report=artifacts/evaluations/<iteration-run>/report.json
```

The runner checks the estimated next request before spending and stops at `EVAL_BUDGET_USD` (default `$1.00`). An interrupted or budget-limited run is marked incomplete and cannot select a production route. Release evaluation calls only the three best iteration candidates; risk-gated cascades are replayed from their recorded decisions without extra API calls.

Free-tier Gemini evaluation is off by default. To use it, set `ALLOW_FREE_TIER_EVAL=true` and provide the isolated `GEMINI_EVAL_API_KEY`; only the evaluation command loads that key. Live model code uses `GEMINI_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY` and never falls back to the evaluation key. Before enabling live questions, confirm with the provider that each live key belongs to a paid/no-training API project.

The dated 2026-10-26 catalog evaluates free and paid Gemini 3.5 Flash-Lite, free and paid Gemini 3.1 Flash-Lite, Gemini 3.8 Flash, GPT-6 Luna, Claude Haiku 4.5, and Claude Sonnet 5.5. Use `--provider=gemini --tier=paid` for a paid Gemini-only first pass that does not require the free evaluation project, OpenAI, or Anthropic keys. Deprecated GPT-5 Nano is intentionally excluded from new benchmarks.

## Phase 7 read-only suggestions

Suggestion mode is interactive but does not select an answer, report confidence, or advance the assignment. It requires a complete passing 100-question release report; the report selects the highest-ranked eligible paid route and supplies the exact model IDs.

The distribution includes a sanitized approved report selected by `MODEL_RELEASE_REPORT_PATH=bundled`. To use a different passing report, set `MODEL_RELEASE_REPORT_PATH` to its local path and provide the paid API key or keys required by its selected route, then run:

```text
npm run suggest
```

After each suggestion, press Enter or enter `refresh` to reinspect without paying again when the render is unchanged, enter `retry` to request a fresh paid decision, or enter `quit`. The default limits are `$0.01` per routed question and `$0.10` per interactive run. Suggestions are discarded if the question or option ordering changes while a model is answering. Low-confidence, review-required, and disagreeing decisions are shown only as prominently marked tentative suggestions.

The exact “Assignment Tips” acknowledgement is the only non-assessment control suggestion mode may click. Unknown dialogs pause the run. Operational logs contain fingerprints, option IDs, route metadata, usage, latency, and cost—but not prompts, option labels, raw provider payloads, or credentials unless question-content logging was explicitly enabled.

## Phase 8 guarded selection

Selection mode applies a validated model decision to the current radio button or checkbox set but never clicks confidence, submits, or advances:

```text
npm.cmd run select
```

The live question is inspected again after the model responds. Any content change, option reorder, disabled selected option, unknown option ID, review request, or low-confidence decision pauses before selection. Checkbox changes are transactional: a partial failure attempts to restore the prior checked set. At the terminal prompt, `clear` clears checkbox selections and `quit` closes the controlled browser. Radio selections cannot be safely cleared through the page UI, so radio mode offers only `quit`.

## Phase 9 human-confirmed submission

Confirm mode selects the validated options, displays the proposed answer and model confidence, and then waits for the exact command `submit`:

```text
npm.cmd run confirm
```

Any other response cancels without clicking confidence. After `submit`, the controller reinspects the question and verifies both its render fingerprint and checked option set, marks submission pending, then clicks the matching High, Medium, or Low confidence control exactly once. It never retries that click. Feedback, completion, or a positively identified new question verifies the transition; an expired session, unknown dialog, browser interruption, or timeout pauses as ambiguous. Confirm mode does not click Next Question.

## Phase 10 limited automatic practice mode

Automatic mode remains disabled unless `ALLOW_SANDBOX_SUBMISSION=true` is explicitly set for an authorized practice assignment. Initial limits default to three submissions and twelve browser actions:

```text
ALLOW_SANDBOX_SUBMISSION=true
AUTO_MAX_QUESTIONS_PER_RUN=3
AUTO_MAX_ACTIONS_PER_RUN=12
```

`AUTO_MAX_QUESTIONS_PER_RUN` and `AUTO_MAX_ACTIONS_PER_RUN` accept any positive integer; there is no hard-coded 25-submission or 100-action ceiling. Configured finite limits remain mandatory and are shown before the run begins. Allow enough actions for every option selection, confidence click, and Next click expected during the run.

Start it with:

```text
npm.cmd run auto
```

The command displays the authorized target and configured limits, then requires the exact startup acknowledgement `AUTO`. During a run, type `stop` and press Enter to request an emergency stop; the controller checks that signal before every model request, selection, submission, and Next Question action.

Automatic mode accepts only high-confidence, no-review, no-disagreement decisions on supported text choice questions with no preselected options. It retains the per-question and per-run model budgets, rechecks fingerprints and selected states, clicks confidence once, requires verified transition evidence, and clicks Next Question only from verified feedback. Any ambiguity pauses without retrying submission.

When auto mode encounters an unsupported question type or an image-dependent question, it performs no model call or assessment action and leaves the controlled browser open for a manual handoff. Answer, submit, and advance that question yourself, then enter `resume` in the terminal. Auto mode reinspects the page and continues only when a supported fresh choice question is visible. Enter `stop` to end the run; limits and accumulated model spending carry across every manual handoff.

Low-confidence, review-required, and disagreeing model decisions use the same manual handoff instead of closing the browser. The terminal displays the tentative option IDs and labels, confidence, model path, and warning while leaving all assessment controls untouched. After reviewing the suggestion, answer, submit, and advance manually, then enter `resume`. The original render must be gone before automatic mode can continue.

Repeated questions do not stop auto mode. The terminal reports the repetition and occurrence number, the audit log records the repeated fingerprint, and the controller requests a fresh decision because Connect may reorder options or assign new snapshot IDs. Every repeated attempt still requires its own validated selection, one confidence click, and a verified transition; run action, submission, and cost limits remain cumulative.

## Current status

Phases 1–10 are complete. The final authorized three-submission validation exercised the unsupported-question handoff and reached its configured limit with three correct verified submissions, three verified transitions, one successful manual handoff/resume, zero failures, and `$0.000492` total model cost. Its 33 audit events contained no prompt text, option text, or credential labels. Automatic submission was disabled again after the trial.

```text
npm run inspect
```

See the project plan, v1 development plan, and Phase 0 DOM reconnaissance documents in this folder.

See [SECURITY.md](SECURITY.md), [USAGE_POLICY.md](USAGE_POLICY.md), and [RELEASE.md](RELEASE.md) before distributing or publishing the project.
