import { createHash } from 'node:crypto';

import type { ChoiceQuestionInput } from './types.js';
import { normalizeForFingerprint } from './normalization.js';

function hashPayload(payload: unknown): string {
  const encoded = JSON.stringify(payload);
  return `sha256:${createHash('sha256').update(encoded).digest('hex')}`;
}

export function createContentFingerprint(question: ChoiceQuestionInput): string {
  return hashPayload({
    questionType: question.questionType,
    prompt: normalizeForFingerprint(question.prompt),
    options: question.options.map((option) => normalizeForFingerprint(option.text)).sort(),
    hasImages: question.hasImages,
  });
}

export function createRenderFingerprint(question: ChoiceQuestionInput): string {
  return hashPayload({
    questionType: question.questionType,
    prompt: normalizeForFingerprint(question.prompt),
    options: question.options.map((option) => ({
      id: option.id,
      text: normalizeForFingerprint(option.text),
      disabled: option.disabled,
    })),
    hasImages: question.hasImages,
  });
}
