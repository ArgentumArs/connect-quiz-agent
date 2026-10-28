import type { Browser, BrowserContext, Page } from 'playwright';

import type { AppConfig } from '../config.js';
import type { PageState } from '../domain/types.js';
import { AuditLogger } from '../logging/audit-logger.js';
import { FailureArtifactManager, pruneExpiredRuns } from '../logging/failure-artifacts.js';
import { RunLedger } from '../logging/run-ledger.js';
import { createAuthenticatedContext, launchConfiguredBrowser } from './browser-factory.js';
import { ConnectPageAdapter } from './connect-page-adapter.js';
import {
  readSessionMetadata,
  resolveProjectPath,
  type SessionMetadata,
} from './session-metadata.js';

export async function runLiveInspection(config: AppConfig): Promise<PageState> {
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
  let currentFingerprint: string | undefined;

  await logger.log('run_started', {
    mode: 'inspect',
    browserChannel: config.BROWSER_CHANNEL,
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

    const adapter = new ConnectPageAdapter();
    let state = await adapter.inspectPage(page, {
      settleTimeoutMs: config.ACTION_TIMEOUT_MS,
    });
    if (state.kind === 'blocking_dialog') {
      const dismissed = await adapter.dismissKnownInformationalDialog(page);
      if (dismissed) {
        await logger.log('informational_dialog_dismissed', { dialog: 'assignment_tips' });
        console.log('Dismissed informational dialog: Assignment Tips.');
        state = await adapter.inspectPage(page, {
          settleTimeoutMs: config.ACTION_TIMEOUT_MS,
        });
      }
    }

    if (state.kind === 'choice_question') {
      currentFingerprint = state.question.contentFingerprint;
      ledger.recordInspection(state.question);
    }

    await logger.log('page_inspected', logger.pageInspectionData(state));
    await applyTerminalState(state, ledger, logger);
    await artifactManager.discardTrace(context);
    await logger.log('run_completed', ledger.summary());

    console.log(formatInspectionSummary(state, config.LOG_QUESTION_CONTENT));
    console.log(formatRunSummary(ledger.summary()));
    return state;
  } catch (error) {
    ledger.recordFailure(currentFingerprint);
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

export async function loadSessionMetadata(config: AppConfig): Promise<SessionMetadata> {
  const metadataPath = resolveProjectPath(config.SESSION_METADATA_PATH);
  try {
    return await readSessionMetadata(metadataPath);
  } catch {
    throw new Error('Session metadata is missing or invalid. Run "npm run auth" first.');
  }
}

export async function restoreSessionStorage(
  context: BrowserContext,
  metadata: SessionMetadata,
): Promise<void> {
  await context.addInitScript(
    ({ authorizedOrigin, sessionStorage }) => {
      if (window.location.origin !== authorizedOrigin) return;
      for (const [key, value] of Object.entries(sessionStorage)) {
        window.sessionStorage.setItem(key, value);
      }
    },
    {
      authorizedOrigin: metadata.authorizedOrigin,
      sessionStorage: metadata.sessionStorage,
    },
  );
}

async function applyTerminalState(
  state: PageState,
  ledger: RunLedger,
  logger: AuditLogger,
): Promise<void> {
  switch (state.kind) {
    case 'session_expired':
    case 'unsupported_question':
    case 'blocking_dialog':
    case 'loading':
      ledger.pauseRun();
      await logger.log('run_paused', { reason: state.kind }, 'warning');
      break;
    case 'unexpected':
      ledger.recordFailure();
      await logger.log('failure', { diagnosticCode: state.diagnosticCode }, 'error');
      break;
    default:
      ledger.complete();
  }
}

function formatRunSummary(summary: ReturnType<RunLedger['summary']>): string {
  return [
    `Run ID: ${summary.runId}`,
    `Run status: ${summary.finalStatus}`,
    `Questions observed: ${summary.questionsObserved}`,
    `Failures: ${summary.failures}`,
  ].join('\n');
}

export function resolveTargetQuizUrl(configuredUrl: string, metadata: SessionMetadata): string {
  const target = new URL(configuredUrl === '' ? metadata.quizUrl : configuredUrl);

  if (target.protocol !== 'https:') {
    throw new Error('Quiz URL must use HTTPS.');
  }
  if (target.origin !== metadata.authorizedOrigin) {
    throw new Error('Configured quiz URL does not match the captured authorized origin.');
  }

  return target.href;
}

export function formatInspectionSummary(state: PageState, includeQuestionContent: boolean): string {
  const lines = [`Page state: ${state.kind}`];

  switch (state.kind) {
    case 'choice_question':
      lines.push(`Question type: ${state.question.questionType}`);
      lines.push(`Options: ${state.question.options.length}`);
      lines.push(`Contains rich media: ${state.question.hasImages ? 'yes' : 'no'}`);
      lines.push(`Content fingerprint: ${state.question.contentFingerprint}`);
      lines.push(`Render fingerprint: ${state.question.renderFingerprint}`);
      if (includeQuestionContent) {
        lines.push(`Prompt: ${state.question.prompt}`);
        for (const option of state.question.options) {
          lines.push(`${option.id}: ${option.text}${option.disabled ? ' [disabled]' : ''}`);
        }
      } else {
        lines.push('Question content: hidden (set LOG_QUESTION_CONTENT=true to display)');
      }
      break;
    case 'session_expired':
      lines.push('Action required: reopen the assignment through the learning portal.');
      break;
    case 'feedback':
      lines.push(`Result: ${state.result}`);
      break;
    case 'unsupported_question':
      lines.push(`Detected type: ${state.detectedType}`);
      lines.push(`Reason: ${state.reason}`);
      break;
    case 'blocking_dialog':
      lines.push(`Dialog: ${state.description}`);
      lines.push('Action required: review the blocking dialog manually.');
      break;
    case 'unexpected':
      lines.push(`Diagnostic code: ${state.diagnosticCode}`);
      break;
    case 'loading':
      lines.push('The page did not settle before the inspection timeout.');
      break;
    case 'completion':
      lines.push('The quiz appears complete.');
      break;
  }

  lines.push('No answer, confidence, or navigation controls were clicked.');
  return lines.join('\n');
}
