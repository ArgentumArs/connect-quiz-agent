import { access } from 'node:fs/promises';

import type { Browser, BrowserContext } from 'playwright';
import { chromium } from 'playwright';

import type { AppConfig } from '../config.js';
import { resolveProjectPath } from './session-metadata.js';

export async function launchConfiguredBrowser(
  config: AppConfig,
  headless: boolean = config.BROWSER_HEADLESS,
): Promise<Browser> {
  return chromium.launch({
    channel: config.BROWSER_CHANNEL,
    headless,
  });
}

export async function createAuthenticatedContext(
  browser: Browser,
  config: AppConfig,
): Promise<BrowserContext> {
  const storageStatePath = resolveProjectPath(config.AUTH_STATE_PATH);

  try {
    await access(storageStatePath);
  } catch {
    throw new Error(`Authentication state not found. Run "npm run auth" first.`);
  }

  const context = await browser.newContext({ storageState: storageStatePath });
  context.setDefaultTimeout(config.ACTION_TIMEOUT_MS);
  context.setDefaultNavigationTimeout(config.NAVIGATION_TIMEOUT_MS);
  return context;
}
