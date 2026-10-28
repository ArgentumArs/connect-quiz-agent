import type { AnswerDecision, RunMode } from '../domain/types.js';

export type PolicyAction = 'display' | 'select' | 'confirm' | 'submit' | 'pause';

export type PolicyReason =
  | 'inspect_mode'
  | 'suggest_mode'
  | 'suggest_mode_review_required'
  | 'selection_allowed'
  | 'confirmation_required'
  | 'automatic_submission_allowed'
  | 'render_changed'
  | 'model_requested_review'
  | 'low_confidence'
  | 'automatic_mode_requires_high_confidence';

export interface PolicyResult {
  action: PolicyAction;
  reason: PolicyReason;
}

export interface PolicyInput {
  mode: RunMode;
  decision: AnswerDecision;
  renderFingerprintMatches: boolean;
}

export function evaluateRunPolicy(input: PolicyInput): PolicyResult {
  if (!input.renderFingerprintMatches) {
    return { action: 'pause', reason: 'render_changed' };
  }

  if (input.mode === 'suggest') {
    return {
      action: 'display',
      reason:
        input.decision.needsReview || input.decision.confidence === 'low'
          ? 'suggest_mode_review_required'
          : 'suggest_mode',
    };
  }

  if (input.decision.needsReview) {
    return { action: 'pause', reason: 'model_requested_review' };
  }

  if (input.decision.confidence === 'low') {
    return { action: 'pause', reason: 'low_confidence' };
  }

  switch (input.mode) {
    case 'inspect':
      return { action: 'display', reason: 'inspect_mode' };
    case 'select':
      return { action: 'select', reason: 'selection_allowed' };
    case 'confirm':
      return { action: 'confirm', reason: 'confirmation_required' };
    case 'auto':
      return input.decision.confidence === 'high'
        ? { action: 'submit', reason: 'automatic_submission_allowed' }
        : { action: 'pause', reason: 'automatic_mode_requires_high_confidence' };
  }
}
