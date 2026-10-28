import type { ChoiceQuestion } from '../domain/types.js';
import type { ProviderQuestion } from './types.js';
import { providerQuestionSchema } from './schemas.js';

export function toProviderQuestion(question: ChoiceQuestion): ProviderQuestion {
  if (question.hasImages) {
    throw new Error('Image-dependent questions are not supported by the Phase 6 model boundary.');
  }

  return providerQuestionSchema.parse({
    questionType: question.questionType,
    prompt: question.prompt,
    options: question.options
      .filter((option) => !option.disabled)
      .map(({ id, text }) => ({ id, text })),
  });
}
