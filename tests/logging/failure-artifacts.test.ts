import { access, mkdir, mkdtemp, rm, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { pruneExpiredRuns } from '../../src/logging/failure-artifacts.js';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('pruneExpiredRuns', () => {
  it('removes only expired run directories under the configured artifacts root', async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), 'connect-retention-'));
    temporaryDirectories.push(projectRoot);
    const runsRoot = join(projectRoot, 'artifacts', 'runs');
    const oldRun = join(runsRoot, 'old-run');
    const freshRun = join(runsRoot, 'fresh-run');
    await mkdir(oldRun, { recursive: true });
    await mkdir(freshRun, { recursive: true });
    await utimes(
      oldRun,
      new Date('2026-09-01T00:00:00.000Z'),
      new Date('2026-09-01T00:00:00.000Z'),
    );
    await utimes(
      freshRun,
      new Date('2026-09-28T00:00:00.000Z'),
      new Date('2026-09-28T00:00:00.000Z'),
    );

    const removed = await pruneExpiredRuns(
      'artifacts',
      7,
      projectRoot,
      new Date('2026-09-29T00:00:00.000Z'),
    );

    expect(removed).toBe(1);
    await expect(access(oldRun)).rejects.toThrow();
    await expect(access(freshRun)).resolves.toBeUndefined();
  });

  it('is a no-op when the runs directory does not exist', async () => {
    const projectRoot = await mkdtemp(join(tmpdir(), 'connect-retention-'));
    temporaryDirectories.push(projectRoot);

    await expect(pruneExpiredRuns('artifacts', 7, projectRoot)).resolves.toBe(0);
  });
});
