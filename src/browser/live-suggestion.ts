import { createInterface, type Interface } from 'node:readline/promises';

import type { Browser, BrowserContext, Page } from 'playwright';

import type { AppConfig } from '../config.js';
import { SuggestionController, type SuggestionIO } from '../controller/suggestion-controller.js';
import { AuditLogger } from '../logging/audit-logger.js';
import { FailureArtifactManager, pruneExpiredRuns } from '../logging/failure-artifacts.js';
import { RunLedger } from '../logging/run-ledger.js';
import type { AnswerRouter } from '../model/types.js';
import { createAuthenticatedContext, launchConfiguredBrowser } from './browser-factory.js';
import { ConnectPageAdapter } from './connect-page-adapter.js';
import {
  loadSessionMetadata,
  resolveTargetQuizUrl,
  restoreSessionStorage,
} from './live-inspection.js';

export async function runLiveSuggestion(
  config: AppConfig,
  router: AnswerRouter,
  io: SuggestionIO = new TerminalSuggestionIO(),
): Promise<void> {
  if (config.PRUNE_EXPIRED_ARTIFACTS) {
    await pruneExpiredRuns(config.ARTIFACTS_DIR, config.ARTIFACT_RETENTION_DAYS);
  }

  const logger = await AuditLogger.create({
    artifactsDirectory: config.ARTIFACTS_DIR,
    includeQuestionContent: config.LOG_QUESTION_CONTENT,
  });
  const ledger = new RunLedger(logger.runId);
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let page: Page | undefined;
  let artifactManager: FailureArtifactManager | undefined;

  await logger.log('run_started', {
    mode: 'suggest',
    browserChannel: config.BROWSER_CHANNEL,
    routeId: router.routeId,
    runBudgetUsd: config.LIVE_RUN_BUDGET_USD,
    questionContentLogging: config.LOG_QUESTION_CONTENT,
  });

  try {
    const metadata = await loadSessionMetadata(config);
    const targetUrl = resolveTargetQuizUrl(config.QUIZ_URL, metadata);
    browser = await launchConfiguredBrowser(config);
    context = await createAuthenticatedContext(browser, config);
    artifactManager = new FailureArtifactManager({
      runDirectory: logger.runDirectory,
      captureScreenshot: config.CAPTURE_FAILURE_SCREENSHOTS,
      captureTrace: config.CAPTURE_FAILURE_TRACES,
    });
    await artifactManager.start(context);
    await restoreSessionStorage(context, metadata);
    page = await context.newPage();
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });

    const controller = new SuggestionController({
      page,
      adapter: new ConnectPageAdapter(),
      router,
      logger,
      ledger,
      io,
      maxQuestions: config.MAX_QUESTIONS_PER_RUN,
      runBudgetUsd: config.LIVE_RUN_BUDGET_USD,
      settleTimeoutMs: config.ACTION_TIMEOUT_MS,
    });
    await controller.run();
    await artifactManager.discardTrace(context);
    await logger.log('run_completed', ledger.summary());
    io.write(formatSuggestionRunSummary(ledger.summary()));
  } catch (error) {
    ledger.recordFailure();
    const diagnosticCode = error instanceof Error ? error.name : 'unknown_error';
    await logger.log(
      'failure',
      {
        diagnosticCode,
        message: error instanceof Error ? error.message : 'Unknown error.',
      },
      'error',
    );
    if (context !== undefined && artifactManager !== undefined) {
      try {
        const captured = await artifactManager.capture(context, page, diagnosticCode);
        if (Object.keys(captured).length > 0) {
          await logger.log('failure', { diagnosticCode, artifacts: captured }, 'warning');
        }
      } catch (artifactError) {
        await logger.log(
          'failure',
          {
            diagnosticCode: 'failure_artifact_capture_failed',
            message: artifactError instanceof Error ? artifactError.message : 'Unknown error.',
          },
          'warning',
        );
      }
    }
    await logger.log('run_completed', ledger.summary(), 'error');
    throw error;
  } finally {
    io.close?.();
    try {
      if (context !== undefined) await context.close();
    } finally {
      try {
        if (browser !== undefined) await browser.close();
      } finally {
        await logger.close();
      }
    }
  }
}

export class TerminalSuggestionIO implements SuggestionIO {
  private readonly terminal: Interface = createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  public write(message: string): void {
    console.log(message);
  }

  public async readCommand(prompt: string): Promise<string | null> {
    try {
      return await this.terminal.question(prompt);
    } catch {
      return null;
    }
  }

  public close(): void {
    this.terminal.close();
  }
}

function formatSuggestionRunSummary(summary: ReturnType<RunLedger['summary']>): string {
  return [
    `Run ID: ${summary.runId}`,
    `Run status: ${summary.finalStatus}`,
    `Questions observed: ${summary.questionsObserved}`,
    `Decisions: ${summary.decisions}`,
    `Failures: ${summary.failures}`,
  ].join('\n');
}
