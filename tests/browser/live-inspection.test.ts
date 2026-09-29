import { describe, expect, it } from 'vitest';

import {
  formatInspectionSummary,
  resolveTargetQuizUrl,
} from '../../src/browser/live-inspection.js';
import { createChoiceQuestion } from '../../src/domain/question.js';
import type { SessionMetadata } from '../../src/browser/session-metadata.js';

const metadata: SessionMetadata = {
  schemaVersion: 2,
  capturedAt: '2026-09-29T12:00:00.000Z',
  quizUrl: 'https://learning.example.test/static/awd/index.html?assignment=private',
  authorizedOrigin: 'https://learning.example.test',
  sessionStorage: { launchToken: 'private-value' },
};

describe('resolveTargetQuizUrl', () => {
  it('uses the captured quiz URL when no override is configured', () => {
    expect(resolveTargetQuizUrl('', metadata)).toBe(metadata.quizUrl);
  });

  it('allows another HTTPS path on the captured origin', () => {
    expect(resolveTargetQuizUrl('https://learning.example.test/quiz/two', metadata)).toBe(
      'https://learning.example.test/quiz/two',
    );
  });

  it('rejects navigation to a different origin', () => {
    expect(() => resolveTargetQuizUrl('https://example.org/quiz', metadata)).toThrow(
      /authorized origin/u,
    );
  });
});

describe('formatInspectionSummary', () => {
  const question = createChoiceQuestion({
    questionType: 'single_choice',
    prompt: 'Sensitive prompt text',
    options: [
      { id: 'A', text: 'Sensitive first option', disabled: false },
      { id: 'B', text: 'Sensitive second option', disabled: false },
    ],
    hasImages: false,
  });

  it('redacts question content by default', () => {
    const summary = formatInspectionSummary({ kind: 'choice_question', question }, false);

    expect(summary).not.toContain('Sensitive prompt text');
    expect(summary).not.toContain('Sensitive first option');
    expect(summary).toContain('Question content: hidden');
    expect(summary).toContain('No answer, confidence, or navigation controls were clicked.');
  });

  it('includes question content only when explicitly enabled', () => {
    const summary = formatInspectionSummary({ kind: 'choice_question', question }, true);

    expect(summary).toContain('Prompt: Sensitive prompt text');
    expect(summary).toContain('A: Sensitive first option');
  });
});
