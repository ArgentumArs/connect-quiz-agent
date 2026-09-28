import { describe, expect, it } from 'vitest';

import {
  DecisionValidationError,
  validateAnswerDecision,
} from '../../src/domain/decision-validation.js';
import { createChoiceQuestion } from '../../src/domain/question.js';

const singleChoice = createChoiceQuestion({
  questionType: 'single_choice',
  prompt: 'Choose one.',
  options: [
    { id: 'A', text: 'First', disabled: false },
    { id: 'B', text: 'Second', disabled: true },
  ],
  hasImages: false,
});

describe('validateAnswerDecision', () => {
  it('accepts a valid decision', () => {
    const decision = validateAnswerDecision(singleChoice, {
      selectedOptionIds: ['A'],
      confidence: 'high',
      needsReview: false,
    });

    expect(decision.selectedOptionIds).toEqual(['A']);
  });

  it.each([
    [['A', 'A'], 'unique'],
    [['missing'], 'Unknown option ID'],
    [['B'], 'Disabled option'],
    [['A', 'B'], 'exactly one'],
  ])('rejects invalid selected IDs %j', (selectedOptionIds, expectedMessage) => {
    expect(() =>
      validateAnswerDecision(singleChoice, {
        selectedOptionIds,
        confidence: 'high',
        needsReview: false,
      }),
    ).toThrow(expectedMessage);
  });

  it('returns a typed validation error', () => {
    expect(() => validateAnswerDecision(singleChoice, {})).toThrow(DecisionValidationError);
  });
});
