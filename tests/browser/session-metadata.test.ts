import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  createSessionMetadata,
  readSessionMetadata,
  writeSessionMetadata,
} from '../../src/browser/session-metadata.js';
import { redactUrl } from '../../src/browser/session-capture.js';

describe('session metadata', () => {
  let temporaryDirectory: string | undefined;

  afterEach(async () => {
    if (temporaryDirectory !== undefined) {
      await rm(temporaryDirectory, { recursive: true, force: true });
    }
  });

  it('stores and restores the authorized quiz origin', async () => {
    temporaryDirectory = await mkdtemp(join(tmpdir(), 'connect-quiz-agent-'));
    const path = join(temporaryDirectory, 'nested', 'session.json');
    const metadata = createSessionMetadata(
      'https://learning.example.test/static/awd/index.html?assignment=private',
      { launchToken: 'private-value' },
      new Date('2026-09-29T12:00:00.000Z'),
    );

    await writeSessionMetadata(path, metadata);

    await expect(readSessionMetadata(path)).resolves.toEqual(metadata);
    expect(metadata.authorizedOrigin).toBe('https://learning.example.test');
    expect(metadata.sessionStorage).toEqual({ launchToken: 'private-value' });
  });

  it('rejects a non-HTTPS captured URL', () => {
    expect(() => createSessionMetadata('http://learning.example.test/quiz', {})).toThrow(/HTTPS/u);
  });

  it('redacts query strings and fragments from displayed URLs', () => {
    expect(redactUrl('https://learning.example.test/quiz?id=secret#answer')).toBe(
      'https://learning.example.test/quiz',
    );
  });
});
