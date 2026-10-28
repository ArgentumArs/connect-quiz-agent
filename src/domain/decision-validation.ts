import type { AnswerDecision, DecisionQuestion } from './types.js';
import { answerDecisionSchema } from './schemas.js';

export class DecisionValidationError extends Error {
  public readonly reasons: readonly string[];

  public constructor(reasons: readonly string[]) {
    super(`Invalid answer decision: ${reasons.join('; ')}`);
    this.name = 'DecisionValidationError';
    this.reasons = reasons;
  }
}

export function validateAnswerDecision(
  question: DecisionQuestion,
  candidate: unknown,
): AnswerDecision {
  const parsed = answerDecisionSchema.safeParse(candidate);

  if (!parsed.success) {
    throw new DecisionValidationError(parsed.error.issues.map((issue) => issue.message));
  }

  const decision = parsed.data;
  const reasons: string[] = [];
  const selectedIds = new Set(decision.selectedOptionIds);
  const optionsById = new Map(question.options.map((option) => [option.id, option]));

  if (selectedIds.size !== decision.selectedOptionIds.length) {
    reasons.push('Selected option IDs must be unique');
  }

  for (const id of selectedIds) {
    const option = optionsById.get(id);
    if (option === undefined) {
      reasons.push(`Unknown option ID: ${id}`);
    } else if (option.disabled) {
      reasons.push(`Disabled option cannot be selected: ${id}`);
    }
  }

  if (question.questionType === 'single_choice' && selectedIds.size !== 1) {
    reasons.push('Single-choice questions require exactly one selected option');
  }

  if (question.questionType === 'multiple_selection' && selectedIds.size < 1) {
    reasons.push('Multiple-selection questions require at least one selected option');
  }

  if (reasons.length > 0) {
    throw new DecisionValidationError(reasons);
  }

  return decision;
}
