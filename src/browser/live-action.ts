import type { Browser, BrowserContext, Page } from 'playwright';

import type { AppConfig } from '../config.js';
import { ActionController } from '../controller/action-controller.js';
import type { RunMode } from '../domain/types.js';
import { AuditLogger } from '../logging/audit-logger.js';
import { FailureArtifactManager, pruneExpiredRuns } from '../logging/failure-artifacts.js';
import { RunLedger } from '../logging/run-ledger.js';
import type { AnswerRouter } from '../model/types.js';
import { createAuthenticatedContext, launchConfiguredBrowser } from './browser-factory.js';
import { ConnectPageAdapter } from './connect-page-adapter.js';
import { TerminalSuggestionIO } from './live-suggestion.js';
import {
  loadSessionMetadata,
  resolveTargetQuizUrl,
  restoreSessionStorage,
} from './live-inspection.js';

export async function runLiveAction(
  config: AppConfig,
  router: AnswerRouter,
  mode: Extract<RunMode, 'select' | 'confirm'>,
): Promise<void> {
  if (config.PRUNE_EXPIRED_ARTIFACTS) {
    await pruneExpiredRuns(config.ARTIFACTS_DIR, config.ARTIFACT_RETENTION_DAYS);
  }
  const logger = await AuditLogger.create({
    artifactsDirectory: config.ARTIFACTS_DIR,
    includeQuestionContent: config.LOG_QUESTION_CONTENT,
  });
  const ledger = new RunLedger(logger.runId);
  const io = new TerminalSuggestionIO();
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let page: Page | undefined;
  let artifacts: FailureArtifactManager | undefined;

  await logger.log('run_started', {
    mode,
    browserChannel: config.BROWSER_CHANNEL,
    routeId: router.routeId,
    runBudgetUsd: config.LIVE_RUN_BUDGET_USD,
  });

  try {
    const metadata = await loadSessionMetadata(config);
    browser = await launchConfiguredBrowser(config);
    context = await createAuthenticatedContext(browser, config);
    artifacts = new FailureArtifactManager({
      runDirectory: logger.runDirectory,
      captureScreenshot: config.CAPTURE_FAILURE_SCREENSHOTS,
      captureTrace: config.CAPTURE_FAILURE_TRACES,
    });
    await artifacts.start(context);
    await restoreSessionStorage(context, metadata);
    page = await context.newPage();
    await page.goto(resolveTargetQuizUrl(config.QUIZ_URL, metadata), {
      waitUntil: 'domcontentloaded',
    });

    await new ActionController({
      mode,
      page,
      adapter: new ConnectPageAdapter(),
      router,
      logger,
      ledger,
      io,
      runBudgetUsd: config.LIVE_RUN_BUDGET_USD,
      settleTimeoutMs: config.ACTION_TIMEOUT_MS,
    }).run();
    await artifacts.discardTrace(context);
    await logger.log('run_completed', ledger.summary());
    io.write(formatRunSummary(ledger.summary()));
  } catch (error) {
    ledger.recordFailure();
    const diagnosticCode = error instanceof Error ? error.name : 'unknown_error';
    await logger.log(
      'failure',
      { diagnosticCode, message: error instanceof Error ? error.message : 'Unknown error.' },
      'error',
    );
    if (context !== undefined && artifacts !== undefined) {
      const captured = await artifacts.capture(context, page, diagnosticCode).catch(() => ({}));
      if (Object.keys(captured).length > 0) {
        await logger.log('failure', { diagnosticCode, artifacts: captured }, 'warning');
      }
    }
    await logger.log('run_completed', ledger.summary(), 'error');
    throw error;
  } finally {
    io.close();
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

function formatRunSummary(summary: ReturnType<RunLedger['summary']>): string {
  return [
    `Run ID: ${summary.runId}`,
    `Run status: ${summary.finalStatus}`,
    `Questions observed: ${summary.questionsObserved}`,
    `Selections: ${summary.selections}`,
    `Submissions: ${summary.submissions}`,
    `Verified transitions: ${summary.transitions}`,
    `Failures: ${summary.failures}`,
  ].join('\n');
}
