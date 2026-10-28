import { ProviderError } from '../model/errors.js';
import { CostBudget } from '../model/budget.js';
import { ANSWER_PROMPT_VERSION } from '../model/prompt.js';
import { PRICE_CATALOG_VERSION } from '../model/pricing.js';
import type { AnswerProvider } from '../model/types.js';
import { exactOptionSetMatches, scoreCandidate } from './scoring.js';
import type {
  EvaluationCandidate,
  EvaluationDataset,
  EvaluationObservation,
  EvaluationReport,
} from './types.js';

export interface EvaluationBinding {
  candidate: EvaluationCandidate;
  provider: AnswerProvider;
}

export interface EvaluationRunOptions {
  stage: 'iteration' | 'release';
  dataset: EvaluationDataset;
  bindings: EvaluationBinding[];
  budgetUsd: number;
  now?: Date;
}

export async function runEvaluation(options: EvaluationRunOptions): Promise<EvaluationReport> {
  const requiredCount = options.stage === 'iteration' ? 30 : 100;
  if (options.dataset.items.length < requiredCount) {
    throw new Error(`${options.stage} evaluation requires at least ${requiredCount} items.`);
  }
  if (options.bindings.length === 0) throw new Error('Evaluation requires at least one provider.');

  const items = options.dataset.items.slice(0, requiredCount);
  const budget = new CostBudget(options.budgetUsd);
  const observations: EvaluationObservation[] = [];
  let complete = true;

  outer: for (const binding of options.bindings) {
    for (const item of items) {
      const question = {
        questionType: item.questionType,
        prompt: item.prompt,
        options: item.options,
      };
      try {
        budget.assertCanSpend(
          binding.provider.estimateMaximumCost(question),
          binding.provider.provider,
        );
        const result = await binding.provider.answer(question);
        budget.record(result.estimatedCostUsd);
        observations.push({
          itemId: item.id,
          candidateId: binding.candidate.id,
          questionType: item.questionType,
          status: exactOptionSetMatches(result.decision.selectedOptionIds, item.expectedOptionIds)
            ? 'correct'
            : 'incorrect',
          selectedOptionIds: result.decision.selectedOptionIds,
          confidence: result.decision.confidence,
          needsReview: result.decision.needsReview,
          usage: result.usage,
          latencyMs: result.latencyMs,
          costUsd: result.estimatedCostUsd,
          attempts: result.attempts,
          errorCode: null,
          escalated: false,
        });
      } catch (error) {
        if (error instanceof ProviderError && error.code === 'budget_exceeded') {
          complete = false;
          break outer;
        }
        observations.push(errorObservation(item, binding.candidate, error));
      }
    }
  }

  const candidates = options.bindings.map((binding) => binding.candidate);
  const expectedObservationCount = candidates.length * items.length;
  if (observations.length !== expectedObservationCount) complete = false;

  return {
    schemaVersion: 2,
    stage: options.stage,
    createdAt: (options.now ?? new Date()).toISOString(),
    datasetHash: options.dataset.hash,
    datasetItemCount: items.length,
    datasetTagCounts: options.dataset.tagCounts,
    promptVersion: ANSWER_PROMPT_VERSION,
    priceCatalogVersion: PRICE_CATALOG_VERSION,
    budgetLimitUsd: options.budgetUsd,
    paidCostUsd: budget.spent,
    complete,
    candidates,
    metrics: candidates.map((candidate) => scoreCandidate(candidate, observations)),
    observations,
  };
}

function errorObservation(
  item: EvaluationDataset['items'][number],
  candidate: EvaluationCandidate,
  error: unknown,
): EvaluationObservation {
  return {
    itemId: item.id,
    candidateId: candidate.id,
    questionType: item.questionType,
    status: 'error',
    selectedOptionIds: [],
    confidence: null,
    needsReview: null,
    usage: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, reasoningTokens: 0 },
    latencyMs: 0,
    costUsd: 0,
    attempts: 0,
    errorCode: error instanceof ProviderError ? error.code : 'evaluation_error',
    escalated: false,
  };
}
