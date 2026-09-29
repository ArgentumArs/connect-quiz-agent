import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createChoiceQuestion } from '../../src/domain/question.js';
import { AuditLogger, resolveArtifactsRoot } from '../../src/logging/audit-logger.js';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('AuditLogger', () => {
  it('writes structured JSONL while excluding question content by default', async () => {
    const projectRoot = await createTemporaryProject();
    const logger = await AuditLogger.create({
      artifactsDirectory: 'artifacts',
      includeQuestionContent: false,
      projectRoot,
      now: new Date('2026-09-29T12:34:56.000Z'),
      runId: 'run-test',
    });
    const question = createChoiceQuestion({
      questionType: 'single_choice',
      prompt: 'Private prompt learner@example.edu',
      options: [
        { id: 'A', text: 'Private answer A', disabled: false },
        { id: 'B', text: 'Private answer B', disabled: false },
      ],
      hasImages: false,
    });

    await logger.log('run_started', {
      authorization: 'Bearer private-token',
      safeMode: 'inspect',
    });
    await logger.log(
      'page_inspected',
      logger.pageInspectionData({ kind: 'choice_question', question }),
    );
    await logger.close();

    const contents = await readFile(logger.eventFilePath, 'utf8');
    const events = contents
      .trim()
      .split('\n')
      .map((line: string) => JSON.parse(line) as Record<string, unknown>);

    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ runId: 'run-test', type: 'run_started', severity: 'info' });
    expect(contents).toContain('[REDACTED]');
    expect(contents).not.toContain('private-token');
    expect(contents).not.toContain('Private prompt');
    expect(contents).not.toContain('Private answer');
    expect(contents).not.toContain('learner@example.edu');
  });

  it('includes question content only when explicitly enabled and still redacts identifiers', async () => {
    const projectRoot = await createTemporaryProject();
    const logger = await AuditLogger.create({
      artifactsDirectory: 'artifacts',
      includeQuestionContent: true,
      projectRoot,
      runId: 'content-test',
    });
    const question = createChoiceQuestion({
      questionType: 'single_choice',
      prompt: 'Contact learner@example.edu',
      options: [
        { id: 'A', text: 'Visible option', disabled: false },
        { id: 'B', text: 'Second visible option', disabled: false },
      ],
      hasImages: false,
    });

    await logger.log(
      'page_inspected',
      logger.pageInspectionData({ kind: 'choice_question', question }),
    );
    await logger.close();

    const contents = await readFile(logger.eventFilePath, 'utf8');
    expect(contents).toContain('Contact [REDACTED_EMAIL]');
    expect(contents).toContain('Visible option');
    expect(contents).not.toContain('learner@example.edu');
  });
});

describe('resolveArtifactsRoot', () => {
  it('accepts only a child of the project directory', () => {
    const projectRoot = join(tmpdir(), 'audit-project');
    expect(resolveArtifactsRoot('artifacts', projectRoot)).toBe(join(projectRoot, 'artifacts'));
    expect(() => resolveArtifactsRoot('.', projectRoot)).toThrow(/must be a child/u);
    expect(() => resolveArtifactsRoot('..', projectRoot)).toThrow(/must be a child/u);
  });
});

async function createTemporaryProject(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'connect-audit-'));
  temporaryDirectories.push(directory);
  return directory;
}
