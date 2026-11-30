#!/usr/bin/env node

import { captureLoginSession } from './browser/session-capture.js';
import { runLiveInspection } from './browser/live-inspection.js';
import { runLiveSuggestion } from './browser/live-suggestion.js';
import { runLiveAction } from './browser/live-action.js';
import { runLiveAutomatic } from './browser/live-auto.js';
import { loadConfig } from './config.js';
import { parseEvaluationArguments, runEvaluationCommand } from './evaluation/command.js';
import { parseCaptureDatasetArgument, runEvaluationCapture } from './evaluation/capture.js';
import { loadApprovedModelPolicy } from './model/approved-policy.js';
import { createApprovedAnswerRouter } from './model/factory.js';

async function main(): Promise<void> {
  const command = process.argv[2] ?? 'config-check';

  switch (command) {
    case 'auth': {
      const config = loadConfig(process.env);
      await captureLoginSession(config);
      return;
    }
    case 'inspect': {
      const config = loadConfig({ ...process.env, RUN_MODE: 'inspect' });
      await runLiveInspection(config);
      return;
    }
    case 'suggest': {
      const config = loadConfig({ ...process.env, RUN_MODE: 'suggest' });
      const policy = await loadApprovedModelPolicy(config.MODEL_RELEASE_REPORT_PATH);
      const router = createApprovedAnswerRouter(config, policy);
      await runLiveSuggestion(config, router);
      return;
    }
    case 'select':
    case 'confirm': {
      const config = loadConfig({ ...process.env, RUN_MODE: command });
      const policy = await loadApprovedModelPolicy(config.MODEL_RELEASE_REPORT_PATH);
      const router = createApprovedAnswerRouter(config, policy);
      await runLiveAction(config, router, command);
      return;
    }
    case 'auto': {
      const config = loadConfig({ ...process.env, RUN_MODE: 'auto' });
      const policy = await loadApprovedModelPolicy(config.MODEL_RELEASE_REPORT_PATH);
      const router = createApprovedAnswerRouter(config, policy);
      await runLiveAutomatic(config, router);
      return;
    }
    case 'eval': {
      const config = loadConfig(process.env);
      const options = parseEvaluationArguments(process.argv.slice(3));
      await runEvaluationCommand(config, process.env, options);
      return;
    }
    case 'eval-capture': {
      const config = loadConfig({ ...process.env, RUN_MODE: 'inspect' });
      const datasetPath = parseCaptureDatasetArgument(process.argv.slice(3));
      await runEvaluationCapture(config, datasetPath);
      return;
    }
    case 'config-check': {
      const config = loadConfig(process.env);
      console.log(`Configuration valid. Safe run mode: ${config.RUN_MODE}.`);
      console.log(`Browser channel: ${config.BROWSER_CHANNEL}.`);
      console.log('No browser was launched and no page actions were performed.');
      return;
    }
    default:
      throw new Error(
        `Unknown command: ${command}. Use auth, inspect, suggest, select, confirm, auto, eval, eval-capture, or config-check.`,
      );
  }
}

try {
  await main();
} catch (error) {
  const message = error instanceof Error ? error.message : 'Unknown application error.';
  console.error(`Connect Quiz Agent stopped: ${message}`);
  process.exitCode = 1;
}
