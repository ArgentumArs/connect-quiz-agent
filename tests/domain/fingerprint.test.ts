import { describe, expect, it } from 'vitest';

import { createContentFingerprint, createRenderFingerprint } from '../../src/domain/fingerprint.js';
import { createChoiceQuestion } from '../../src/domain/question.js';
import type { ChoiceQuestionInput } from '../../src/domain/types.js';

const question: ChoiceQuestionInput = {
  questionType: 'single_choice',
  prompt: '  Which option?\n',
  options: [
    { id: 'A', text: ' First ', disabled: false },
    { id: 'B', text: 'Second', disabled: false },
  ],
  hasImages: false,
};

describe('question fingerprints', () => {
  it('keeps the content fingerprint stable when options are reordered', () => {
    const reordered: ChoiceQuestionInput = {
      ...question,
      options: [question.options[1]!, question.options[0]!],
    };

    expect(createContentFingerprint(reordered)).toBe(createContentFingerprint(question));
  });

  it('changes the render fingerprint when options are reordered', () => {
    const reordered: ChoiceQuestionInput = {
      ...question,
      options: [question.options[1]!, question.options[0]!],
    };

    expect(createRenderFingerprint(reordered)).not.toBe(createRenderFingerprint(question));
  });

  it('normalizes visible text when constructing a question', () => {
    const created = createChoiceQuestion(question);

    expect(created.prompt).toBe('Which option?');
    expect(created.options[0]?.text).toBe('First');
    expect(created.contentFingerprint).toMatch(/^sha256:[a-f0-9]{64}$/u);
  });

  it('rejects duplicate option IDs', () => {
    expect(() =>
      createChoiceQuestion({
        ...question,
        options: [
          { id: 'A', text: 'First', disabled: false },
          { id: 'A', text: 'Second', disabled: false },
        ],
      }),
    ).toThrow(/Duplicate option ID/u);
  });
});
