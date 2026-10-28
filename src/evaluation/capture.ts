import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, extname, relative, resolve } from 'node:path';

import type { Frame, Page } from 'playwright';

import { createAuthenticatedContext, launchConfiguredBrowser } from '../browser/browser-factory.js';
import { ConnectPageAdapter } from '../browser/connect-page-adapter.js';
import {
  loadSessionMetadata,
  resolveTargetQuizUrl,
  restoreSessionStorage,
} from '../browser/live-inspection.js';
import type { AppConfig } from '../config.js';
import type { ChoiceQuestion } from '../domain/types.js';
import { evaluationItemSchema } from './schemas.js';
import { assertSanitizedItem } from './dataset.js';
import type { EvaluationItem, EvaluationTag } from './types.js';

const DEFAULT_DATASET_PATH = 'evaluation/datasets/approved-v1.jsonl';
const RELEASE_DATASET_SIZE = 100;

export async function runEvaluationCapture(
  config: AppConfig,
  datasetArgument: string = DEFAULT_DATASET_PATH,
): Promise<void> {
  const datasetPath = resolveDatasetPath(datasetArgument);
  const existingIds = await readExistingIds(datasetPath);
  const browser = await launchConfiguredBrowser(config, false);
  const context = await createAuthenticatedContext(browser, config);

  try {
    const metadata = await loadSessionMetadata(config);
    await restoreSessionStorage(context, metadata);
    const page = await context.newPage();
    await page.goto(resolveTargetQuizUrl(config.QUIZ_URL, metadata), {
      waitUntil: 'domcontentloaded',
    });

    console.log('Evaluation capture is read-only.');
    console.log('You must manually answer, submit, and advance every practice question.');
    console.log(`Saving sanitized records locally to ${relative(process.cwd(), datasetPath)}.`);
    console.log(`Capture stops automatically at ${RELEASE_DATASET_SIZE} unique questions.`);

    const adapter = new ConnectPageAdapter();
    let pendingQuestion: ChoiceQuestion | undefined;
    let observedQuestionId: string | undefined;
    let lastNotice = '';

    while (existingIds.size < RELEASE_DATASET_SIZE) {
      let state = await adapter.inspectPage(page, { settleTimeoutMs: config.ACTION_TIMEOUT_MS });
      if (
        state.kind === 'blocking_dialog' &&
        (await adapter.dismissKnownInformationalDialog(page))
      ) {
        state = await adapter.inspectPage(page, { settleTimeoutMs: config.ACTION_TIMEOUT_MS });
      }

      if (state.kind === 'session_expired') {
        throw new Error('The captured session expired. Run "npm run auth" again.');
      }
      if (state.kind === 'choice_question') {
        const question = state.question;
        const id = evaluationItemId(question);
        if (observedQuestionId === id) {
          await page.waitForTimeout(500);
          continue;
        }
        observedQuestionId = id;

        if (question.hasImages) {
          console.log('Image-dependent question skipped; it is outside the v1 evaluation scope.');
          pendingQuestion = undefined;
          continue;
        }

        if (existingIds.has(id)) {
          console.log(`Question ${id} is already in the dataset.`);
          pendingQuestion = undefined;
          continue;
        }

        pendingQuestion = question;
        console.log(`Captured ${question.questionType.replace('_', ' ')} question ${id}.`);
        console.log(
          'Answer and submit it manually; revealed feedback will be captured automatically.',
        );
        continue;
      }

      if (state.kind === 'feedback') {
        if (pendingQuestion !== undefined) {
          const correctTexts = await extractCorrectAnswerTexts(page);
          if (correctTexts.length === 0) {
            await page.waitForTimeout(500);
            continue;
          }
          const id = evaluationItemId(pendingQuestion);
          const expectedOptionIds = mapCorrectAnswerTexts(pendingQuestion, correctTexts);
          const item = makeEvaluationItem(pendingQuestion, id, expectedOptionIds);
          assertSanitizedItem(item);
          evaluationItemSchema.parse(item);
          await mkdir(dirname(datasetPath), { recursive: true });
          await appendFile(datasetPath, `${JSON.stringify(item)}\n`, {
            encoding: 'utf8',
            mode: 0o600,
          });
          existingIds.add(id);
          pendingQuestion = undefined;
          console.log(`Saved ${id}. Dataset now contains ${existingIds.size} unique question(s).`);
          console.log('Click Next Question manually to continue.');
        }
        await page.waitForTimeout(500);
        continue;
      }

      const notice = `Capture paused at page state: ${state.kind}. No assessment control was clicked.`;
      if (notice !== lastNotice) {
        console.log(notice);
        lastNotice = notice;
      }
      await page.waitForTimeout(500);
    }
    console.log(`Capture complete: ${existingIds.size} unique questions are ready for evaluation.`);
  } finally {
    await context.close();
    await browser.close();
  }
}

export function parseCaptureDatasetArgument(args: string[]): string {
  if (args.length === 0) return DEFAULT_DATASET_PATH;
  if (args.length !== 1 || !args[0]?.startsWith('--dataset=')) {
    throw new Error('Use eval-capture with an optional --dataset=PATH argument.');
  }
  const value = args[0].slice('--dataset='.length).trim();
  if (value === '') throw new Error('The capture dataset path cannot be empty.');
  return value;
}

export function mapCorrectAnswerTexts(
  question: Pick<ChoiceQuestion, 'questionType' | 'options'>,
  correctTexts: string[],
): string[] {
  if (correctTexts.length === 0) {
    throw new Error('No revealed correct answers were found. Keep feedback visible and retry.');
  }
  const optionIds = correctTexts.map((correctText) => {
    const normalized = normalizeText(correctText);
    const matches = question.options.filter((option) => normalizeText(option.text) === normalized);
    if (matches.length !== 1) {
      throw new Error(
        'A revealed answer could not be mapped uniquely to the captured option order.',
      );
    }
    return matches[0]!.id;
  });
  const unique = [...new Set(optionIds)];
  if (question.questionType === 'single_choice' && unique.length !== 1) {
    throw new Error('A single-choice question must reveal exactly one correct answer.');
  }
  return unique;
}

async function extractCorrectAnswerTexts(page: Page): Promise<string[]> {
  for (const frame of page.frames()) {
    const fromAnswer = await visibleTexts(frame, '.correct-answer-container .choiceText');
    if (fromAnswer.length > 0) return uniqueTexts(fromAnswer);

    const markedCorrect = await visibleTexts(
      frame,
      '.multiple-choice-component.-scoring .choice-row.-correct .choiceText, .multiple-select-component.-scoring .choice-row.-correct .choiceText',
    );
    if (markedCorrect.length > 0) return uniqueTexts(markedCorrect);

    const rationaleRows = frame.locator(
      '.multiple-choice-component.-scoring .choice-row, .multiple-select-component.-scoring .choice-row',
    );
    const rationaleCorrect: string[] = [];
    for (let index = 0; index < (await rationaleRows.count()); index += 1) {
      const row = rationaleRows.nth(index);
      const rationale = row.locator('.choiceRationale');
      if ((await rationale.count()) === 0) continue;
      if (!/^Reason:\s*Correct\b/iu.test((await rationale.innerText()).trim())) continue;
      const text = row.locator('.choiceText').first();
      if (await text.isVisible()) rationaleCorrect.push((await text.innerText()).trim());
    }
    if (rationaleCorrect.length > 0) return uniqueTexts(rationaleCorrect);

    const resultCorrect = frame.locator('.awd-probe-correctness.correct').filter({ visible: true });
    if ((await resultCorrect.count()) > 0) {
      const checked = frame.locator(
        '.multiple-choice-component.-scoring .choice-row:has(input:checked) .choiceText, .multiple-select-component.-scoring .choice-row:has(input:checked) .choiceText',
      );
      const checkedTexts = await checked.allInnerTexts();
      if (checkedTexts.length > 0) return uniqueTexts(checkedTexts);
    }
  }
  return [];
}

async function visibleTexts(frame: Frame, selector: string): Promise<string[]> {
  const locator = frame.locator(selector).filter({ visible: true });
  return locator.allInnerTexts();
}

function makeEvaluationItem(
  question: ChoiceQuestion,
  id: string,
  expectedOptionIds: string[],
): EvaluationItem {
  return {
    id,
    questionType: question.questionType,
    prompt: question.prompt,
    options: question.options.map(({ id: optionId, text }) => ({ id: optionId, text })),
    expectedOptionIds,
    tags: inferTags(question),
  };
}

function inferTags(question: ChoiceQuestion): EvaluationTag[] {
  const tags: EvaluationTag[] = [];
  if (question.questionType === 'multiple_selection') tags.push('multi_select');
  if (/\b(?:not|except|least|false|incorrect)\b/iu.test(question.prompt)) tags.push('negation');
  const length =
    question.prompt.length + question.options.reduce((sum, option) => sum + option.text.length, 0);
  if (length >= 1_000) tags.push('long');
  return tags;
}

function evaluationItemId(question: ChoiceQuestion): string {
  return `item_${question.contentFingerprint.replace(/^sha256:/u, '').slice(0, 20)}`;
}

function normalizeText(value: string): string {
  return value.normalize('NFKC').replace(/\s+/gu, ' ').trim().toLocaleLowerCase('en-US');
}

function uniqueTexts(values: string[]): string[] {
  const result = new Map<string, string>();
  for (const value of values) {
    const trimmed = value.trim();
    if (trimmed !== '') result.set(normalizeText(trimmed), trimmed);
  }
  return [...result.values()];
}

function resolveDatasetPath(argument: string): string {
  const root = resolve(process.cwd(), 'evaluation', 'datasets');
  const target = resolve(process.cwd(), argument);
  const pathFromRoot = relative(root, target);
  if (pathFromRoot.startsWith('..') || resolve(root, pathFromRoot) !== target) {
    throw new Error('Evaluation datasets must stay beneath evaluation/datasets/.');
  }
  if (extname(target).toLocaleLowerCase('en-US') !== '.jsonl') {
    throw new Error('Evaluation datasets must use the .jsonl extension.');
  }
  return target;
}

async function readExistingIds(path: string): Promise<Set<string>> {
  try {
    const raw = await readFile(path, 'utf8');
    return new Set(
      raw
        .split(/\r?\n/u)
        .map((line) => line.trim())
        .filter((line) => line !== '')
        .map((line) => evaluationItemSchema.parse(JSON.parse(line) as unknown).id),
    );
  } catch (error) {
    if (isMissingFile(error)) return new Set();
    throw error;
  }
}

function isMissingFile(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ENOENT'
  );
}
