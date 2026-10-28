import { describe, expect, it } from 'vitest';

import {
  mapCorrectAnswerTexts,
  parseCaptureDatasetArgument,
} from '../../src/evaluation/capture.js';

const question = {
  questionType: 'multiple_selection' as const,
  options: [
    { id: 'A', text: 'First option', disabled: false },
    { id: 'B', text: 'Second option', disabled: false },
    { id: 'C', text: 'Third option', disabled: false },
  ],
};

describe('evaluation capture', () => {
  it('maps revealed labels back to stable snapshot IDs without depending on order', () => {
    expect(mapCorrectAnswerTexts(question, [' third  option ', 'FIRST OPTION'])).toEqual([
      'C',
      'A',
    ]);
  });

  it('rejects ambiguous duplicate labels', () => {
    expect(() =>
      mapCorrectAnswerTexts(
        {
          ...question,
          options: [...question.options, { id: 'D', text: 'First option', disabled: false }],
        },
        ['First option'],
      ),
    ).toThrow(/uniquely/iu);
  });

  it('uses the ignored approved dataset path by default', () => {
    expect(parseCaptureDatasetArgument([])).toBe('evaluation/datasets/approved-v1.jsonl');
    expect(parseCaptureDatasetArgument(['--dataset=evaluation/datasets/set-2.jsonl'])).toBe(
      'evaluation/datasets/set-2.jsonl',
    );
  });
});
