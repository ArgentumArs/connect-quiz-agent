import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { Browser, Page } from 'playwright';
import { chromium } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConnectPageAdapter } from '../../src/browser/connect-page-adapter.js';
import {
  SuggestionController,
  type SuggestionAuditLogger,
  type SuggestionIO,
} from '../../src/controller/suggestion-controller.js';
import type { PageState } from '../../src/domain/types.js';
import { RunLedger } from '../../src/logging/run-ledger.js';
import type {
  AnswerRouter,
  ProviderQuestion,
  ProviderResult,
  RoutedAnswer,
} from '../../src/model/types.js';

const fixtureDirectory = new URL('../fixtures/', import.meta.url);

describe('SuggestionController', () => {
  let browser: Browser | undefined;
  let page: Page;

  beforeAll(async () => {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
  });

  beforeEach(async () => {
    if (browser === undefined) throw new Error('Offline test browser did not start.');
    page = await browser.newPage();
  });

  afterEach(async () => {
    await page.close();
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('displays a validated suggestion and leaves every answer control untouched', async () => {
    await page.setContent(await fixture('single-choice-unanswered.html'));
    await page.locator('input, button').evaluateAll((elements) => {
      for (const element of elements) {
        element.addEventListener('click', () => element.setAttribute('data-test-clicked', 'yes'));
      }
    });
    const router = fakeRouter(() => routed(['B']));
    const harness = createHarness(page, router, ['quit']);

    await harness.controller.run();

    expect(router.answer.mock.calls).toHaveLength(1);
    expect(router.answer.mock.calls[0]?.[0]).toMatchObject({
      questionType: 'single_choice',
      options: [
        { id: 'A', text: 'Alpha' },
        { id: 'B', text: 'Beta' },
      ],
    });
    expect(harness.io.output.join('\n')).toContain('B — Beta');
    expect(await page.locator('input:checked').count()).toBe(0);
    expect(
      await page
        .locator('input, button')
        .evaluateAll((elements) =>
          elements.every((element) => element.getAttribute('data-test-clicked') === null),
        ),
    ).toBe(true);
    const decisionEvents = harness.logger.events.filter(({ type }) => type === 'decision_received');
    expect(JSON.stringify(decisionEvents)).not.toContain('Which one is the example?');
    expect(JSON.stringify(decisionEvents)).not.toContain('Beta');
    expect(harness.ledger.summary()).toMatchObject({
      finalStatus: 'completed',
      decisions: 1,
      selections: 0,
      submissions: 0,
    });
  });

  it('reuses a cached decision on refresh and spends again only on retry', async () => {
    await page.setContent(await fixture('single-choice-unanswered.html'));
    const router = fakeRouter(() => routed(['A']));
    const harness = createHarness(page, router, ['refresh', 'retry', 'quit']);

    await harness.controller.run();

    expect(router.answer.mock.calls).toHaveLength(2);
    expect(harness.logger.events.map(({ type }) => type)).toContain('suggestion_retry_requested');
    expect(harness.ledger.summary().decisions).toBe(2);
  });

  it('requests a new decision after the user manually changes questions', async () => {
    await page.setContent(await fixture('single-choice-unanswered.html'));
    const router = fakeRouter(() => routed(['A']));
    const harness = createHarness(page, router, ['refresh', 'quit'], 0.1, async (readIndex) => {
      if (readIndex === 0) {
        await page.setContent(await fixture('multiple-select-unanswered.html'));
      }
    });

    await harness.controller.run();

    expect(router.answer.mock.calls).toHaveLength(2);
    expect(harness.ledger.summary().questionsObserved).toBe(2);
  });

  it('maps duplicate labels by snapshot option ID', async () => {
    await page.setContent(await fixture('multiple-select-unanswered.html'));
    const router = fakeRouter(() => routed(['B', 'C']));
    const harness = createHarness(page, router, ['quit']);

    await harness.controller.run();

    const output = harness.io.output.join('\n');
    expect(output).toContain('B — Duplicate label');
    expect(output).toContain('C — Duplicate label');
  });

  it('discards a decision when the render changes during the model request', async () => {
    await page.setContent(await fixture('single-choice-unanswered.html'));
    const router = fakeRouter(async () => {
      await page.setContent(await fixture('multiple-select-unanswered.html'));
      return routed(['A']);
    });
    const harness = createHarness(page, router, ['quit']);

    await harness.controller.run();

    expect(harness.io.output.join('\n')).toContain('Suggestion discarded');
    expect(harness.io.output.join('\n')).not.toContain('Suggested answer:');
    expect(harness.logger.events.map(({ type }) => type)).toContain('suggestion_stale');
  });

  it('shows tentative choices with a prominent review warning', async () => {
    await page.setContent(await fixture('single-choice-unanswered.html'));
    const router = fakeRouter(() =>
      routed(['A'], { confidence: 'low', needsReview: true, disagreement: true }),
    );
    const harness = createHarness(page, router, ['quit']);

    await harness.controller.run();

    const output = harness.io.output.join('\n');
    expect(output).toContain('A — Alpha');
    expect(output).toContain('WARNING: This suggestion is tentative');
    expect(harness.logger.events.map(({ type }) => type)).toContain('suggestion_review_required');
  });

  it('blocks an unknown option returned by a router before display', async () => {
    await page.setContent(await fixture('single-choice-unanswered.html'));
    const router = fakeRouter(() => routed(['unknown']));
    const harness = createHarness(page, router, []);

    await harness.controller.run();

    expect(harness.io.output.join('\n')).not.toContain('Suggested answer:');
    expect(harness.io.output.join('\n')).toContain('model decision failed');
    expect(harness.ledger.summary().finalStatus).toBe('paused');
  });

  it('does not call the model for unsupported, image-dependent, or unknown-dialog states', async () => {
    const cases = [
      '<main class="main__probe"><section><legend>Written response.</legend></section></main>',
      imageQuestion(),
      '<div class="modal-dialog"><p>Unknown confirmation</p></div>',
      await fixture('session-expired-modal.html'),
    ];

    for (const html of cases) {
      await page.setContent(html);
      const router = fakeRouter(() => routed(['A']));
      const harness = createHarness(page, router, []);
      await harness.controller.run();
      expect(router.answer.mock.calls).toHaveLength(0);
    }
  });

  it('acknowledges only Assignment Tips before requesting a suggestion', async () => {
    await page.setContent(`
      <div class="modal-dialog">
        <h2>Assignment Tips</h2><p>Read these tips.</p>
        <button onclick="this.closest('.modal-dialog').remove()">Got It</button>
      </div>
      ${await fixture('single-choice-unanswered.html')}
    `);
    const router = fakeRouter(() => routed(['A']));
    const harness = createHarness(page, router, ['quit']);

    await harness.controller.run();

    expect(router.answer.mock.calls).toHaveLength(1);
    expect(harness.logger.events.map(({ type }) => type)).toContain(
      'informational_dialog_dismissed',
    );
  });

  it('stops before a request would exceed the live run budget', async () => {
    await page.setContent(await fixture('single-choice-unanswered.html'));
    const router = fakeRouter(() => routed(['A']), 0.11);
    const harness = createHarness(page, router, [], 0.1);

    await harness.controller.run();

    expect(router.answer.mock.calls).toHaveLength(0);
    expect(harness.io.output.join('\n')).toContain('budget exhausted');
    expect(harness.logger.events.map(({ type }) => type)).toContain('model_budget_exhausted');
  });
});

function createHarness(
  page: Page,
  router: FakeRouter,
  commands: string[],
  runBudgetUsd = 0.1,
  beforeRead?: (readIndex: number) => Promise<void>,
) {
  const io = new FakeIO(commands, beforeRead);
  const logger = new FakeLogger();
  const ledger = new RunLedger('suggestion-test');
  return {
    io,
    logger,
    ledger,
    controller: new SuggestionController({
      page,
      adapter: new ConnectPageAdapter(),
      router,
      logger,
      ledger,
      io,
      maxQuestions: 25,
      runBudgetUsd,
      settleTimeoutMs: 100,
    }),
  };
}

type FakeRouter = AnswerRouter & {
  answer: ReturnType<typeof vi.fn<(question: ProviderQuestion) => Promise<RoutedAnswer>>>;
};

function fakeRouter(
  decide: (question: ProviderQuestion) => RoutedAnswer | Promise<RoutedAnswer>,
  estimate = 0,
): FakeRouter {
  return {
    routeId: 'mock-route',
    budgetProvider: 'mock',
    answer: vi.fn(async (question) => decide(question)),
    estimateMaximumCost: () => estimate,
  };
}

function routed(
  selectedOptionIds: string[],
  overrides: {
    confidence?: 'high' | 'medium' | 'low';
    needsReview?: boolean;
    disagreement?: boolean;
  } = {},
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
    usage: { inputTokens: 10, outputTokens: 3, cachedInputTokens: 0, reasoningTokens: 0 },
    latencyMs: 5,
    estimatedCostUsd: 0,
    attempts: 1,
  };
  return {
    decision: primary.decision,
    primary,
    escalation: null,
    escalated: false,
    disagreement: overrides.disagreement ?? false,
    totalCostUsd: 0,
  };
}

class FakeIO implements SuggestionIO {
  public readonly output: string[] = [];
  private readIndex = 0;

  public constructor(
    private readonly commands: string[],
    private readonly beforeRead?: (readIndex: number) => Promise<void>,
  ) {}

  public write(message: string): void {
    this.output.push(message);
  }

  public async readCommand(): Promise<string | null> {
    await this.beforeRead?.(this.readIndex);
    this.readIndex += 1;
    return this.commands.shift() ?? null;
  }
}

class FakeLogger implements SuggestionAuditLogger {
  public readonly events: Array<{ type: string; data: unknown }> = [];

  public log(type: Parameters<SuggestionAuditLogger['log']>[0], data: unknown = {}): Promise<void> {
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

function imageQuestion(): string {
  return `
    <main class="main__probe">
      <div class="multiple-choice-component">
        <div class="prompt">Choose the image.</div><img alt="diagram">
        <div class="choice-row"><input class="form-check-input" type="radio"><span class="choiceText">Alpha</span></div>
        <div class="choice-row"><input class="form-check-input" type="radio"><span class="choiceText">Beta</span></div>
      </div>
    </main>
  `;
}
