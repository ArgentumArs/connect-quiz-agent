import { captureLoginSession } from './browser/session-capture.js';
import { runLiveInspection } from './browser/live-inspection.js';
import { loadConfig } from './config.js';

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
    case 'config-check': {
      const config = loadConfig(process.env);
      console.log(`Configuration valid. Safe run mode: ${config.RUN_MODE}.`);
      console.log(`Browser channel: ${config.BROWSER_CHANNEL}.`);
      console.log('No browser was launched and no page actions were performed.');
      return;
    }
    default:
      throw new Error(`Unknown command: ${command}. Use auth, inspect, or config-check.`);
  }
}

try {
  await main();
} catch (error) {
  const message = error instanceof Error ? error.message : 'Unknown application error.';
  console.error(`Connect Quiz Agent stopped: ${message}`);
  process.exitCode = 1;
}
