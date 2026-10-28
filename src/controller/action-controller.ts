import type { Page } from 'playwright';

import type { ConnectPageAdapter } from '../browser/connect-page-adapter.js';
import { formatInspectionSummary } from '../browser/live-inspection.js';
import { validateAnswerDecision } from '../domain/decision-validation.js';
import type { ChoiceQuestion, PageState, RunMode } from '../domain/types.js';
import type { AuditEventType, AuditSeverity } from '../logging/audit-logger.js';
import type { RunLedger } from '../logging/run-ledger.js';
import { CostBudget } from '../model/budget.js';
import { ProviderError } from '../model/errors.js';
import { toProviderQuestion } from '../model/question.js';
import type { AnswerRouter, RoutedAnswer } from '../model/types.js';
import { evaluateRunPolicy } from '../policy/run-policy.js';
import { formatSuggestion, type SuggestionIO } from './suggestion-controller.js';

export interface ActionAuditLogger {
  log(type: AuditEventType, data?: unknown, severity?: AuditSeverity): Promise<void>;
  pageInspectionData(state: PageState): unknown;
}

export interface ActionControllerOptions {
  mode: Extract<RunMode, 'select' | 'confirm'>;
  page: Page;
  adapter: ConnectPageAdapter;
  router: AnswerRouter;
  logger: ActionAuditLogger;
  ledger: RunLedger;
  io: SuggestionIO;
  runBudgetUsd: number;
  settleTimeoutMs: number;
}

export class ActionController {
  private readonly runBudget: CostBudget;

  public constructor(private readonly options: ActionControllerOptions) {
    this.runBudget = new CostBudget(options.runBudgetUsd);
  }

  public async run(): Promise<void> {
    const original = await this.inspectCurrentPage();
    if (original.kind !== 'choice_question') return this.pauseForState(original);
    const question = original.question;
    if (question.hasImages) return this.pause('image_dependent_question');
    this.options.ledger.recordInspection(question);

    const answer = await this.requestDecision(question);
    if (answer === undefined) return;

    const current = await this.inspectCurrentPage();
    if (!sameQuestionRender(question, current)) {
      return this.pause('render_changed_before_selection');
    }
    if (current.kind !== 'choice_question') return this.pauseForState(current);
    validateAnswerDecision(current.question, answer.decision);

    const policy = evaluateRunPolicy({
      mode: this.options.mode,
      decision: answer.decision,
      renderFingerprintMatches: true,
    });
    if (policy.action !== 'select' && policy.action !== 'confirm') {
      return this.pause(policy.reason);
    }

    const selection = await this.options.adapter.selectOptions(
      current.question.renderFingerprint,
      answer.decision.selectedOptionIds,
    );
    await this.options.adapter.verifySelectedOptions(
      current.question.renderFingerprint,
      answer.decision.selectedOptionIds,
    );
    this.options.ledger.recordSelection(current.question.contentFingerprint);
    await this.options.logger.log('options_selected', {
      contentFingerprint: current.question.contentFingerprint,
      renderFingerprint: current.question.renderFingerprint,
      selectedOptionIds: selection.selectedOptionIds,
      inputType: selection.inputType,
      mode: this.options.mode,
    });
    this.options.io.write(formatActionSummary(current.question, answer, this.options.mode));

    if (this.options.mode === 'select') {
      await this.finishSelectionOnly(current.question, selection.inputType);
      return;
    }
    await this.confirmSubmission(current.question, answer);
  }

  private async finishSelectionOnly(
    question: ChoiceQuestion,
    inputType: 'radio' | 'checkbox',
  ): Promise<void> {
    while (true) {
      const raw = await this.options.io.readCommand(
        inputType === 'checkbox' ? 'Command [clear, quit]: ' : 'Command [quit]: ',
      );
      const command = raw?.trim().toLocaleLowerCase('en-US') ?? 'quit';
      if (command === 'quit' || command === 'q') {
        this.options.ledger.complete();
        return;
      }
      if (command === 'clear' && inputType === 'checkbox') {
        await this.options.adapter.clearCheckboxSelection(question.renderFingerprint);
        await this.options.logger.log('selection_cleared', {
          contentFingerprint: question.contentFingerprint,
        });
        this.options.io.write('Checkbox selection cleared. No answer was submitted.');
        continue;
      }
      this.options.io.write(
        inputType === 'checkbox' ? 'Unknown command. Use clear or quit.' : 'Use quit.',
      );
    }
  }

  private async confirmSubmission(question: ChoiceQuestion, answer: RoutedAnswer): Promise<void> {
    const raw = await this.options.io.readCommand(
      `Type submit to click ${answer.decision.confidence.toUpperCase()} confidence exactly once, or cancel: `,
    );
    if (raw?.trim().toLocaleLowerCase('en-US') !== 'submit') {
      await this.options.logger.log('submission_cancelled', {
        contentFingerprint: question.contentFingerprint,
      });
      this.options.io.write('Submission cancelled. No confidence control was clicked.');
      this.options.ledger.complete();
      return;
    }

    const confirmed = await this.inspectCurrentPage();
    if (!sameQuestionRender(question, confirmed))
      return this.pause('render_changed_after_confirmation');
    await this.options.adapter.verifySelectedOptions(
      question.renderFingerprint,
      answer.decision.selectedOptionIds,
    );
    await this.options.adapter.waitForConfidenceReady(
      this.options.page,
      question.renderFingerprint,
      answer.decision.confidence,
      this.options.settleTimeoutMs,
    );
    const readyToSubmit = await this.inspectCurrentPage();
    if (!sameQuestionRender(question, readyToSubmit))
      return this.pause('render_changed_while_waiting_for_confidence');
    await this.options.adapter.verifySelectedOptions(
      question.renderFingerprint,
      answer.decision.selectedOptionIds,
    );
    this.options.ledger.markSubmissionPending(question.contentFingerprint);
    await this.options.logger.log('submission_pending', {
      contentFingerprint: question.contentFingerprint,
      renderFingerprint: question.renderFingerprint,
      confidence: answer.decision.confidence,
    });

    await this.options.adapter.submitConfidence(
      this.options.page,
      question.renderFingerprint,
      answer.decision.confidence,
    );
    const transition = await this.waitForTransition(question);
    if (transition === undefined) {
      await this.options.logger.log(
        'run_paused',
        {
          reason: 'ambiguous_submission_transition',
          contentFingerprint: question.contentFingerprint,
        },
        'warning',
      );
      this.options.io.write(
        'Submission state is ambiguous. The confidence control will not be clicked again.',
      );
      this.options.ledger.pauseRun();
      return;
    }

    this.options.ledger.markSubmissionVerified(question.contentFingerprint);
    await this.options.logger.log('submission_verified', {
      contentFingerprint: question.contentFingerprint,
      evidence: transition.kind,
    });
    this.options.ledger.markTransitionVerified(question.contentFingerprint);
    await this.options.logger.log('transition_verified', {
      contentFingerprint: question.contentFingerprint,
      evidence: transition.kind,
    });
    this.options.io.write(
      `Submission verified by ${transition.kind}. No next control was clicked.`,
    );
    this.options.ledger.complete();
  }

  private async waitForTransition(original: ChoiceQuestion): Promise<PageState | undefined> {
    const deadline = Date.now() + this.options.settleTimeoutMs;
    try {
      do {
        const state = await this.options.adapter.inspectPage(this.options.page);
        if (state.kind === 'feedback' || state.kind === 'completion') return state;
        if (
          state.kind === 'choice_question' &&
          state.question.contentFingerprint !== original.contentFingerprint
        ) {
          return state;
        }
        if (
          state.kind === 'session_expired' ||
          state.kind === 'blocking_dialog' ||
          state.kind === 'unexpected'
        ) {
          return undefined;
        }
        await this.options.page.waitForTimeout(100);
      } while (Date.now() < deadline);
    } catch {
      return undefined;
    }
    return undefined;
  }

  private async requestDecision(question: ChoiceQuestion): Promise<RoutedAnswer | undefined> {
    try {
      const providerQuestion = toProviderQuestion(question);
      this.runBudget.assertCanSpend(
        this.options.router.estimateMaximumCost(providerQuestion),
        this.options.router.budgetProvider,
      );
      const answer = await this.options.router.answer(providerQuestion);
      this.runBudget.record(answer.totalCostUsd);
      this.options.ledger.recordDecision(question.contentFingerprint);
      await this.options.logger.log('decision_received', {
        contentFingerprint: question.contentFingerprint,
        selectedOptionIds: answer.decision.selectedOptionIds,
        confidence: answer.decision.confidence,
        needsReview: answer.decision.needsReview,
        routeId: this.options.router.routeId,
        totalCostUsd: answer.totalCostUsd,
      });
      return answer;
    } catch (error) {
      const code = error instanceof ProviderError ? error.code : 'invalid_decision';
      await this.options.logger.log('model_request_failed', { code }, 'error');
      this.options.io.write(`Action mode paused: model decision failed (${code}).`);
      this.options.ledger.pauseRun();
      return undefined;
    }
  }

  private async inspectCurrentPage(): Promise<PageState> {
    let state = await this.options.adapter.inspectPage(this.options.page, {
      settleTimeoutMs: this.options.settleTimeoutMs,
    });
    if (state.kind === 'blocking_dialog') {
      const dismissed = await this.options.adapter.dismissKnownInformationalDialog(
        this.options.page,
      );
      if (dismissed) {
        await this.options.logger.log('informational_dialog_dismissed', {
          dialog: 'assignment_tips',
        });
        state = await this.options.adapter.inspectPage(this.options.page, {
          settleTimeoutMs: this.options.settleTimeoutMs,
        });
      }
    }
    await this.options.logger.log('page_inspected', this.options.logger.pageInspectionData(state));
    return state;
  }

  private async pauseForState(state: PageState): Promise<void> {
    this.options.io.write(formatInspectionSummary(state, false));
    await this.pause(state.kind);
  }

  private async pause(reason: string): Promise<void> {
    await this.options.logger.log('run_paused', { reason }, 'warning');
    this.options.ledger.pauseRun();
  }
}

function sameQuestionRender(original: ChoiceQuestion, current: PageState): boolean {
  return (
    current.kind === 'choice_question' &&
    current.question.contentFingerprint === original.contentFingerprint &&
    current.question.renderFingerprint === original.renderFingerprint
  );
}

function formatActionSummary(
  question: ChoiceQuestion,
  answer: RoutedAnswer,
  mode: 'select' | 'confirm',
): string {
  return [
    formatSuggestion(question, answer)
      .replace('No answer, confidence, or navigation controls were clicked.', '')
      .trimEnd(),
    `Mode: ${mode}`,
    'The listed option controls are selected and verified.',
    mode === 'select'
      ? 'No confidence, submit, or navigation control was clicked.'
      : 'Submission still requires the explicit terminal command: submit.',
  ].join('\n');
}
