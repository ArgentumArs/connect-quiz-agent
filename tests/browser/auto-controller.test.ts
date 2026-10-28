import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { Browser, Page } from 'playwright';
import { chromium } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConnectPageAdapter } from '../../src/browser/connect-page-adapter.js';
import {
  AutoController,
  type AutoAuditLogger,
  type AutoIO,
} from '../../src/controller/auto-controller.js';
import type { PageState } from '../../src/domain/types.js';
import { RunLedger } from '../../src/logging/run-ledger.js';
import type {
  AnswerRouter,
  ProviderQuestion,
  ProviderResult,
  RoutedAnswer,
} from '../../src/model/types.js';

const fixtureDirectory = new URL('../fixtures/', import.meta.url);

describe('AutoController', () => {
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

  it('submits one high-confidence question and stops at the question limit', async () => {
    await page.setContent(await fixture('single-choice-unanswered.html'));
    await installSingleQuestionBehavior(page, false);
    const harness = createHarness(
      page,
      fakeRouter(() => routed(['B'])),
      1,
      4,
    );

    await harness.controller.run();

    expect(
      await page.evaluate(
        () => (window as unknown as { confidenceClicks: number }).confidenceClicks,
      ),
    ).toBe(1);
    expect(harness.ledger.summary()).toMatchObject({
      finalStatus: 'completed',
      selections: 1,
      submissions: 1,
      transitions: 1,
      failures: 0,
    });
    expect(harness.logger.events.map(({ type }) => type)).not.toContain('next_question_clicked');
  });

  it('advances only from verified feedback and completes a second question', async () => {
    await page.setContent(await fixture('single-choice-unanswered.html'));
    await installTwoQuestionBehavior(page, await fixture('multiple-select-unanswered.html'));
    const router = fakeRouter((question) =>
      question.questionType === 'single_choice' ? routed(['B']) : routed(['A', 'C']),
    );
    const harness = createHarness(page, router, 2, 8);

    await harness.controller.run();

    expect(router.answer.mock.calls).toHaveLength(2);
    expect(harness.logger.events.map(({ type }) => type)).toContain('next_question_clicked');
    expect(harness.ledger.summary()).toMatchObject({
      finalStatus: 'completed',
      selections: 2,
      submissions: 2,
      transitions: 2,
    });
  });

  it('reports and continues through a repeated question with the same render', async () => {
    const firstQuestion = await fixture('single-choice-unanswered.html');
    await page.setContent(firstQuestion);
    await installTwoQuestionBehavior(page, firstQuestion);
    const router = fakeRouter(() => routed(['B']));
    const harness = createHarness(page, router, 2, 8);

    await harness.controller.run();

    expect(router.answer.mock.calls).toHaveLength(2);
    expect(harness.io.output.join('\n')).toContain('Repeated question detected');
    expect(harness.logger.events.map(({ type }) => type)).toContain('repeated_question_observed');
    expect(harness.ledger.summary()).toMatchObject({
      finalStatus: 'completed',
      questionsObserved: 1,
      inspections: 2,
      selections: 2,
      submissions: 2,
      transitions: 2,
    });
  });

  it('hands a declared drag-and-drop question to the user without a model call', async () => {
    await page.setContent(await fixture('single-choice-unanswered.html'));
    await installTwoQuestionBehavior(page, await fixture('drag-and-drop-with-choice-markup.html'));
    const router = fakeRouter(() => routed(['B']));
    const harness = createHarness(page, router, 2, 8);

    await harness.controller.run();

    expect(router.answer.mock.calls).toHaveLength(1);
    expect(harness.io.output.join('\n')).toContain('unsupported_question');
    expect(harness.logger.events.map(({ type }) => type)).toContain('manual_handoff_started');
    expect(harness.ledger.summary()).toMatchObject({
      finalStatus: 'paused',
      selections: 1,
      submissions: 1,
      transitions: 1,
    });
  });

  it('resumes automatic mode after the user manually advances an unsupported question', async () => {
    await page.setContent(await fixture('drag-and-drop-with-choice-markup.html'));
    let resumeManualHandoff!: (command: 'resume' | 'stop') => void;
    const manualCommand = new Promise<'resume' | 'stop'>((resolve) => {
      resumeManualHandoff = resolve;
    });
    const io = new FakeAutoIO(undefined, [manualCommand]);
    const router = fakeRouter(() => routed(['B']));
    const harness = createHarness(page, router, 1, 4, io);

    const run = harness.controller.run();
    await vi.waitFor(() => {
      expect(io.output.join('\n')).toContain('drag_and_drop');
    });
    await page.setContent(await fixture('single-choice-unanswered.html'));
    await installSingleQuestionBehavior(page, false);
    resumeManualHandoff('resume');
    await run;

    expect(router.answer.mock.calls).toHaveLength(1);
    expect(harness.logger.events.map(({ type }) => type)).toContain('manual_handoff_resumed');
    expect(io.output.join('\n')).toContain('Automatic mode resumed');
    expect(harness.ledger.summary()).toMatchObject({
      finalStatus: 'completed',
      selections: 1,
      submissions: 1,
      transitions: 1,
    });
  });

  it('stops before selection on low confidence, review, or disagreement', async () => {
    for (const answer of [
      routed(['B'], { confidence: 'medium' }),
      routed(['B'], { needsReview: true }),
      routed(['B'], { disagreement: true }),
    ]) {
      await page.setContent(await fixture('single-choice-unanswered.html'));
      const harness = createHarness(
        page,
        fakeRouter(() => answer),
        1,
        4,
      );
      await harness.controller.run();
      expect(await page.locator('input:checked').count()).toBe(0);
      expect(harness.ledger.summary()).toMatchObject({ finalStatus: 'paused', submissions: 0 });
    }
  });

  it('shows a tentative suggestion and resumes after manual review advances the page', async () => {
    await page.setContent(await fixture('single-choice-unanswered.html'));
    let resumeManualHandoff!: (command: 'resume' | 'stop') => void;
    const manualCommand = new Promise<'resume' | 'stop'>((resolve) => {
      resumeManualHandoff = resolve;
    });
    const io = new FakeAutoIO(undefined, [manualCommand]);
    let modelCall = 0;
    const router = fakeRouter(() => {
      modelCall += 1;
      return modelCall === 1 ? routed(['B'], { needsReview: true }) : routed(['A', 'C']);
    });
    const harness = createHarness(page, router, 1, 4, io);

    const run = harness.controller.run();
    await vi.waitFor(() => {
      expect(io.output.join('\n')).toContain('model_requested_review');
      expect(io.output.join('\n')).toContain('Beta');
      expect(io.output.join('\n')).toContain('Review required: yes');
    });
    expect(await page.locator('input:checked').count()).toBe(0);
    await page.setContent(await fixture('multiple-select-unanswered.html'));
    await page.locator('.main__probe').evaluate((probe) => {
      probe.insertAdjacentHTML(
        'beforeend',
        '<awd-navigation-bar><button data-automation-id="confidence-buttons--high_confidence" disabled>High</button><button data-automation-id="confidence-buttons--medium_confidence" disabled>Medium</button><button data-automation-id="confidence-buttons--low_confidence" disabled>Low</button></awd-navigation-bar>',
      );
    });
    await installSingleQuestionBehavior(page, false);
    resumeManualHandoff('resume');
    await run;

    expect(router.answer.mock.calls).toHaveLength(2);
    expect(harness.logger.events.map(({ type }) => type)).toContain('manual_handoff_resumed');
    expect(harness.ledger.summary()).toMatchObject({
      finalStatus: 'completed',
      selections: 1,
      submissions: 1,
      transitions: 1,
    });
  });

  it('honors the action cap before selecting', async () => {
    await page.setContent(await fixture('single-choice-unanswered.html'));
    const harness = createHarness(
      page,
      fakeRouter(() => routed(['B'])),
      1,
      1,
    );

    await harness.controller.run();

    expect(await page.locator('input:checked').count()).toBe(0);
    expect(harness.logger.events.map(({ type }) => type)).toContain('automatic_limit_reached');
  });

  it('rejects a preselected question before changing controls', async () => {
    await page.setContent(await fixture('single-choice-unanswered.html'));
    await page.locator('input.form-check-input').nth(1).check();
    const harness = createHarness(
      page,
      fakeRouter(() => routed(['B'])),
      1,
      4,
    );

    await harness.controller.run();

    expect(harness.ledger.summary()).toMatchObject({ finalStatus: 'paused', submissions: 0 });
    expect(harness.io.output.join('\n')).toContain('preselected_options');
  });

  it('honors an emergency stop after the model response and before selection', async () => {
    await page.setContent(await fixture('single-choice-unanswered.html'));
    const io = new FakeAutoIO(2);
    const harness = createHarness(
      page,
      fakeRouter(() => routed(['B'])),
      1,
      4,
      io,
    );

    await harness.controller.run();

    expect(await page.locator('input:checked').count()).toBe(0);
    expect(harness.logger.events.map(({ type }) => type)).toContain('automatic_stop_requested');
    expect(harness.ledger.summary()).toMatchObject({ finalStatus: 'paused', submissions: 0 });
  });

  it('does not retry an ambiguous submission transition', async () => {
    await page.setContent(await fixture('single-choice-unanswered.html'));
    await installSingleQuestionBehavior(page, true);
    const harness = createHarness(
      page,
      fakeRouter(() => routed(['B'])),
      1,
      4,
    );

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
  });
});

function createHarness(
  page: Page,
  router: FakeRouter,
  maxQuestions: number,
  maxActions: number,
  io: FakeAutoIO = new FakeAutoIO(),
) {
  const logger = new FakeLogger();
  const ledger = new RunLedger('auto-test');
  return {
    io,
    logger,
    ledger,
    controller: new AutoController({
      page,
      adapter: new ConnectPageAdapter(),
      router,
      logger,
      ledger,
      io,
      runBudgetUsd: 0.1,
      settleTimeoutMs: 500,
      maxQuestions,
      maxActions,
    }),
  };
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
    disagreement: overrides.disagreement ?? false,
    totalCostUsd: 0,
  };
}

class FakeAutoIO implements AutoIO {
  public readonly output: string[] = [];
  private checks = 0;
  public constructor(
    private readonly stopOnCheck?: number,
    private readonly manualCommands: Array<'resume' | 'stop' | Promise<'resume' | 'stop'>> = [
      'stop',
    ],
  ) {}
  public write(message: string): void {
    this.output.push(message);
  }
  public stopRequested(): boolean {
    this.checks += 1;
    return this.stopOnCheck === this.checks;
  }
  public async waitForManualResume(): Promise<'resume' | 'stop'> {
    return await (this.manualCommands.shift() ?? 'stop');
  }
}

class FakeLogger implements AutoAuditLogger {
  public readonly events: Array<{ type: string; data: unknown }> = [];
  public log(type: Parameters<AutoAuditLogger['log']>[0], data: unknown = {}): Promise<void> {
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

async function installSingleQuestionBehavior(page: Page, remainUnchanged: boolean): Promise<void> {
  await page.evaluate((unchanged) => {
    (window as unknown as { confidenceClicks: number }).confidenceClicks = 0;
    for (const input of document.querySelectorAll<HTMLInputElement>('input.form-check-input')) {
      input.addEventListener('change', () => {
        for (const button of document.querySelectorAll<HTMLButtonElement>(
          'awd-navigation-bar button',
        )) {
          button.disabled = false;
        }
      });
    }
    for (const button of document.querySelectorAll<HTMLButtonElement>(
      'awd-navigation-bar button',
    )) {
      button.addEventListener('click', () => {
        (window as unknown as { confidenceClicks: number }).confidenceClicks += 1;
        if (!unchanged) {
          document.querySelector('.main__probe')!.innerHTML =
            '<h2 class="probe-header"><span class="awd-probe-correctness correct">correct</span></h2>';
        }
      });
    }
  }, remainUnchanged);
}

async function installTwoQuestionBehavior(page: Page, secondQuestionHtml: string): Promise<void> {
  await page.evaluate((secondHtml) => {
    const enableButtons = () => {
      for (const input of document.querySelectorAll<HTMLInputElement>('input.form-check-input')) {
        input.addEventListener('change', () => {
          for (const button of document.querySelectorAll<HTMLButtonElement>(
            'awd-navigation-bar button',
          )) {
            button.disabled = false;
          }
        });
      }
    };
    const showFinalFeedback = () => {
      document.querySelector('.main__probe')!.innerHTML =
        '<h2 class="probe-header"><span class="awd-probe-correctness correct">correct</span></h2>';
    };
    const installSecond = () => {
      document.open();
      document.write(secondHtml);
      document.close();
      if (document.querySelector('awd-navigation-bar') === null) {
        document
          .querySelector('.main__probe')!
          .insertAdjacentHTML(
            'beforeend',
            '<awd-navigation-bar><button data-automation-id="confidence-buttons--high_confidence" disabled>High</button><button data-automation-id="confidence-buttons--medium_confidence" disabled>Medium</button><button data-automation-id="confidence-buttons--low_confidence" disabled>Low</button></awd-navigation-bar>',
          );
      }
      enableButtons();
      document
        .querySelector<HTMLButtonElement>(
          'awd-navigation-bar [data-automation-id="confidence-buttons--high_confidence"]',
        )!
        .addEventListener('click', showFinalFeedback);
    };
    enableButtons();
    document
      .querySelector<HTMLButtonElement>(
        'awd-navigation-bar [data-automation-id="confidence-buttons--high_confidence"]',
      )!
      .addEventListener('click', () => {
        document.querySelector('.main__probe')!.innerHTML =
          '<h2><span class="awd-probe-correctness correct">correct</span></h2><awd-next-button><button class="next-button">Next Question</button></awd-next-button>';
        document
          .querySelector<HTMLButtonElement>('awd-next-button .next-button')!
          .addEventListener('click', installSecond);
      });
  }, secondQuestionHtml);
}
