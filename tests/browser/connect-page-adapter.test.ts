import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import type { Browser, Page } from 'playwright';
import { chromium } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { ConnectPageAdapter, optionIdFromIndex } from '../../src/browser/connect-page-adapter.js';

const fixtureDirectory = new URL('../fixtures/', import.meta.url);

async function readFixture(name: string): Promise<string> {
  return readFile(fileURLToPath(new URL(name, fixtureDirectory)), 'utf8');
}

describe('ConnectPageAdapter', () => {
  let browser: Browser | undefined;
  let page: Page;
  let adapter: ConnectPageAdapter;

  beforeAll(async () => {
    browser = await chromium.launch({ channel: 'chrome', headless: true });
  });

  beforeEach(async () => {
    if (browser === undefined) {
      throw new Error('Offline test browser did not start.');
    }
    page = await browser.newPage();
    adapter = new ConnectPageAdapter();
  });

  afterEach(async () => {
    await page.close();
  });

  afterAll(async () => {
    await browser?.close();
  });

  it('extracts a single-choice question with normalized text and disabled state', async () => {
    await page.setContent(await readFixture('single-choice-unanswered.html'));

    const state = await adapter.inspectPage(page);

    expect(state.kind).toBe('choice_question');
    if (state.kind !== 'choice_question') return;
    expect(state.question.questionType).toBe('single_choice');
    expect(state.question.prompt).toBe('Which one is the example?');
    expect(state.question.options).toEqual([
      { id: 'A', text: 'Alpha', disabled: false },
      { id: 'B', text: 'Beta', disabled: false },
      { id: 'C', text: 'Gamma', disabled: true },
    ]);
  });

  it('extracts duplicate option labels with distinct snapshot IDs', async () => {
    await page.setContent(await readFixture('multiple-select-unanswered.html'));

    const state = await adapter.inspectPage(page);

    expect(state.kind).toBe('choice_question');
    if (state.kind !== 'choice_question') return;
    expect(state.question.questionType).toBe('multiple_selection');
    expect(state.question.options.map(({ id, text }) => ({ id, text }))).toEqual([
      { id: 'A', text: 'First choice' },
      { id: 'B', text: 'Duplicate label' },
      { id: 'C', text: 'Duplicate label' },
    ]);
  });

  it('selects and clears the exact checkbox set without clicking confidence', async () => {
    await page.setContent(await readFixture('multiple-select-unanswered.html'));
    const state = await adapter.inspectPage(page);
    expect(state.kind).toBe('choice_question');
    if (state.kind !== 'choice_question') return;

    await expect(
      adapter.selectOptions(state.question.renderFingerprint, ['A', 'C']),
    ).resolves.toEqual({
      selectedOptionIds: ['A', 'C'],
      inputType: 'checkbox',
      changedControlCount: 2,
    });
    expect(
      await page
        .locator('input.form-check-input')
        .evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).checked)),
    ).toEqual([true, false, true]);

    await adapter.clearCheckboxSelection(state.question.renderFingerprint);
    expect(await page.locator('input.form-check-input:checked').count()).toBe(0);
  });

  it('selects exactly one radio option and rejects disabled selections', async () => {
    await page.setContent(await readFixture('single-choice-unanswered.html'));
    const state = await adapter.inspectPage(page);
    expect(state.kind).toBe('choice_question');
    if (state.kind !== 'choice_question') return;

    await adapter.selectOptions(state.question.renderFingerprint, ['B']);
    await expect(
      adapter.verifySelectedOptions(state.question.renderFingerprint, ['B']),
    ).resolves.toBeUndefined();
    await expect(adapter.selectOptions(state.question.renderFingerprint, ['C'])).rejects.toThrow(
      /disabled/u,
    );
  });

  it('waits for delayed confidence and Next controls without clicking during the wait', async () => {
    await page.setContent(await readFixture('single-choice-unanswered.html'));
    const state = await adapter.inspectPage(page);
    expect(state.kind).toBe('choice_question');
    if (state.kind !== 'choice_question') return;
    await adapter.selectOptions(state.question.renderFingerprint, ['B']);
    await page.evaluate(() => {
      const high = document.querySelector<HTMLButtonElement>(
        'awd-navigation-bar [data-automation-id="confidence-buttons--high_confidence"]',
      )!;
      (window as unknown as { confidenceClicks: number }).confidenceClicks = 0;
      high.addEventListener('click', () => {
        (window as unknown as { confidenceClicks: number }).confidenceClicks += 1;
      });
      window.setTimeout(() => {
        high.disabled = false;
      }, 50);
    });

    await adapter.waitForConfidenceReady(page, state.question.renderFingerprint, 'high', 500);
    expect(
      await page.evaluate(
        () => (window as unknown as { confidenceClicks: number }).confidenceClicks,
      ),
    ).toBe(0);
    await adapter.submitConfidence(page, state.question.renderFingerprint, 'high');
    expect(
      await page.evaluate(
        () => (window as unknown as { confidenceClicks: number }).confidenceClicks,
      ),
    ).toBe(1);

    await page.setContent(
      '<main class="main__probe"><h2><span class="awd-probe-correctness correct">correct</span></h2><awd-next-button><button class="next-button" disabled>Next Question</button></awd-next-button></main>',
    );
    await page.evaluate(() => {
      const next = document.querySelector<HTMLButtonElement>('awd-next-button .next-button')!;
      (window as unknown as { nextClicks: number }).nextClicks = 0;
      next.addEventListener('click', () => {
        (window as unknown as { nextClicks: number }).nextClicks += 1;
      });
      window.setTimeout(() => {
        next.disabled = false;
      }, 50);
    });
    await adapter.waitForNextQuestionReady(page, 500);
    expect(
      await page.evaluate(() => (window as unknown as { nextClicks: number }).nextClicks),
    ).toBe(0);
    await adapter.clickNextQuestion(page);
    expect(
      await page.evaluate(() => (window as unknown as { nextClicks: number }).nextClicks),
    ).toBe(1);
  });

  it('rolls back a partial checkbox selection failure', async () => {
    await page.setContent(await readFixture('multiple-select-unanswered.html'));
    page.setDefaultTimeout(200);
    const state = await adapter.inspectPage(page);
    expect(state.kind).toBe('choice_question');
    if (state.kind !== 'choice_question') return;
    await page
      .locator('input.form-check-input')
      .first()
      .evaluate((input) => {
        input.addEventListener('change', () => {
          const all = document.querySelectorAll<HTMLInputElement>('input.form-check-input');
          all[1]!.disabled = true;
        });
      });

    await expect(
      adapter.selectOptions(state.question.renderFingerprint, ['A', 'B']),
    ).rejects.toThrow(/restored/u);
    expect(await page.locator('input.form-check-input:checked').count()).toBe(0);
  });

  it.each([
    ['multiple-select-scoring-correct.html', 'correct'],
    ['single-choice-scoring-incorrect.html', 'incorrect'],
  ] as const)('classifies feedback fixture %s', async (fixture, result) => {
    await page.setContent(await readFixture(fixture));

    await expect(adapter.inspectPage(page)).resolves.toEqual({ kind: 'feedback', result });
  });

  it('classifies the session-expired modal before generic dialogs', async () => {
    await page.setContent(await readFixture('session-expired-modal.html'));

    const state = await adapter.inspectPage(page);

    expect(state).toMatchObject({ kind: 'session_expired' });
    if (state.kind === 'session_expired') {
      expect(state.message).toMatch(/session may have expired/iu);
    }
  });

  it('classifies an unknown question inside the active probe as unsupported', async () => {
    await page.setContent(`
      <main class="main__probe">
        <section class="written-response-component">
          <legend>Written response question.</legend>
          <textarea></textarea>
        </section>
      </main>
    `);

    await expect(
      adapter.inspectPage(page, { settleTimeoutMs: 100, pollIntervalMs: 10 }),
    ).resolves.toEqual({
      kind: 'unsupported_question',
      detectedType: 'Written response question.',
      reason: 'No supported choice-question component was found.',
    });
  });

  it('honors the declared drag-and-drop type over nested choice-like markup', async () => {
    await page.setContent(await readFixture('drag-and-drop-with-choice-markup.html'));

    await expect(adapter.inspectPage(page)).resolves.toEqual({
      kind: 'unsupported_question',
      detectedType: 'drag_and_drop',
      reason: 'The declared Connect question type is not supported.',
    });
  });

  it('waits for a choice component that renders after the active probe shell', async () => {
    await page.setContent('<main class="main__probe"><div>Loading question</div></main>');
    const questionHtml = await readFixture('single-choice-unanswered.html');
    await page.evaluate((html) => {
      window.setTimeout(() => {
        document.body.innerHTML = html;
      }, 50);
    }, questionHtml);

    const state = await adapter.inspectPage(page, {
      settleTimeoutMs: 500,
      pollIntervalMs: 10,
    });

    expect(state.kind).toBe('choice_question');
  });

  it('classifies an unrecognized modal as blocking', async () => {
    await page.setContent('<div class="modal-dialog"><p>Confirm an external action.</p></div>');

    await expect(adapter.inspectPage(page)).resolves.toEqual({
      kind: 'blocking_dialog',
      description: 'Confirm an external action.',
    });
  });

  it('ignores dormant hidden dialogs when a question is visible', async () => {
    await page.setContent(`
      <div class="modal-dialog" style="display: none">
        <awd-error-modal><div id="error-modal-body"><div class="alert-error">Old error</div></div></awd-error-modal>
      </div>
      ${await readFixture('single-choice-unanswered.html')}
    `);

    const state = await adapter.inspectPage(page);

    expect(state.kind).toBe('choice_question');
    if (state.kind !== 'choice_question') return;
    expect(state.question.questionType).toBe('single_choice');
  });

  it('dismisses only the recognized assignment-tips acknowledgement', async () => {
    await page.setContent(`
      <div class="modal-dialog">
        <h2>Assignment Tips</h2>
        <p>Complete the assignment by the due date to earn credit.</p>
        <button onclick="this.closest('.modal-dialog').remove()">Got It</button>
      </div>
      ${await readFixture('single-choice-unanswered.html')}
    `);

    await expect(adapter.dismissKnownInformationalDialog(page)).resolves.toBe(true);
    const state = await adapter.inspectPage(page);
    expect(state.kind).toBe('choice_question');
  });

  it('does not dismiss an unknown dialog', async () => {
    await page.setContent(`
      <div class="modal-dialog"><p>Confirm an external action.</p></div>
      ${await readFixture('single-choice-unanswered.html')}
    `);

    await expect(adapter.dismissKnownInformationalDialog(page)).resolves.toBe(false);
    await expect(adapter.inspectPage(page)).resolves.toEqual({
      kind: 'blocking_dialog',
      description: 'Confirm an external action.',
    });
  });

  it('fails closed when multiple question components are present', async () => {
    await page.setContent(`
      <main class="main__probe">
        <div class="multiple-choice-component">Question one</div>
        <div class="multiple-select-component">Question two</div>
      </main>
    `);

    await expect(adapter.inspectPage(page)).resolves.toEqual({
      kind: 'unexpected',
      diagnosticCode: 'multiple_question_components',
    });
  });

  it('fails closed when an option has no readable text', async () => {
    await page.setContent(`
      <main class="main__probe">
        <div class="multiple-choice-component">
          <div class="prompt">Choose one.</div>
          <div class="choice-row"><input class="form-check-input" type="radio"><span class="choiceText"></span></div>
          <div class="choice-row"><input class="form-check-input" type="radio"><span class="choiceText">Visible</span></div>
        </div>
      </main>
    `);

    await expect(adapter.inspectPage(page)).resolves.toEqual({
      kind: 'unexpected',
      diagnosticCode: 'option_text_empty',
    });
  });

  it('discovers the quiz surface inside a child frame', async () => {
    await page.setContent('<iframe title="quiz"></iframe>');
    const childFrame = page.frames().find((frame) => frame !== page.mainFrame());
    expect(childFrame).toBeDefined();
    await childFrame!.setContent(await readFixture('single-choice-unanswered.html'));

    const state = await adapter.inspectPage(page);

    expect(state.kind).toBe('choice_question');
  });

  it('returns an unexpected state for an unrelated ready page', async () => {
    await page.setContent('<main>Not Connect</main>');

    await expect(adapter.inspectPage(page)).resolves.toEqual({
      kind: 'unexpected',
      diagnosticCode: 'no_known_connect_surface',
    });
  });
});

describe('optionIdFromIndex', () => {
  it.each([
    [0, 'A'],
    [25, 'Z'],
    [26, 'AA'],
    [27, 'AB'],
  ])('maps index %i to %s', (index, expected) => {
    expect(optionIdFromIndex(index)).toBe(expected);
  });

  it('rejects negative and fractional indices', () => {
    expect(() => optionIdFromIndex(-1)).toThrow(RangeError);
    expect(() => optionIdFromIndex(1.5)).toThrow(RangeError);
  });
});
