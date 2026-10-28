import { createInterface, type Interface } from 'node:readline/promises';

import type { Browser, BrowserContext, Page } from 'playwright';

import type { AppConfig } from '../config.js';
import { AutoController, type AutoIO } from '../controller/auto-controller.js';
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

export async function runLiveAutomatic(config: AppConfig, router: AnswerRouter): Promise<void> {
  if (!config.ALLOW_SANDBOX_SUBMISSION || config.RUN_MODE !== 'auto') {
    throw new Error('Automatic mode requires explicit sandbox submission authorization.');
  }
  if (config.PRUNE_EXPIRED_ARTIFACTS) {
    await pruneExpiredRuns(config.ARTIFACTS_DIR, config.ARTIFACT_RETENTION_DAYS);
  }

  const metadata = await loadSessionMetadata(config);
  const targetUrl = resolveTargetQuizUrl(config.QUIZ_URL, metadata);
  if (new URL(targetUrl).pathname !== new URL(metadata.quizUrl).pathname) {
    throw new Error('Automatic mode target path must match the captured authorized quiz path.');
  }
  const io = new TerminalAutoIO();
  const logger = await AuditLogger.create({
    artifactsDirectory: config.ARTIFACTS_DIR,
    includeQuestionContent: config.LOG_QUESTION_CONTENT,
  });
  const ledger = new RunLedger(logger.runId);
  let browser: Browser | undefined;
  let context: BrowserContext | undefined;
  let page: Page | undefined;
  let artifacts: FailureArtifactManager | undefined;

  await logger.log('run_started', {
    mode: 'auto',
    browserChannel: config.BROWSER_CHANNEL,
    routeId: router.routeId,
    target: redactTarget(targetUrl),
    maxQuestions: config.AUTO_MAX_QUESTIONS_PER_RUN,
    maxActions: config.AUTO_MAX_ACTIONS_PER_RUN,
    runBudgetUsd: config.LIVE_RUN_BUDGET_USD,
  });

  try {
    const approved = await io.confirmStart(
      [
        'AUTOMATIC SANDBOX MODE',
        `Target: ${redactTarget(targetUrl)}`,
        `Maximum submissions: ${config.AUTO_MAX_QUESTIONS_PER_RUN}`,
        `Maximum browser actions: ${config.AUTO_MAX_ACTIONS_PER_RUN}`,
        `Maximum model cost: $${config.LIVE_RUN_BUDGET_USD.toFixed(2)}`,
        'Only an authorized practice assignment may be used.',
        'Type AUTO to begin, or anything else to cancel: ',
      ].join('\n'),
    );
    if (!approved) {
      ledger.complete();
      io.write('Automatic run cancelled before opening the assignment.');
      await logger.log('run_completed', ledger.summary());
      return;
    }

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
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded' });

    await new AutoController({
      page,
      adapter: new ConnectPageAdapter(),
      router,
      logger,
      ledger,
      io,
      runBudgetUsd: config.LIVE_RUN_BUDGET_USD,
      settleTimeoutMs: config.ACTION_TIMEOUT_MS,
      maxQuestions: config.AUTO_MAX_QUESTIONS_PER_RUN,
      maxActions: config.AUTO_MAX_ACTIONS_PER_RUN,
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

export class TerminalAutoIO implements AutoIO {
  private readonly terminal: Interface = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  private stopped = false;

  public async confirmStart(prompt: string): Promise<boolean> {
    const response = (await this.terminal.question(prompt)).trim();
    if (response !== 'AUTO') return false;
    this.terminal.on('line', (line: string) => {
      if (line.trim().toLocaleLowerCase('en-US') === 'stop') this.stopped = true;
    });
    this.write('Automatic run started. Type stop and press Enter for an emergency stop.');
    return true;
  }

  public write(message: string): void {
    console.log(message);
  }

  public stopRequested(): boolean {
    return this.stopped;
  }

  public async waitForManualResume(prompt: string): Promise<'resume' | 'stop'> {
    while (true) {
      let response: string;
      try {
        response = (await this.terminal.question(prompt)).trim().toLocaleLowerCase('en-US');
      } catch {
        this.stopped = true;
        return 'stop';
      }
      if (response === 'resume') return 'resume';
      if (response === 'stop') {
        this.stopped = true;
        return 'stop';
      }
      this.write('Enter resume after manually advancing, or stop to end the run.');
    }
  }

  public close(): void {
    this.terminal.close();
  }
}

function redactTarget(value: string): string {
  const url = new URL(value);
  return `${url.origin}${url.pathname}`;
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
