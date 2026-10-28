import { describe, expect, it } from 'vitest';

import type { AnswerDecision, RunMode } from '../../src/domain/types.js';
import { evaluateRunPolicy } from '../../src/policy/run-policy.js';

const highConfidence: AnswerDecision = {
  selectedOptionIds: ['A'],
  confidence: 'high',
  needsReview: false,
};

describe('evaluateRunPolicy', () => {
  it.each<[RunMode, string]>([
    ['inspect', 'display'],
    ['suggest', 'display'],
    ['select', 'select'],
    ['confirm', 'confirm'],
    ['auto', 'submit'],
  ])('maps %s mode to %s for a safe decision', (mode, action) => {
    expect(
      evaluateRunPolicy({ mode, decision: highConfidence, renderFingerprintMatches: true }),
    ).toMatchObject({ action });
  });

  it('pauses when the render changed', () => {
    expect(
      evaluateRunPolicy({
        mode: 'auto',
        decision: highConfidence,
        renderFingerprintMatches: false,
      }),
    ).toEqual({ action: 'pause', reason: 'render_changed' });
  });

  it('pauses when review is requested', () => {
    expect(
      evaluateRunPolicy({
        mode: 'confirm',
        decision: { ...highConfidence, needsReview: true },
        renderFingerprintMatches: true,
      }),
    ).toMatchObject({ action: 'pause' });
  });

  it('requires high confidence for automatic submission', () => {
    expect(
      evaluateRunPolicy({
        mode: 'auto',
        decision: { ...highConfidence, confidence: 'medium' },
        renderFingerprintMatches: true,
      }),
    ).toEqual({ action: 'pause', reason: 'automatic_mode_requires_high_confidence' });
  });

  it('displays a tentative suggestion with review status in suggest mode', () => {
    expect(
      evaluateRunPolicy({
        mode: 'suggest',
        decision: { ...highConfidence, confidence: 'low', needsReview: true },
        renderFingerprintMatches: true,
      }),
    ).toEqual({ action: 'display', reason: 'suggest_mode_review_required' });
  });
});
