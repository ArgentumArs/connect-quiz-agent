import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { Browser, Page } from 'playwright';
import { chromium } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConnectPageAdapter } from '../../src/browser/connect-page-adapter.js';
import {
  ActionController,
  type ActionAuditLogger,
} from '../../src/controller/action-controller.js';
import type { SuggestionIO } from '../../src/controller/suggestion-controller.js';
import type { PageState } from '../../src/domain/types.js';
import { RunLedger } from '../../src/logging/run-ledger.js';
import type {
  AnswerRouter,
  ProviderQuestion,
  ProviderResult,
  RoutedAnswer,
} from '../../src/model/types.js';

const fixtureDirectory = new URL('../fixtures/', import.meta.url);

describe('ActionController', () => {
  let browser: Browser | undefined;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
  });
  beforeEach(async () => {
    if (browser === undefined) throw new Error('Offline test browser did not start.');
    page = await browser.newPage();
  });
  afterEach(async () => page.close());
  afterAll(async () => browser?.close());

  it('select mode checks the validated option without submitting', async () => {
    await page.setContent(await fixture('single-choice-unanswered.html'));
    const harness = createHarness(page, 'select', routed(['B']), ['quit']);

    await harness.controller.run();

    expect(await page.locator('input.form-check-input:checked').count()).toBe(1);
    expect(await page.locator('input.form-check-input').nth(1).isChecked()).toBe(true);
    expect(await page.locator('awd-navigation-bar button[data-test-clicked=yes]').count()).toBe(0);
    expect(harness.ledger.summary()).toMatchObject({
      finalStatus: 'completed',
      selections: 1,
      submissions: 0,
    });
  });

  it('select mode maps duplicate labels by ID and can clear checkboxes', async () => {
    await page.setContent(await fixture('multiple-select-unanswered.html'));
    const harness = createHarness(page, 'select', routed(['B', 'C']), ['clear', 'quit']);

    await harness.controller.run();

    expect(await page.locator('input:checked').count()).toBe(0);
    expect(harness.logger.events.map(({ type }) => type)).toContain('selection_cleared');
  });

  it('pauses before selection when option order changes during the model request', async () => {
    await page.setContent(await fixture('single-choice-unanswered.html'));
    const router = fakeRouter(async () => {
      await page.locator('.choice-row').evaluateAll((rows) => {
        rows[0]!.parentElement!.append(rows[0]!);
      });
      return routed(['B']);
    });
    const harness = createHarness(page, 'select', routed(['B']), [], router);

    await harness.controller.run();

    expect(await page.locator('input:checked').count()).toBe(0);
    expect(harness.ledger.summary().finalStatus).toBe('paused');
  });

  it('confirm mode requires the exact submit command', async () => {
    await page.setContent(await fixture('single-choice-unanswered.html'));
    await enableConfidenceBehavior(page);
    const harness = createHarness(page, 'confirm', routed(['B']), ['cancel']);

    await harness.controller.run();

    expect(await page.locator('awd-navigation-bar button[data-test-clicked=yes]').count()).toBe(0);
    expect(harness.logger.events.map(({ type }) => type)).toContain('submission_cancelled');
    expect(harness.ledger.summary().submissions).toBe(0);
  });

  it('confirm mode clicks confidence once and verifies feedback transition', async () => {
    await page.setContent(await fixture('single-choice-unanswered.html'));
    await enableConfidenceBehavior(page);
    const harness = createHarness(page, 'confirm', routed(['B']), ['submit']);

    await harness.controller.run();

    expect(harness.logger.events.map(({ type }) => type)).toContain('submission_verified');
    expect(harness.ledger.summary()).toMatchObject({
      finalStatus: 'completed',
      selections: 1,
      submissions: 1,
      transitions: 1,
    });
    expect(harness.io.output.join('\n')).toContain('Submission verified by feedback');
  });

  it('waits for delayed feedback without clicking confidence again', async () => {
    await page.setContent(await fixture('single-choice-unanswered.html'));
    await enableConfidenceBehavior(page, 'delayed_feedback');
    const harness = createHarness(
      page,
      'confirm',
      routed(['B']),
      ['submit'],
      undefined,
      undefined,
      5_000,
    );

    await harness.controller.run();

    expect(
      await page.evaluate(
        () => (window as unknown as { confidenceClicks: number }).confidenceClicks,
      ),
    ).toBe(1);
    expect(harness.ledger.summary()).toMatchObject({ submissions: 1, transitions: 1 });
  });

  it.each(['unchanged', 'session_expired', 'blocking_dialog'] as const)(
    'stops ambiguously after one click when transition is %s',
    async (behavior) => {
      await page.setContent(await fixture('single-choice-unanswered.html'));
      await enableConfidenceBehavior(page, behavior);
      const harness = createHarness(page, 'confirm', routed(['B']), ['submit']);

      await harness.controller.run();

      expect(
        await page.evaluate(
          () => (window as unknown as { confidenceClicks: number }).confidenceClicks,
        ),
      ).toBe(1);
      expect(harness.ledger.summary()).toMatchObject({
        finalStatus: 'paused',
        submissions: 0,
        transitions: 0,
      });
      expect(harness.io.output.join('\n')).toContain('will not be clicked again');
    },
  );

  it('stops without retry when the browser closes immediately after submission', async () => {
    await page.setContent(await fixture('single-choice-unanswered.html'));
    await enableConfidenceBehavior(page, 'unchanged');
    const harness = createHarness(
      page,
      'confirm',
      routed(['B']),
      ['submit'],
      fakeRouter(() => routed(['B'])),
      new ClosingAdapter(),
    );

    await harness.controller.run();

    expect(harness.ledger.summary()).toMatchObject({
      finalStatus: 'paused',
      submissions: 0,
      transitions: 0,
    });
    expect(harness.io.output.join('\n')).toContain('will not be clicked again');
  });

  it('does not select or submit low-confidence review decisions', async () => {
    await page.setContent(await fixture('single-choice-unanswered.html'));
    const harness = createHarness(
      page,
      'confirm',
      routed(['B'], { confidence: 'low', needsReview: true }),
      [],
    );

    await harness.controller.run();

    expect(await page.locator('input:checked').count()).toBe(0);
    expect(harness.ledger.summary()).toMatchObject({ finalStatus: 'paused', selections: 0 });
  });
});

function createHarness(
  page: Page,
  mode: 'select' | 'confirm',
  answer: RoutedAnswer,
  commands: string[],
  router: FakeRouter = fakeRouter(() => answer),
  adapter: ConnectPageAdapter = new ConnectPageAdapter(),
  settleTimeoutMs = 1_000,
) {
  const io = new FakeIO(commands);
  const logger = new FakeLogger();
  const ledger = new RunLedger('action-test');
  return {
    io,
    logger,
    ledger,
    controller: new ActionController({
      mode,
      page,
      adapter,
      router,
      logger,
      ledger,
      io,
      runBudgetUsd: 0.1,
      settleTimeoutMs,
    }),
  };
}

class ClosingAdapter extends ConnectPageAdapter {
  public override async submitConfidence(
    page: Page,
    expectedRenderFingerprint: string,
    confidence: 'high' | 'medium' | 'low',
  ): Promise<void> {
    await super.submitConfidence(page, expectedRenderFingerprint, confidence);
    await page.close();
  }
}

type FakeRouter = AnswerRouter & {
  answer: ReturnType<typeof vi.fn<(question: ProviderQuestion) => Promise<RoutedAnswer>>>;
};

function fakeRouter(
  decide: (question: ProviderQuestion) => RoutedAnswer | Promise<RoutedAnswer>,
): FakeRouter {
  return {
    routeId: 'mock-route',
    budgetProvider: 'mock',
    answer: vi.fn(async (question) => decide(question)),
    estimateMaximumCost: () => 0,
  };
}

function routed(
  selectedOptionIds: string[],
  overrides: { confidence?: 'high' | 'medium' | 'low'; needsReview?: boolean } = {},
): RoutedAnswer {
  const primary: ProviderResult = {
    decision: {
      selectedOptionIds,
      confidence: overrides.confidence ?? 'high',
      needsReview: overrides.needsReview ?? false,
    },
    provider: 'mock',
    model: 'mock-answer-v1',
    pricingTier: 'free',
    usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, reasoningTokens: 0 },
    latencyMs: 1,
    estimatedCostUsd: 0,
    attempts: 1,
  };
  return {
    decision: primary.decision,
    primary,
    escalation: null,
    escalated: false,
    disagreement: false,
    totalCostUsd: 0,
  };
}

class FakeIO implements SuggestionIO {
  public readonly output: string[] = [];
  public constructor(private readonly commands: string[]) {}
  public write(message: string): void {
    this.output.push(message);
  }
  public readCommand(): Promise<string | null> {
    return Promise.resolve(this.commands.shift() ?? null);
  }
}

class FakeLogger implements ActionAuditLogger {
  public readonly events: Array<{ type: string; data: unknown }> = [];
  public log(type: Parameters<ActionAuditLogger['log']>[0], data: unknown = {}): Promise<void> {
    this.events.push({ type, data });
    return Promise.resolve();
  }
  public pageInspectionData(state: PageState): unknown {
    return { kind: state.kind };
  }
}

async function fixture(name: string): Promise<string> {
  return readFile(fileURLToPath(new URL(name, fixtureDirectory)), 'utf8');
}

async function enableConfidenceBehavior(
  page: Page,
  behavior:
    | 'feedback'
    | 'delayed_feedback'
    | 'unchanged'
    | 'session_expired'
    | 'blocking_dialog' = 'feedback',
): Promise<void> {
  await page.locator('input.form-check-input').evaluateAll((inputs) => {
    for (const input of inputs) {
      input.addEventListener('change', () => {
        for (const button of document.querySelectorAll<HTMLButtonElement>(
          'awd-navigation-bar button',
        )) {
          button.disabled = false;
        }
      });
    }
  });
  await page.locator('awd-navigation-bar button').evaluateAll((buttons, selectedBehavior) => {
    (window as unknown as { confidenceClicks: number }).confidenceClicks = 0;
    for (const button of buttons) {
      button.addEventListener('click', () => {
        (window as unknown as { confidenceClicks: number }).confidenceClicks += 1;
        button.setAttribute('data-test-clicked', 'yes');
        if (selectedBehavior === 'unchanged') return;
        const update = () => {
          if (selectedBehavior === 'session_expired') {
            document.querySelector('.main__probe')!.innerHTML =
              '<div class="modal-dialog"><awd-error-modal><div id="error-modal-body"><div class="alert-error">Expired</div></div></awd-error-modal></div>';
            return;
          }
          if (selectedBehavior === 'blocking_dialog') {
            document.querySelector('.main__probe')!.innerHTML =
              '<div class="modal-dialog"><p>Unknown interruption</p></div>';
            return;
          }
          document.querySelector('.main__probe')!.innerHTML =
            '<h2 class="probe-header"><span class="awd-probe-correctness correct">correct</span></h2>';
        };
        if (selectedBehavior === 'delayed_feedback') window.setTimeout(update, 150);
        else update();
      });
    }
  }, behavior);
}
