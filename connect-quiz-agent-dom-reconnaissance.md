# Connect Quiz Agent — Phase 0 DOM Reconnaissance

**Status:** Core contract complete  
**Captured:** September 27–28, 2026  
**Environment:** Firefox 156.0, Windows 10, viewport 911×826, DPR 1.25

## Coverage

Observed: unanswered, selected, and scoring states for single-choice and multiple-selection; correct/incorrect feedback; confidence submission; Next Question; session-expired modal; reload behavior; and duplicated responsive controls.

Capture later: completion, written response, drag-and-drop, rich media, persistent loading, and other dialog variants. Unknown states must fail closed.

## Page and question states

| Purpose | Selector / signal | Notes |
|---|---|---|
| Active interaction | `.main__probe` | Observed count 1 |
| Broad region | `.probe-container` | Structure only |
| Progress | `.pw__concepts-count` | Concepts, not question number |
| Single choice | `.multiple-choice-component` + radio inputs | Semantic legend confirms type |
| Multiple selection | `.multiple-select-component` + checkboxes | Semantic legend confirms type |
| Prompt | `.prompt` | Extract rendered `innerText` |
| Option rows | `.choice-row` | Scope to active component |
| Inputs | `.choice-row input.form-check-input` | Use live checked property |
| Option text | `.choice-row .choiceText` | May contain nested markup |

Do not classify by missing choice selectors alone. First rule out loading, session error, feedback, completion, and dialogs. Avoid copied `nth-child(...)` selectors and complete generated IDs.

## Selection behavior

- Selection changed the live `checked` property but not copied unanswered Outer HTML.
- Selecting an answer enabled confidence buttons.
- Deselecting the only checkbox disabled them.
- Radio selection did not submit automatically.
- Reloading an unanswered question cleared selection.

Use Playwright `isChecked()`. For multi-select, compare and verify the complete desired checked set.

## Confidence submission

Buttons use `data-automation-id` values ending in `high_confidence`, `medium_confidence`, and `low_confidence`. Clicking one submits and reveals scoring; Next Question appears afterward.

Two visible `.confidence-buttons-container` elements existed—inside `AWD-NAVIGATION-BAR` and `FIELDSET`—with duplicate automation IDs. Use scoped locators:

```text
awd-navigation-bar [data-automation-id="confidence-buttons--high_confidence"]
awd-navigation-bar [data-automation-id="confidence-buttons--medium_confidence"]
awd-navigation-bar [data-automation-id="confidence-buttons--low_confidence"]
```

Each had count 1. Scoped `fieldset [...]` locators are fallbacks. Require one visible enabled match, unchanged render fingerprint, and policy authorization before clicking.

## Feedback and navigation

| State | Selector |
|---|---|
| Correct | `.awd-probe-correctness.correct` |
| Incorrect | `.awd-probe-correctness.incorrect` |
| Single scoring | `.multiple-choice-component.-scoring` |
| Multi scoring | `.multiple-select-component.-scoring` |
| Answer summary | `.correct-answer-container` |
| Next | `awd-next-button .next-button` |

Scored inputs were disabled. A correct selected multi-select row used `.-correct`; an incorrect selected radio row used `.-incorrect`. An unselected correct radio row did not necessarily use `.-correct`, so overall correctness comes from `.awd-probe-correctness`.

Never retry a confidence click when its result is ambiguous.

## Session error

Unauthenticated assignment access produced `.modal-dialog awd-error-modal`, `#error-modal-title`, and `#error-modal-body .alert-error`. Classify as `session_expired`, stop, and tell the user to reopen through the learning portal.

## Reload and identity

Across reload, the prompt ID and option set stayed stable, but option order changed. Option UUIDs stayed with their text while positional suffixes changed; checked count became 0.

Use an order-independent content fingerprint (normalized prompt plus sorted options) and a separate order-sensitive render fingerprint. Model-facing IDs belong to one extraction snapshot. Recheck immediately before acting; if changed, discard and re-extract.

## Draft selector contract

```ts
export const selectors = {
  activeProbe: '.main__probe',
  singleChoice: '.multiple-choice-component',
  multipleSelection: '.multiple-select-component',
  prompt: '.prompt',
  optionRows: '.choice-row',
  optionInput: '.choice-row input.form-check-input',
  optionText: '.choice-row .choiceText',
  confidenceHigh: 'awd-navigation-bar [data-automation-id="confidence-buttons--high_confidence"]',
  confidenceMedium: 'awd-navigation-bar [data-automation-id="confidence-buttons--medium_confidence"]',
  confidenceLow: 'awd-navigation-bar [data-automation-id="confidence-buttons--low_confidence"]',
  resultCorrect: '.awd-probe-correctness.correct',
  resultIncorrect: '.awd-probe-correctness.incorrect',
  correctAnswer: '.correct-answer-container',
  nextQuestion: 'awd-next-button .next-button',
  sessionError: '.modal-dialog awd-error-modal',
} as const;
```

## Fixtures and exit

Initial fixtures: `multiple-select-unanswered.html`, `multiple-select-scoring-correct.html`, `single-choice-unanswered.html`, `single-choice-scoring-incorrect.html`, and `session-expired-modal.html`. Later add completion, unsupported types, rich media, and dialog variants. Preserve relevant hierarchy and state; remove secrets and personal/course identifiers.

Core Phase 0 is complete. Implementation may proceed in `inspect` mode with fail-closed handling for deferred states. Submission remains disabled until fixture tests and live read-only inspection confirm this contract.

## Phase 4 live validation — September 29, 2026

Two independent authenticated read-only inspections successfully classified the same live unanswered question as `single_choice` with four options and no detected rich media. Question content remained redacted, and no answer, confidence, or navigation control was clicked.

The two runs produced the same content fingerprint and different render fingerprints. This confirms live option shuffling and validates the dual-fingerprint design: content identity survives reordering while a changed live arrangement invalidates a stale action snapshot.

The observed live DOM required no selector-contract changes.
