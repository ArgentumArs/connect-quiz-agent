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

export class SelectionContractError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'SelectionContractError';
  }
}

export interface SelectionResult {
  selectedOptionIds: string[];
  inputType: 'radio' | 'checkbox';
  changedControlCount: number;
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
    let lastUnsupportedState: Extract<PageState, { kind: 'unsupported_question' }> | undefined;

    do {
      const frames = await this.findRelevantFrames(page);

      if (frames.length > 1) {
        return { kind: 'unexpected', diagnosticCode: 'multiple_relevant_frames' };
      }

      if (frames.length === 1) {
        const state = await this.inspectFrame(frames[0]!);
        if (state.kind !== 'unsupported_question' || Date.now() >= deadline) {
          return state;
        }
        lastUnsupportedState = state;
      }

      if (Date.now() < deadline) {
        await page.waitForTimeout(Math.min(pollIntervalMs, deadline - Date.now()));
      }
    } while (Date.now() < deadline);

    if (lastUnsupportedState !== undefined) return lastUnsupportedState;

    const readyState = await page.evaluate(() => document.readyState);
    return readyState === 'loading'
      ? { kind: 'loading' }
      : { kind: 'unexpected', diagnosticCode: 'no_known_connect_surface' };
  }

  private async findRelevantFrames(page: Page): Promise<Frame[]> {
    const matches = await Promise.all(
      page.frames().map(async (frame) => {
        try {
          const visibleSurfaces = frame.locator(relevantSurfaceSelector).filter({ visible: true });
          return (await visibleSurfaces.count()) > 0 ? frame : undefined;
        } catch {
          return undefined;
        }
      }),
    );

    return matches.filter((frame): frame is Frame => frame !== undefined);
  }

  public async dismissKnownInformationalDialog(page: Page): Promise<boolean> {
    for (const frame of page.frames()) {
      const dialogs = frame.locator(selectors.blockingDialog).filter({ visible: true });
      for (let index = 0; index < (await dialogs.count()); index += 1) {
        const dialog = dialogs.nth(index);
        const description = await this.readOptionalText(dialog);
        if (!isAssignmentTipsDialog(description)) continue;

        const acknowledgement = dialog
          .getByRole('button', { name: 'Got It', exact: true })
          .filter({ visible: true });
        if ((await acknowledgement.count()) !== 1) return false;
        await acknowledgement.click();
        await dialog.waitFor({ state: 'hidden', timeout: 2_000 });
        return true;
      }
    }
    return false;
  }

  public async selectOptions(
    expectedRenderFingerprint: string,
    selectedOptionIds: string[],
  ): Promise<SelectionResult> {
    this.assertCurrentRender(expectedRenderFingerprint);
    const selected = new Set(selectedOptionIds);
    if (selected.size !== selectedOptionIds.length || selected.size === 0) {
      throw new SelectionContractError('Selection must contain unique option IDs.');
    }
    for (const id of selected) {
      if (!this.optionLocators.has(id)) {
        throw new SelectionContractError(`Unknown option ID: ${id}.`);
      }
    }

    const entries = [...this.optionLocators.entries()];
    const inputTypes = new Set(
      await Promise.all(entries.map(([, input]) => input.getAttribute('type'))),
    );
    if (inputTypes.size !== 1) {
      throw new SelectionContractError('Question inputs did not share one supported type.');
    }
    const inputType = [...inputTypes][0];
    if (inputType !== 'radio' && inputType !== 'checkbox') {
      throw new SelectionContractError('Question inputs were not radio buttons or checkboxes.');
    }
    if (inputType === 'radio' && selected.size !== 1) {
      throw new SelectionContractError('Single-choice selection requires exactly one option.');
    }

    const original = new Map<string, boolean>();
    for (const [id, input] of entries) {
      original.set(id, await input.isChecked());
      if (selected.has(id) && (await input.isDisabled())) {
        throw new SelectionContractError(`Selected option ${id} is disabled.`);
      }
    }

    let changedControlCount = 0;
    try {
      for (const [id, input] of entries) {
        const desired = selected.has(id);
        const checked = await input.isChecked();
        if (checked === desired) continue;
        if (await input.isDisabled()) {
          throw new SelectionContractError(`Option ${id} is disabled and cannot be changed.`);
        }
        changedControlCount += 1;
        if (desired) {
          await input.check({ force: true });
        } else if (inputType === 'checkbox') {
          await input.uncheck({ force: true });
        }
      }
      await this.assertCheckedSet(selected);
    } catch (error) {
      await this.restoreCheckedState(original, inputType);
      throw new SelectionContractError(
        `Selection failed and the prior checked state was restored: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }

    return { selectedOptionIds: [...selected], inputType, changedControlCount };
  }

  public async verifySelectedOptions(
    expectedRenderFingerprint: string,
    selectedOptionIds: string[],
  ): Promise<void> {
    this.assertCurrentRender(expectedRenderFingerprint);
    await this.assertCheckedSet(new Set(selectedOptionIds));
  }

  public async selectedOptionIds(expectedRenderFingerprint: string): Promise<string[]> {
    this.assertCurrentRender(expectedRenderFingerprint);
    const selected: string[] = [];
    for (const [id, input] of this.optionLocators) {
      if (await input.isChecked()) selected.push(id);
    }
    return selected;
  }

  public async clearCheckboxSelection(expectedRenderFingerprint: string): Promise<void> {
    this.assertCurrentRender(expectedRenderFingerprint);
    for (const input of this.optionLocators.values()) {
      if ((await input.getAttribute('type')) !== 'checkbox') {
        throw new SelectionContractError('Only checkbox selections can be cleared safely.');
      }
      if (await input.isChecked()) await input.uncheck();
    }
    await this.assertCheckedSet(new Set());
  }

  public async submitConfidence(
    page: Page,
    expectedRenderFingerprint: string,
    confidence: 'high' | 'medium' | 'low',
  ): Promise<void> {
    this.assertCurrentRender(expectedRenderFingerprint);
    const selector =
      confidence === 'high'
        ? selectors.confidenceHigh
        : confidence === 'medium'
          ? selectors.confidenceMedium
          : selectors.confidenceLow;
    const controls = page.locator(selector).filter({ visible: true });
    if ((await controls.count()) !== 1) {
      throw new SelectionContractError(`Expected one visible ${confidence} confidence control.`);
    }
    const control = controls.first();
    if (await control.isDisabled()) {
      throw new SelectionContractError(`${confidence} confidence control is disabled.`);
    }
    await control.click();
  }

  public async waitForConfidenceReady(
    page: Page,
    expectedRenderFingerprint: string,
    confidence: 'high' | 'medium' | 'low',
    timeoutMs: number,
  ): Promise<void> {
    this.assertCurrentRender(expectedRenderFingerprint);
    const selector =
      confidence === 'high'
        ? selectors.confidenceHigh
        : confidence === 'medium'
          ? selectors.confidenceMedium
          : selectors.confidenceLow;
    await this.waitForUniqueEnabledControl(page, selector, `${confidence} confidence`, timeoutMs);
  }

  public async clickNextQuestion(page: Page): Promise<void> {
    const controls = page.locator(selectors.nextQuestion).filter({ visible: true });
    if ((await controls.count()) !== 1) {
      throw new SelectionContractError('Expected one visible Next Question control.');
    }
    const control = controls.first();
    if (await control.isDisabled()) {
      throw new SelectionContractError('Next Question control is disabled.');
    }
    await control.click();
  }

  public async waitForNextQuestionReady(page: Page, timeoutMs: number): Promise<void> {
    await this.waitForUniqueEnabledControl(
      page,
      selectors.nextQuestion,
      'Next Question',
      timeoutMs,
    );
  }

  private async waitForUniqueEnabledControl(
    page: Page,
    selector: string,
    label: string,
    timeoutMs: number,
  ): Promise<void> {
    const deadline = Date.now() + Math.max(0, timeoutMs);
    let visibleCount: number;

    do {
      const controls = page.locator(selector).filter({ visible: true });
      visibleCount = await controls.count();
      if (visibleCount > 1) {
        throw new SelectionContractError(`Expected one visible ${label} control.`);
      }
      if (visibleCount === 1 && !(await controls.first().isDisabled())) return;
      if (Date.now() >= deadline) break;
      await page.waitForTimeout(Math.min(50, deadline - Date.now()));
    } while (Date.now() <= deadline);

    if (visibleCount !== 1) {
      throw new SelectionContractError(`Expected one visible ${label} control.`);
    }
    throw new SelectionContractError(`${label} control is disabled after the readiness timeout.`);
  }

  private async inspectFrame(frame: Frame): Promise<PageState> {
    try {
      const sessionError = frame.locator(selectors.sessionError).filter({ visible: true });
      if ((await sessionError.count()) > 0) {
        const message = await this.readOptionalText(frame.locator(selectors.sessionErrorBody));
        return { kind: 'session_expired', message: message ?? 'Session expired.' };
      }

      const correctness = await this.detectFeedback(frame);
      if (correctness !== undefined) {
        return { kind: 'feedback', result: correctness };
      }

      const dialogs = frame.locator(selectors.blockingDialog).filter({ visible: true });
      if ((await dialogs.count()) > 0) {
        const description = await this.readOptionalText(dialogs.first());
        return {
          kind: 'blocking_dialog',
          description: description ?? 'Blocking dialog detected.',
        };
      }

      const declaredProbeTypes = frame
        .locator(selectors.declaredProbeType)
        .filter({ visible: true });
      const declaredProbeTypeCount = await declaredProbeTypes.count();
      if (declaredProbeTypeCount > 1) {
        throw new SelectorContractError(
          'multiple_declared_probe_types',
          'Expected at most one declared probe type.',
        );
      }
      if (declaredProbeTypeCount === 1) {
        const classNames = await declaredProbeTypes.first().getAttribute('class');
        const declaredProbeType = classNames
          ?.split(/\s+/u)
          .find((className) => className.startsWith('awd-probe-type-'));
        const supportedProbeTypes = new Set([
          'awd-probe-type-multiple_choice',
          'awd-probe-type-multiple_select',
          'awd-probe-type-multiple_selection',
        ]);
        if (declaredProbeType !== undefined && !supportedProbeTypes.has(declaredProbeType)) {
          this.clearOptionSnapshot();
          return {
            kind: 'unsupported_question',
            detectedType: declaredProbeType.replace('awd-probe-type-', ''),
            reason: 'The declared Connect question type is not supported.',
          };
        }
      }

      const singleChoice = frame.locator(selectors.singleChoice).filter({ visible: true });
      const multipleSelection = frame
        .locator(selectors.multipleSelection)
        .filter({ visible: true });
      const singleChoiceCount = await singleChoice.count();
      const multipleSelectionCount = await multipleSelection.count();

      if (singleChoiceCount + multipleSelectionCount > 1) {
        throw new SelectorContractError(
          'multiple_question_components',
          'Expected exactly one active question component.',
        );
      }

      if (singleChoiceCount === 1) {
        return await this.extractChoiceQuestion(singleChoice, 'single_choice');
      }

      if (multipleSelectionCount === 1) {
        return await this.extractChoiceQuestion(multipleSelection, 'multiple_selection');
      }

      const activeProbe = frame.locator(selectors.activeProbe).filter({ visible: true });
      if ((await activeProbe.count()) === 1) {
        const legend = await this.readOptionalText(activeProbe.locator('legend').first());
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
    if ((await frame.locator(selectors.resultCorrect).filter({ visible: true }).count()) > 0) {
      return 'correct';
    }
    if ((await frame.locator(selectors.resultIncorrect).filter({ visible: true }).count()) > 0) {
      return 'incorrect';
    }

    const hasScoringComponent =
      (await frame.locator(selectors.singleChoiceScoring).filter({ visible: true }).count()) > 0 ||
      (await frame.locator(selectors.multipleSelectionScoring).filter({ visible: true }).count()) >
        0;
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

  private assertCurrentRender(expectedRenderFingerprint: string): void {
    if (
      this.currentRenderFingerprint === undefined ||
      this.currentRenderFingerprint !== expectedRenderFingerprint
    ) {
      throw new SelectionContractError('The live render fingerprint changed before the action.');
    }
  }

  private async assertCheckedSet(expected: Set<string>): Promise<void> {
    for (const [id, input] of this.optionLocators) {
      if ((await input.isChecked()) !== expected.has(id)) {
        throw new SelectionContractError(`Checked state verification failed for option ${id}.`);
      }
    }
  }

  private async restoreCheckedState(
    original: Map<string, boolean>,
    inputType: 'radio' | 'checkbox',
  ): Promise<void> {
    if (inputType === 'radio') return;
    for (const [id, input] of this.optionLocators) {
      const desired = original.get(id) ?? false;
      const checked = await input.isChecked().catch(() => desired);
      if (checked === desired) continue;
      await (desired ? input.check({ force: true }) : input.uncheck({ force: true })).catch(
        () => undefined,
      );
    }
  }

  private clearOptionSnapshot(): void {
    this.optionLocators.clear();
    this.currentRenderFingerprint = undefined;
  }
}

function isAssignmentTipsDialog(description: string | undefined): boolean {
  if (description === undefined) return false;
  const normalized = description.replace(/\s+/gu, ' ').trim();
  return normalized.startsWith('Assignment Tips ') && normalized.endsWith(' Got It');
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
