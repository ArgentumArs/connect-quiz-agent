import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline/promises';

import type { BrowserContext, Page } from 'playwright';

import type { AppConfig } from '../config.js';
import type { PageState } from '../domain/types.js';
import { launchConfiguredBrowser } from './browser-factory.js';
import { ConnectPageAdapter } from './connect-page-adapter.js';
import {
  createSessionMetadata,
  resolveProjectPath,
  restrictFilePermissions,
  writeSessionMetadata,
} from './session-metadata.js';

interface InspectablePage {
  page: Page;
  state: PageState;
}

const capturableStates = new Set<PageState['kind']>([
  'choice_question',
  'feedback',
  'unsupported_question',
  'completion',
]);

export async function captureLoginSession(config: AppConfig): Promise<void> {
  const browser = await launchConfiguredBrowser(config, false);
  const context = await browser.newContext();
  context.setDefaultTimeout(config.ACTION_TIMEOUT_MS);
  context.setDefaultNavigationTimeout(config.NAVIGATION_TIMEOUT_MS);
  const page = await context.newPage();
  const terminal = createInterface({ input: process.stdin, output: process.stdout });

  try {
    if (config.LOGIN_START_URL !== '') {
      await page.goto(config.LOGIN_START_URL, { waitUntil: 'domcontentloaded' });
    }

    console.log('A controlled Chrome window is open.');
    console.log('Log in through your authorized learning portal and open the practice quiz.');
    console.log('Do not use a graded or unauthorized assessment.');
    console.log('The saved storage state may contain active session credentials.');

    while (true) {
      const answer = (
        await terminal.question('Press Enter when the quiz is visible, or type q to cancel: ')
      )
        .trim()
        .toLocaleLowerCase('en-US');

      if (answer === 'q') {
        console.log('Session capture cancelled; no authentication state was saved.');
        return;
      }

      const candidate = await findInspectablePage(context);
      if (candidate === undefined) {
        console.log(
          'No supported Connect quiz surface was detected yet. Check the browser and try again.',
        );
        continue;
      }

      if (candidate.state.kind === 'session_expired') {
        console.log(
          'The detected Connect page reports an expired session. Log in again and retry.',
        );
        continue;
      }

      const quizUrl = candidate.page.url();
      const sessionStorage = await candidate.page.evaluate(() =>
        Object.fromEntries(
          Array.from({ length: window.sessionStorage.length }, (_, index) => {
            const key = window.sessionStorage.key(index);
            return key === null ? undefined : [key, window.sessionStorage.getItem(key) ?? ''];
          }).filter((entry): entry is [string, string] => entry !== undefined),
        ),
      );
      const metadata = createSessionMetadata(quizUrl, sessionStorage);
      const storageStatePath = resolveProjectPath(config.AUTH_STATE_PATH);
      const metadataPath = resolveProjectPath(config.SESSION_METADATA_PATH);

      await mkdir(dirname(storageStatePath), { recursive: true });
      await context.storageState({ path: storageStatePath });
      await restrictFilePermissions(storageStatePath);
      await writeSessionMetadata(metadataPath, metadata);

      console.log(`Authentication state saved for ${redactUrl(quizUrl)}.`);
      console.log(
        'Keep the .auth directory private and delete it when the session is no longer needed.',
      );
      return;
    }
  } finally {
    terminal.close();
    await context.close();
    await browser.close();
  }
}

async function findInspectablePage(context: BrowserContext): Promise<InspectablePage | undefined> {
  const pages = [...context.pages()].reverse();

  for (const page of pages) {
    if (page.url() === 'about:blank') continue;
    const adapter = new ConnectPageAdapter();
    const state = await adapter.inspectPage(page, { settleTimeoutMs: 1_500 });
    if (capturableStates.has(state.kind) || state.kind === 'session_expired') {
      return { page, state };
    }
  }

  return undefined;
}

export function redactUrl(value: string): string {
  const url = new URL(value);
  return `${url.origin}${url.pathname}`;
}
