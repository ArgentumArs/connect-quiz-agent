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

    await expect(adapter.inspectPage(page)).resolves.toEqual({
      kind: 'unsupported_question',
      detectedType: 'Written response question.',
      reason: 'No supported choice-question component was found.',
    });
  });

  it('classifies an unrecognized modal as blocking', async () => {
    await page.setContent('<div class="modal-dialog"><p>Confirm an external action.</p></div>');

    await expect(adapter.inspectPage(page)).resolves.toEqual({
      kind: 'blocking_dialog',
      description: 'Confirm an external action.',
    });
  });

  it('fails closed when multiple question components are present', async () => {
    await page.setContent(`
      <main class="main__probe">
        <div class="multiple-choice-component"></div>
        <div class="multiple-select-component"></div>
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
