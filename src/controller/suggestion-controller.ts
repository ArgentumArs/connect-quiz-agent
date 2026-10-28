import type { Page } from 'playwright';

import type { ConnectPageAdapter } from '../browser/connect-page-adapter.js';
import { formatInspectionSummary } from '../browser/live-inspection.js';
import { validateAnswerDecision } from '../domain/decision-validation.js';
import type { ChoiceQuestion, PageState } from '../domain/types.js';
import type { AuditEventType, AuditSeverity } from '../logging/audit-logger.js';
import type { RunLedger } from '../logging/run-ledger.js';
import { CostBudget } from '../model/budget.js';
import { ProviderError } from '../model/errors.js';
import { toProviderQuestion } from '../model/question.js';
import type { AnswerRouter, ProviderResult, RoutedAnswer } from '../model/types.js';

export interface SuggestionIO {
  write(message: string): void;
  readCommand(prompt: string): Promise<string | null>;
  close?(): void;
}

export interface SuggestionAuditLogger {
  log(type: AuditEventType, data?: unknown, severity?: AuditSeverity): Promise<void>;
  pageInspectionData(state: PageState): unknown;
}

export interface SuggestionControllerOptions {
  page: Page;
  adapter: ConnectPageAdapter;
  router: AnswerRouter;
  logger: SuggestionAuditLogger;
  ledger: RunLedger;
  io: SuggestionIO;
  maxQuestions: number;
  runBudgetUsd: number;
  settleTimeoutMs: number;
}

interface CachedSuggestion {
  question: ChoiceQuestion;
  answer: RoutedAnswer;
}

export class SuggestionController {
  private readonly cache = new Map<string, CachedSuggestion>();
  private readonly seenQuestions = new Set<string>();
  private readonly runBudget: CostBudget;

  public constructor(private readonly options: SuggestionControllerOptions) {
    this.runBudget = new CostBudget(options.runBudgetUsd);
  }

  public async run(): Promise<void> {
    let forceRetry = false;

    while (true) {
      const state = await this.inspectCurrentPage();
      if (state.kind !== 'choice_question') {
        this.options.io.write(formatInspectionSummary(state, false));
        this.options.ledger.pauseRun();
        await this.options.logger.log('run_paused', { reason: state.kind }, 'warning');
        return;
      }

      const question = state.question;
      if (question.hasImages) {
        this.options.io.write(
          'Suggestion session paused: image-dependent questions are outside v1 support.',
        );
        this.options.ledger.pauseRun();
        await this.options.logger.log(
          'run_paused',
          { reason: 'image_dependent_question', contentFingerprint: question.contentFingerprint },
          'warning',
        );
        return;
      }
      if (
        !this.seenQuestions.has(question.contentFingerprint) &&
        this.seenQuestions.size >= this.options.maxQuestions
      ) {
        this.options.io.write('Suggestion session paused: maximum unique-question limit reached.');
        this.options.ledger.pauseRun();
        await this.options.logger.log(
          'run_paused',
          { reason: 'maximum_questions_reached', maxQuestions: this.options.maxQuestions },
          'warning',
        );
        return;
      }
      this.seenQuestions.add(question.contentFingerprint);
      this.options.ledger.recordInspection(question);

      let suggestion = forceRetry ? undefined : this.cache.get(question.renderFingerprint);
      if (suggestion === undefined) {
        suggestion = await this.requestSuggestion(question, forceRetry);
        if (suggestion === undefined) return;

        const confirmed = await this.inspectCurrentPage();
        if (!sameQuestionRender(question, confirmed)) {
          await this.options.logger.log(
            'suggestion_stale',
            {
              originalContentFingerprint: question.contentFingerprint,
              originalRenderFingerprint: question.renderFingerprint,
              currentKind: confirmed.kind,
              currentContentFingerprint:
                confirmed.kind === 'choice_question' ? confirmed.question.contentFingerprint : null,
              currentRenderFingerprint:
                confirmed.kind === 'choice_question' ? confirmed.question.renderFingerprint : null,
            },
            'warning',
          );
          this.options.io.write(
            'Suggestion discarded because the visible question changed while the model was answering.',
          );
          forceRetry = await this.nextCommand();
          if (forceRetry === false && this.shouldQuit) return;
          continue;
        }
        if (confirmed.kind !== 'choice_question') {
          throw new Error('Confirmed question state was unexpectedly unavailable.');
        }
        suggestion = { question: confirmed.question, answer: suggestion.answer };
        this.cache.set(confirmed.question.renderFingerprint, suggestion);
      }

      try {
        validateAnswerDecision(suggestion.question, suggestion.answer.decision);
      } catch (error) {
        await this.failModelRequest(error);
        return;
      }

      const warning = suggestionNeedsWarning(suggestion.answer);
      this.options.io.write(formatSuggestion(suggestion.question, suggestion.answer));
      await this.options.logger.log(
        'suggestion_displayed',
        suggestionAuditData(question, suggestion.answer),
      );
      if (warning) {
        await this.options.logger.log(
          'suggestion_review_required',
          {
            contentFingerprint: question.contentFingerprint,
            selectedOptionIds: suggestion.answer.decision.selectedOptionIds,
            confidence: suggestion.answer.decision.confidence,
            needsReview: suggestion.answer.decision.needsReview,
            disagreement: suggestion.answer.disagreement,
          },
          'warning',
        );
      }

      forceRetry = await this.nextCommand();
      if (forceRetry === false && this.shouldQuit) return;
    }
  }

  private shouldQuit = false;

  private async nextCommand(): Promise<boolean> {
    while (true) {
      const raw = await this.options.io.readCommand('Command [Enter=refresh, retry, quit]: ');
      if (raw === null) {
        this.options.ledger.complete();
        this.shouldQuit = true;
        return false;
      }
      const command = raw.trim().toLocaleLowerCase('en-US');
      if (command === 'quit' || command === 'q') {
        this.options.ledger.complete();
        this.shouldQuit = true;
        return false;
      }
      if (command === '' || command === 'refresh') return false;
      if (command === 'retry') {
        await this.options.logger.log('suggestion_retry_requested', {});
        return true;
      }
      this.options.io.write('Unknown command. Use refresh, retry, or quit.');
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

  private async requestSuggestion(
    question: ChoiceQuestion,
    retry: boolean,
  ): Promise<CachedSuggestion | undefined> {
    let providerQuestion;
    try {
      providerQuestion = toProviderQuestion(question);
      const estimate = this.options.router.estimateMaximumCost(providerQuestion);
      this.runBudget.assertCanSpend(estimate, this.options.router.budgetProvider);
      const answer = await this.options.router.answer(providerQuestion);
      this.runBudget.record(answer.totalCostUsd);
      this.options.ledger.recordDecision(question.contentFingerprint);
      await this.options.logger.log('decision_received', suggestionAuditData(question, answer));
      return { question, answer };
    } catch (error) {
      if (error instanceof ProviderError && error.code === 'budget_exceeded') {
        await this.options.logger.log(
          'model_budget_exhausted',
          {
            routeId: this.options.router.routeId,
            retry,
            spentUsd: this.runBudget.spent,
            remainingUsd: this.runBudget.remaining,
          },
          'warning',
        );
        this.options.io.write('Suggestion session paused: live model budget exhausted.');
        this.options.ledger.pauseRun();
        return undefined;
      }
      await this.failModelRequest(error);
      return undefined;
    }
  }

  private async failModelRequest(error: unknown): Promise<void> {
    const code = error instanceof ProviderError ? error.code : 'invalid_decision';
    await this.options.logger.log(
      'model_request_failed',
      { code, routeId: this.options.router.routeId },
      'error',
    );
    this.options.io.write(`Suggestion session paused: model decision failed (${code}).`);
    this.options.ledger.pauseRun();
  }
}

export function formatSuggestion(question: ChoiceQuestion, answer: RoutedAnswer): string {
  const options = new Map(question.options.map((option) => [option.id, option.text]));
  const selected = answer.decision.selectedOptionIds.map(
    (id) => `${id} — ${options.get(id) ?? '[unknown option]'}`,
  );
  const path = [formatProviderResult(answer.primary), formatProviderResult(answer.escalation)]
    .filter((value): value is string => value !== undefined)
    .join(' -> ');
  const attempts = (answer.primary?.attempts ?? 0) + (answer.escalation?.attempts ?? 0);
  const latency = (answer.primary?.latencyMs ?? 0) + (answer.escalation?.latencyMs ?? 0);
  const lines = [
    'Suggested answer:',
    ...selected.map((value) => `  ${value}`),
    `Confidence: ${answer.decision.confidence}`,
    `Review required: ${answer.decision.needsReview ? 'yes' : 'no'}`,
    `Route: ${path}`,
    `Escalated: ${answer.escalated ? 'yes' : 'no'}`,
    `Model disagreement: ${answer.disagreement ? 'yes' : 'no'}`,
    `Attempts: ${attempts}`,
    `Latency: ${latency} ms`,
    `Estimated cost: $${answer.totalCostUsd.toFixed(6)}`,
  ];
  if (suggestionNeedsWarning(answer)) {
    lines.push('WARNING: This suggestion is tentative and requires human review.');
  }
  lines.push('No answer, confidence, or navigation controls were clicked.');
  return lines.join('\n');
}

function sameQuestionRender(original: ChoiceQuestion, current: PageState): boolean {
  return (
    current.kind === 'choice_question' &&
    current.question.contentFingerprint === original.contentFingerprint &&
    current.question.renderFingerprint === original.renderFingerprint
  );
}

function suggestionNeedsWarning(answer: RoutedAnswer): boolean {
  return (
    answer.decision.confidence !== 'high' || answer.decision.needsReview || answer.disagreement
  );
}

function formatProviderResult(result: ProviderResult | null): string | undefined {
  return result === null ? undefined : `${result.provider}/${result.model}`;
}

function suggestionAuditData(question: ChoiceQuestion, answer: RoutedAnswer) {
  return {
    contentFingerprint: question.contentFingerprint,
    renderFingerprint: question.renderFingerprint,
    selectedOptionIds: answer.decision.selectedOptionIds,
    confidence: answer.decision.confidence,
    needsReview: answer.decision.needsReview,
    route: {
      primary: auditProviderResult(answer.primary),
      escalation: auditProviderResult(answer.escalation),
      escalated: answer.escalated,
      disagreement: answer.disagreement,
    },
    totalCostUsd: answer.totalCostUsd,
  };
}

function auditProviderResult(result: ProviderResult | null) {
  if (result === null) return null;
  return {
    provider: result.provider,
    model: result.model,
    pricingTier: result.pricingTier,
    usage: result.usage,
    latencyMs: result.latencyMs,
    estimatedCostUsd: result.estimatedCostUsd,
    attempts: result.attempts,
  };
}
