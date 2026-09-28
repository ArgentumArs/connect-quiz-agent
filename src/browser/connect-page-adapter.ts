import type { Frame, Locator, Page } from 'playwright';

import { createChoiceQuestion } from '../domain/question.js';
import type { ChoiceOption, ChoiceQuestionType, PageState } from '../domain/types.js';
import { selectors } from './selectors.js';

const relevantSurfaceSelector = [
  selectors.activeProbe,
  selectors.sessionError,
  selectors.resultCorrect,
  selectors.resultIncorrect,
  selectors.blockingDialog,
].join(', ');

export class SelectorContractError extends Error {
  public readonly diagnosticCode: string;

  public constructor(diagnosticCode: string, message: string) {
    super(message);
    this.name = 'SelectorContractError';
    this.diagnosticCode = diagnosticCode;
  }
}

export interface InspectPageOptions {
  settleTimeoutMs?: number;
  pollIntervalMs?: number;
}

export class ConnectPageAdapter {
  private optionLocators = new Map<string, Locator>();
  private currentRenderFingerprint: string | undefined;

  public async inspectPage(page: Page, options: InspectPageOptions = {}): Promise<PageState> {
    const settleTimeoutMs = options.settleTimeoutMs ?? 0;
    const pollIntervalMs = options.pollIntervalMs ?? 50;
    const deadline = Date.now() + settleTimeoutMs;

    do {
      const frames = await this.findRelevantFrames(page);

      if (frames.length > 1) {
        return { kind: 'unexpected', diagnosticCode: 'multiple_relevant_frames' };
      }

      if (frames.length === 1) {
        return this.inspectFrame(frames[0]!);
      }

      if (Date.now() < deadline) {
        await page.waitForTimeout(Math.min(pollIntervalMs, deadline - Date.now()));
      }
    } while (Date.now() < deadline);

    const readyState = await page.evaluate(() => document.readyState);
    return readyState === 'loading'
      ? { kind: 'loading' }
      : { kind: 'unexpected', diagnosticCode: 'no_known_connect_surface' };
  }

  private async findRelevantFrames(page: Page): Promise<Frame[]> {
    const matches = await Promise.all(
      page.frames().map(async (frame) => {
        try {
          return (await frame.locator(relevantSurfaceSelector).count()) > 0 ? frame : undefined;
        } catch {
          return undefined;
        }
      }),
    );

    return matches.filter((frame): frame is Frame => frame !== undefined);
  }

  private async inspectFrame(frame: Frame): Promise<PageState> {
    try {
      const sessionError = frame.locator(selectors.sessionError);
      if ((await sessionError.count()) > 0) {
        const message = await this.readOptionalText(frame.locator(selectors.sessionErrorBody));
        return { kind: 'session_expired', message: message ?? 'Session expired.' };
      }

      const correctness = await this.detectFeedback(frame);
      if (correctness !== undefined) {
        return { kind: 'feedback', result: correctness };
      }

      const dialogs = frame.locator(selectors.blockingDialog);
      if ((await dialogs.count()) > 0) {
        const description = await this.readOptionalText(dialogs.first());
        return { kind: 'blocking_dialog', description: description ?? 'Blocking dialog detected.' };
      }

      const singleChoiceCount = await frame.locator(selectors.singleChoice).count();
      const multipleSelectionCount = await frame.locator(selectors.multipleSelection).count();

      if (singleChoiceCount + multipleSelectionCount > 1) {
        throw new SelectorContractError(
          'multiple_question_components',
          'Expected exactly one active question component.',
        );
      }

      if (singleChoiceCount === 1) {
        return await this.extractChoiceQuestion(
          frame.locator(selectors.singleChoice),
          'single_choice',
        );
      }

      if (multipleSelectionCount === 1) {
        return await this.extractChoiceQuestion(
          frame.locator(selectors.multipleSelection),
          'multiple_selection',
        );
      }

      if ((await frame.locator(selectors.activeProbe).count()) === 1) {
        const legend = await this.readOptionalText(
          frame.locator(`${selectors.activeProbe} legend`).first(),
        );
        return {
          kind: 'unsupported_question',
          detectedType: legend ?? 'unknown',
          reason: 'No supported choice-question component was found.',
        };
      }

      return { kind: 'unexpected', diagnosticCode: 'active_probe_contract_failed' };
    } catch (error) {
      this.clearOptionSnapshot();
      if (error instanceof SelectorContractError) {
        return { kind: 'unexpected', diagnosticCode: error.diagnosticCode };
      }
      return { kind: 'unexpected', diagnosticCode: 'adapter_inspection_failed' };
    }
  }

  private async detectFeedback(
    frame: Frame,
  ): Promise<'correct' | 'incorrect' | 'unknown' | undefined> {
    if ((await frame.locator(selectors.resultCorrect).count()) > 0) {
      return 'correct';
    }
    if ((await frame.locator(selectors.resultIncorrect).count()) > 0) {
      return 'incorrect';
    }

    const hasScoringComponent =
      (await frame.locator(selectors.singleChoiceScoring).count()) > 0 ||
      (await frame.locator(selectors.multipleSelectionScoring).count()) > 0;
    return hasScoringComponent ? 'unknown' : undefined;
  }

  private async extractChoiceQuestion(
    component: Locator,
    questionType: ChoiceQuestionType,
  ): Promise<PageState> {
    const promptLocator = component.locator(selectors.prompt);
    if ((await promptLocator.count()) !== 1) {
      throw new SelectorContractError(
        'prompt_count_mismatch',
        'Expected exactly one prompt in the active question.',
      );
    }

    const prompt = (await promptLocator.innerText()).trim();
    const rows = component.locator(selectors.optionRows);
    const rowCount = await rows.count();
    if (rowCount < 2) {
      throw new SelectorContractError(
        'insufficient_options',
        'Expected at least two answer options.',
      );
    }

    const options: ChoiceOption[] = [];
    const locatorSnapshot = new Map<string, Locator>();

    for (let index = 0; index < rowCount; index += 1) {
      const row = rows.nth(index);
      const input = row.locator('input.form-check-input');
      const text = row.locator(selectors.optionTextWithinRow);

      if ((await input.count()) !== 1 || (await text.count()) !== 1) {
        throw new SelectorContractError(
          'option_contract_failed',
          `Option row ${index + 1} did not contain one input and one text element.`,
        );
      }

      const id = optionIdFromIndex(index);
      const optionText = (await text.innerText()).trim();
      if (optionText.length === 0) {
        throw new SelectorContractError(
          'option_text_empty',
          `Option row ${index + 1} had no readable text.`,
        );
      }
      options.push({
        id,
        text: optionText,
        disabled: await input.isDisabled(),
      });
      locatorSnapshot.set(id, input);
    }

    const question = createChoiceQuestion({
      questionType,
      prompt,
      options,
      hasImages: (await component.locator('img, canvas, svg').count()) > 0,
    });

    this.optionLocators = locatorSnapshot;
    this.currentRenderFingerprint = question.renderFingerprint;
    return { kind: 'choice_question', question };
  }

  private async readOptionalText(locator: Locator): Promise<string | undefined> {
    if ((await locator.count()) === 0) {
      return undefined;
    }
    const text = (await locator.first().innerText()).trim();
    return text.length > 0 ? text : undefined;
  }

  private clearOptionSnapshot(): void {
    this.optionLocators.clear();
    this.currentRenderFingerprint = undefined;
  }
}

export function optionIdFromIndex(index: number): string {
  if (!Number.isInteger(index) || index < 0) {
    throw new RangeError('Option index must be a non-negative integer.');
  }

  let value = index + 1;
  let id = '';
  while (value > 0) {
    value -= 1;
    id = String.fromCharCode(65 + (value % 26)) + id;
    value = Math.floor(value / 26);
  }
  return id;
}
