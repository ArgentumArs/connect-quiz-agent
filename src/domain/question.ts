import type { ChoiceQuestion, ChoiceQuestionInput } from './types.js';
import { createContentFingerprint, createRenderFingerprint } from './fingerprint.js';
import { normalizeWhitespace } from './normalization.js';
import { choiceQuestionInputSchema } from './schemas.js';

export function createChoiceQuestion(input: ChoiceQuestionInput): ChoiceQuestion {
  const parsed = choiceQuestionInputSchema.parse(input);
  const normalized: ChoiceQuestionInput = {
    ...parsed,
    prompt: normalizeWhitespace(parsed.prompt),
    options: parsed.options.map((option) => ({
      ...option,
      text: normalizeWhitespace(option.text),
    })),
  };

  return {
    kind: 'choice_question',
    ...normalized,
    contentFingerprint: createContentFingerprint(normalized),
    renderFingerprint: createRenderFingerprint(normalized),
  };
}
