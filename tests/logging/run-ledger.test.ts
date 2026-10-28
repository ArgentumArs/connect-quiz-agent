import { describe, expect, it } from 'vitest';

import { createChoiceQuestion } from '../../src/domain/question.js';
import { RunLedger } from '../../src/logging/run-ledger.js';

function question(renderFingerprint = 'render-1') {
  return {
    ...createChoiceQuestion({
      questionType: 'single_choice',
      prompt: 'Prompt',
      options: [
        { id: 'A', text: 'First', disabled: false },
        { id: 'B', text: 'Second', disabled: false },
      ],
      hasImages: false,
    }),
    renderFingerprint,
  };
}

describe('RunLedger', () => {
  it('records the guarded question lifecycle and totals', () => {
    const ledger = new RunLedger('run-1');
    const inspected = question();

    ledger.recordInspection(inspected);
    ledger.recordDecision(inspected.contentFingerprint);
    ledger.recordSelection(inspected.contentFingerprint);
    ledger.markSubmissionPending(inspected.contentFingerprint);
    ledger.markSubmissionVerified(inspected.contentFingerprint);
    ledger.markTransitionVerified(inspected.contentFingerprint);
    ledger.complete();

    expect(ledger.summary()).toEqual({
      runId: 'run-1',
      finalStatus: 'completed',
      questionsObserved: 1,
      inspections: 1,
      decisions: 1,
      selections: 1,
      submissions: 1,
      transitions: 1,
      pauses: 0,
      failures: 0,
    });
  });

  it('rejects skipped and duplicate submission transitions', () => {
    const ledger = new RunLedger('run-2');
    const inspected = question();
    ledger.recordInspection(inspected);

    expect(() => ledger.recordSelection(inspected.contentFingerprint)).toThrow(/Invalid ledger/u);

    ledger.recordDecision(inspected.contentFingerprint);
    ledger.recordSelection(inspected.contentFingerprint);
    ledger.markSubmissionPending(inspected.contentFingerprint);
    ledger.markSubmissionVerified(inspected.contentFingerprint);

    expect(() => ledger.markSubmissionVerified(inspected.contentFingerprint)).toThrow(
      /Invalid ledger/u,
    );
    expect(() => ledger.recordDecision(inspected.contentFingerprint)).toThrow(/committed/u);
  });

  it('counts repeated inspections by content fingerprint while tracking the latest render', () => {
    const ledger = new RunLedger('run-3');
    const first = question('render-1');
    const second = question('render-2');

    ledger.recordInspection(first);
    expect(ledger.recordInspection(second)).toMatchObject({
      inspections: 2,
      latestRenderFingerprint: 'render-2',
    });
    expect(ledger.summary()).toMatchObject({ questionsObserved: 1, inspections: 2 });
  });

  it('allows a new guarded lifecycle after a verified repeated question', () => {
    const ledger = new RunLedger('run-repeat');
    const first = question('render-1');
    const second = question('render-2');

    ledger.recordInspection(first);
    ledger.recordDecision(first.contentFingerprint);
    ledger.recordSelection(first.contentFingerprint);
    ledger.markSubmissionPending(first.contentFingerprint);
    ledger.markSubmissionVerified(first.contentFingerprint);
    ledger.markTransitionVerified(first.contentFingerprint);

    expect(ledger.recordInspection(second).status).toBe('inspected');
    ledger.recordDecision(second.contentFingerprint);
    ledger.recordSelection(second.contentFingerprint);
    ledger.markSubmissionPending(second.contentFingerprint);
    ledger.markSubmissionVerified(second.contentFingerprint);
    ledger.markTransitionVerified(second.contentFingerprint);

    expect(ledger.summary()).toMatchObject({
      questionsObserved: 1,
      inspections: 2,
      decisions: 2,
      selections: 2,
      submissions: 2,
      transitions: 2,
    });
  });

  it('reports paused and failed terminal states', () => {
    const paused = new RunLedger('paused');
    paused.pauseRun();
    expect(paused.summary().finalStatus).toBe('paused');

    const failed = new RunLedger('failed');
    const inspected = question();
    failed.recordInspection(inspected);
    failed.recordFailure(inspected.contentFingerprint);
    expect(failed.summary()).toMatchObject({ finalStatus: 'failed', failures: 1 });
  });
});
