import type { Page } from 'playwright';

import type { ConnectPageAdapter } from '../browser/connect-page-adapter.js';
import { validateAnswerDecision } from '../domain/decision-validation.js';
import type { ChoiceQuestion, PageState } from '../domain/types.js';
import type { AuditEventType, AuditSeverity } from '../logging/audit-logger.js';
import type { RunLedger } from '../logging/run-ledger.js';
import { CostBudget } from '../model/budget.js';
import { ProviderError } from '../model/errors.js';
import { toProviderQuestion } from '../model/question.js';
import type { AnswerRouter, RoutedAnswer } from '../model/types.js';
import { evaluateRunPolicy } from '../policy/run-policy.js';
import { formatSuggestion } from './suggestion-controller.js';

export interface AutoIO {
  write(message: string): void;
  stopRequested(): boolean;
  waitForManualResume(prompt: string): Promise<'resume' | 'stop'>;
}

export interface AutoAuditLogger {
  log(type: AuditEventType, data?: unknown, severity?: AuditSeverity): Promise<void>;
  pageInspectionData(state: PageState): unknown;
}

export interface AutoControllerOptions {
  page: Page;
  adapter: ConnectPageAdapter;
  router: AnswerRouter;
  logger: AutoAuditLogger;
  ledger: RunLedger;
  io: AutoIO;
  runBudgetUsd: number;
  settleTimeoutMs: number;
  maxQuestions: number;
  maxActions: number;
}

export class AutoController {
  private readonly runBudget: CostBudget;
  private readonly seen = new Map<string, number>();
  private actions = 0;
  private completedQuestions = 0;

  public constructor(private readonly options: AutoControllerOptions) {
    this.runBudget = new CostBudget(options.runBudgetUsd);
  }

  public async run(): Promise<void> {
    await this.options.logger.log('automatic_started', {
      maxQuestions: this.options.maxQuestions,
      maxActions: this.options.maxActions,
      runBudgetUsd: this.options.runBudgetUsd,
    });

    while (this.completedQuestions < this.options.maxQuestions) {
      if (await this.stopIfRequested()) return;
      let state = await this.inspectCurrentPage();
      if (state.kind === 'unsupported_question') {
        const resumed = await this.waitForManualResolution(state.detectedType);
        if (resumed === undefined) return;
        state = resumed;
      }
      if (state.kind === 'completion') {
        this.options.io.write('Automatic run completed: assignment completion detected.');
        this.options.ledger.complete();
        return;
      }
      if (state.kind !== 'choice_question') return this.pause(state.kind);
      if (state.question.hasImages) {
        const resumed = await this.waitForManualResolution(
          'image_dependent_question',
          state.question.renderFingerprint,
        );
        if (resumed === undefined) return;
        state = resumed;
        if (state.kind === 'completion') {
          this.options.io.write('Automatic run completed: assignment completion detected.');
          this.options.ledger.complete();
          return;
        }
        if (state.kind !== 'choice_question') return this.pause(state.kind);
      }
      const question = state.question;
      const occurrence = (this.seen.get(question.contentFingerprint) ?? 0) + 1;
      this.seen.set(question.contentFingerprint, occurrence);
      if (occurrence > 1) {
        await this.options.logger.log('repeated_question_observed', {
          contentFingerprint: question.contentFingerprint,
          renderFingerprint: question.renderFingerprint,
          occurrence,
        });
        this.options.io.write(
          `Repeated question detected (occurrence ${occurrence}); continuing with a fresh decision.`,
        );
      }
      this.options.ledger.recordInspection(question);

      const answer = await this.requestDecision(question);
      if (answer === undefined) return;
      if (await this.stopIfRequested(question.contentFingerprint)) return;

      const current = await this.inspectCurrentPage();
      if (!sameQuestionRender(question, current))
        return this.pause('render_changed_before_selection');
      if (current.kind !== 'choice_question') return this.pause(current.kind);
      validateAnswerDecision(current.question, answer.decision);
      if (
        (await this.options.adapter.selectedOptionIds(current.question.renderFingerprint)).length >
        0
      ) {
        return this.pause('preselected_options');
      }
      const policy = evaluateRunPolicy({
        mode: 'auto',
        decision: answer.decision,
        renderFingerprintMatches: true,
      });
      if (policy.action !== 'submit' || answer.disagreement) {
        const reason = answer.disagreement ? 'model_disagreement' : policy.reason;
        const resumed = await this.waitForManualResolution(
          reason,
          current.question.renderFingerprint,
          answer,
          current.question,
        );
        if (resumed === undefined) return;
        if (resumed.kind === 'completion') {
          this.options.io.write('Automatic run completed: assignment completion detected.');
          this.options.ledger.complete();
          return;
        }
        continue;
      }

      const projectedActions = answer.decision.selectedOptionIds.length + 1;
      if (this.actions + projectedActions > this.options.maxActions) {
        return this.limit('action_limit_before_selection');
      }
      const selection = await this.options.adapter.selectOptions(
        current.question.renderFingerprint,
        answer.decision.selectedOptionIds,
      );
      this.actions += selection.changedControlCount;
      this.options.ledger.recordSelection(current.question.contentFingerprint);
      await this.options.logger.log('options_selected', {
        contentFingerprint: current.question.contentFingerprint,
        selectedOptionIds: selection.selectedOptionIds,
        automatic: true,
        actionCount: this.actions,
      });
      if (await this.stopIfRequested(current.question.contentFingerprint)) return;

      const confirmed = await this.inspectCurrentPage();
      if (!sameQuestionRender(current.question, confirmed)) {
        return this.pause('render_changed_before_submission');
      }
      await this.options.adapter.verifySelectedOptions(
        current.question.renderFingerprint,
        answer.decision.selectedOptionIds,
      );
      await this.options.adapter.waitForConfidenceReady(
        this.options.page,
        current.question.renderFingerprint,
        answer.decision.confidence,
        this.options.settleTimeoutMs,
      );
      if (await this.stopIfRequested(current.question.contentFingerprint)) return;
      const readyToSubmit = await this.inspectCurrentPage();
      if (!sameQuestionRender(current.question, readyToSubmit)) {
        return this.pause('render_changed_while_waiting_for_confidence');
      }
      await this.options.adapter.verifySelectedOptions(
        current.question.renderFingerprint,
        answer.decision.selectedOptionIds,
      );
      this.options.ledger.markSubmissionPending(current.question.contentFingerprint);
      await this.options.logger.log('submission_pending', {
        contentFingerprint: current.question.contentFingerprint,
        confidence: answer.decision.confidence,
        automatic: true,
      });
      await this.options.adapter.submitConfidence(
        this.options.page,
        current.question.renderFingerprint,
        answer.decision.confidence,
      );
      this.actions += 1;

      const transition = await this.waitForTransition(current.question);
      if (transition === undefined) return this.pause('ambiguous_submission_transition');
      this.options.ledger.markSubmissionVerified(current.question.contentFingerprint);
      await this.options.logger.log('submission_verified', {
        contentFingerprint: current.question.contentFingerprint,
        evidence: transition.kind,
        result: transition.kind === 'feedback' ? transition.result : null,
        automatic: true,
      });
      this.options.ledger.markTransitionVerified(current.question.contentFingerprint);
      await this.options.logger.log('transition_verified', {
        contentFingerprint: current.question.contentFingerprint,
        evidence: transition.kind,
        result: transition.kind === 'feedback' ? transition.result : null,
        automatic: true,
      });
      this.completedQuestions += 1;
      this.options.io.write(
        `Verified automatic submission ${this.completedQuestions}/${this.options.maxQuestions}.`,
      );

      if (transition.kind === 'completion') {
        this.options.ledger.complete();
        return;
      }
      if (this.completedQuestions >= this.options.maxQuestions) {
        await this.limit('question_limit_reached', false);
        this.options.ledger.complete();
        return;
      }
      if (transition.kind === 'feedback') {
        if (await this.stopIfRequested()) return;
        if (this.actions + 1 > this.options.maxActions)
          return this.limit('action_limit_before_next');
        await this.options.adapter.waitForNextQuestionReady(
          this.options.page,
          this.options.settleTimeoutMs,
        );
        if (await this.stopIfRequested()) return;
        await this.options.adapter.clickNextQuestion(this.options.page);
        this.actions += 1;
        await this.options.logger.log('next_question_clicked', {
          previousContentFingerprint: current.question.contentFingerprint,
          actionCount: this.actions,
        });
        const nextSurface = await this.waitForNextSurface();
        if (nextSurface === undefined) {
          return this.pause('next_question_transition_ambiguous');
        }
        if (nextSurface === 'unsupported_question') {
          const resumed = await this.waitForManualResolution('unsupported_question');
          if (resumed === undefined) return;
          if (resumed.kind === 'completion') {
            this.options.io.write('Automatic run completed: assignment completion detected.');
            this.options.ledger.complete();
            return;
          }
          continue;
        }
        if (nextSurface !== 'advanced') return this.pause(nextSurface);
      }
    }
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
        disagreement: answer.disagreement,
        routeId: this.options.router.routeId,
        totalCostUsd: answer.totalCostUsd,
      });
      return answer;
    } catch (error) {
      const code = error instanceof ProviderError ? error.code : 'invalid_decision';
      await this.options.logger.log('model_request_failed', { code }, 'error');
      this.options.io.write(`Automatic run paused: model decision failed (${code}).`);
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
        if (['session_expired', 'blocking_dialog', 'unexpected'].includes(state.kind))
          return undefined;
        await this.options.page.waitForTimeout(100);
      } while (Date.now() < deadline);
    } catch {
      return undefined;
    }
    return undefined;
  }

  private async waitForNextSurface(): Promise<
    | 'advanced'
    | 'session_expired'
    | 'blocking_dialog'
    | 'unsupported_question'
    | 'unexpected'
    | undefined
  > {
    const deadline = Date.now() + this.options.settleTimeoutMs;
    try {
      do {
        const state = await this.options.adapter.inspectPage(this.options.page);
        if (state.kind === 'completion') return 'advanced';
        if (state.kind === 'choice_question') return 'advanced';
        if (
          state.kind === 'session_expired' ||
          state.kind === 'blocking_dialog' ||
          state.kind === 'unsupported_question' ||
          state.kind === 'unexpected'
        ) {
          return state.kind;
        }
        await this.options.page.waitForTimeout(100);
      } while (Date.now() < deadline);
    } catch {
      return undefined;
    }
    return undefined;
  }

  private async waitForManualResolution(
    detectedType: string,
    blockedRenderFingerprint?: string,
    suggestion?: RoutedAnswer,
    suggestionQuestion?: ChoiceQuestion,
  ): Promise<PageState | undefined> {
    await this.options.logger.log(
      'manual_handoff_started',
      {
        detectedType,
        selectedOptionIds: suggestion?.decision.selectedOptionIds ?? [],
        confidence: suggestion?.decision.confidence ?? null,
        needsReview: suggestion?.decision.needsReview ?? null,
        disagreement: suggestion?.disagreement ?? null,
        actionCount: this.actions,
        completedQuestions: this.completedQuestions,
      },
      'warning',
    );
    if (suggestion !== undefined && suggestionQuestion !== undefined) {
      this.options.io.write(
        [
          `Automatic submission paused for review (${detectedType}).`,
          formatSuggestion(suggestionQuestion, suggestion),
        ].join('\n'),
      );
    } else {
      this.options.io.write(
        `Unsupported question detected (${detectedType}). Automatic actions are paused.`,
      );
    }

    while (true) {
      const command = await this.options.io.waitForManualResume(
        'Answer, submit, and advance this question manually in the browser. Then type resume to continue auto mode, or stop to end: ',
      );
      if (command === 'stop') {
        await this.acknowledgeStop();
        return undefined;
      }

      const state = await this.inspectCurrentPage();
      if (state.kind === 'completion') {
        await this.options.logger.log('manual_handoff_resumed', {
          detectedType,
          nextState: 'completion',
        });
        return state;
      }
      if (
        state.kind === 'choice_question' &&
        !state.question.hasImages &&
        state.question.renderFingerprint !== blockedRenderFingerprint
      ) {
        await this.options.logger.log('manual_handoff_resumed', {
          detectedType,
          nextState: 'choice_question',
          contentFingerprint: state.question.contentFingerprint,
          renderFingerprint: state.question.renderFingerprint,
        });
        this.options.io.write('Supported question detected. Automatic mode resumed.');
        return state;
      }
      if (
        state.kind === 'session_expired' ||
        state.kind === 'blocking_dialog' ||
        state.kind === 'unexpected'
      ) {
        await this.pause(state.kind);
        return undefined;
      }
      this.options.io.write(
        'A supported next question is not visible yet. Finish the manual question and advance, then try resume again.',
      );
    }
  }

  private async stopIfRequested(fingerprint?: string): Promise<boolean> {
    if (!this.options.io.stopRequested()) return false;
    await this.acknowledgeStop(fingerprint);
    return true;
  }

  private async acknowledgeStop(fingerprint?: string): Promise<void> {
    await this.options.logger.log('automatic_stop_requested', {
      contentFingerprint: fingerprint ?? null,
      actionCount: this.actions,
      completedQuestions: this.completedQuestions,
    });
    this.options.io.write('Emergency stop acknowledged. No further browser action will occur.');
    this.options.ledger.pauseRun();
  }

  private async limit(reason: string, pause = true): Promise<void> {
    await this.options.logger.log('automatic_limit_reached', {
      reason,
      actionCount: this.actions,
      completedQuestions: this.completedQuestions,
    });
    this.options.io.write(`Automatic run stopped at configured limit (${reason}).`);
    if (pause) this.options.ledger.pauseRun();
  }

  private async pause(reason: string): Promise<void> {
    await this.options.logger.log(
      'run_paused',
      {
        reason,
        actionCount: this.actions,
        completedQuestions: this.completedQuestions,
      },
      'warning',
    );
    this.options.io.write(`Automatic run paused: ${reason}.`);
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
