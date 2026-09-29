import { readdir, rm, stat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import type { BrowserContext, Page } from 'playwright';

import { resolveArtifactsRoot } from './audit-logger.js';

export interface FailureArtifactOptions {
  runDirectory: string;
  captureScreenshot: boolean;
  captureTrace: boolean;
}

export interface CapturedArtifacts {
  screenshotPath?: string;
  tracePath?: string;
}

export class FailureArtifactManager {
  private traceStarted = false;

  public constructor(private readonly options: FailureArtifactOptions) {}

  public async start(context: BrowserContext): Promise<void> {
    if (!this.options.captureTrace) return;
    await context.tracing.start({ screenshots: true, snapshots: true, sources: false });
    this.traceStarted = true;
  }

  public async capture(
    context: BrowserContext,
    page: Page | undefined,
    diagnosticCode: string,
  ): Promise<CapturedArtifacts> {
    const safeCode = diagnosticCode.replace(/[^a-z0-9_-]/giu, '_').slice(0, 80);
    const captured: CapturedArtifacts = {};

    if (this.options.captureScreenshot && page !== undefined && !page.isClosed()) {
      captured.screenshotPath = resolve(this.options.runDirectory, `failure_${safeCode}.png`);
      await page.screenshot({ path: captured.screenshotPath, fullPage: true });
    }

    if (this.traceStarted) {
      captured.tracePath = resolve(this.options.runDirectory, `failure_${safeCode}.trace.zip`);
      await context.tracing.stop({ path: captured.tracePath });
      this.traceStarted = false;
    }

    return captured;
  }

  public async discardTrace(context: BrowserContext): Promise<void> {
    if (!this.traceStarted) return;
    await context.tracing.stop();
    this.traceStarted = false;
  }
}

export async function pruneExpiredRuns(
  configuredArtifactsDirectory: string,
  retentionDays: number,
  projectRoot: string = process.cwd(),
  now: Date = new Date(),
): Promise<number> {
  const artifactsRoot = resolveArtifactsRoot(configuredArtifactsDirectory, projectRoot);
  const runsRoot = resolve(artifactsRoot, 'runs');
  const cutoff = now.getTime() - retentionDays * 24 * 60 * 60 * 1_000;
  let entries;

  try {
    entries = await readdir(runsRoot, { withFileTypes: true });
  } catch (error) {
    if (isMissingPathError(error)) return 0;
    throw error;
  }

  let removed = 0;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const target = resolve(runsRoot, entry.name);
    if (dirname(target) !== runsRoot) {
      throw new Error('Refusing to prune an artifact path outside the runs directory.');
    }
    const details = await stat(target);
    if (details.mtimeMs < cutoff) {
      await rm(target, { recursive: true, force: true });
      removed += 1;
    }
  }
  return removed;
}

function isMissingPathError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ENOENT'
  );
}
