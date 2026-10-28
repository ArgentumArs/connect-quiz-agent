import { ProviderError } from './errors.js';
import type {
  AnswerProvider,
  AnswerRouter,
  ProviderQuestion,
  ProviderResult,
  RoutedAnswer,
} from './types.js';
import { CostBudget } from './budget.js';

const negationPattern = /\b(?:not|except|least|incorrect|false)\b/iu;

export class RiskGatedAnswerRouter implements AnswerRouter {
  public readonly budgetProvider;

  public constructor(
    private readonly primary: AnswerProvider,
    private readonly escalation: AnswerProvider,
    private readonly perQuestionBudgetUsd: number,
    public readonly routeId: string = `${primary.provider}/${primary.model}->${escalation.provider}/${escalation.model}`,
  ) {
    this.budgetProvider = primary.provider;
  }

  public estimateMaximumCost(question: ProviderQuestion): number {
    return (
      this.primary.estimateMaximumCost(question) + this.escalation.estimateMaximumCost(question)
    );
  }

  public async answer(question: ProviderQuestion): Promise<RoutedAnswer> {
    const budget = new CostBudget(this.perQuestionBudgetUsd);
    let primaryResult: ProviderResult | null = null;

    try {
      budget.assertCanSpend(this.primary.estimateMaximumCost(question), this.primary.provider);
      primaryResult = await this.primary.answer(question);
      budget.record(primaryResult.estimatedCostUsd);
    } catch (error) {
      if (!(error instanceof ProviderError) || !canEscalateAfter(error)) throw error;
    }

    const shouldEscalate =
      primaryResult === null || hasObjectiveRisk(question) || isUncertain(primaryResult);

    if (!shouldEscalate && primaryResult !== null) {
      return {
        decision: primaryResult.decision,
        primary: primaryResult,
        escalation: null,
        escalated: false,
        disagreement: false,
        totalCostUsd: budget.spent,
      };
    }

    budget.assertCanSpend(this.escalation.estimateMaximumCost(question), this.escalation.provider);
    const escalationResult = await this.escalation.answer(question);
    budget.record(escalationResult.estimatedCostUsd);

    if (primaryResult === null) {
      return {
        decision: escalationResult.decision,
        primary: null,
        escalation: escalationResult,
        escalated: true,
        disagreement: false,
        totalCostUsd: budget.spent,
      };
    }

    const agreement = decisionsAgree(primaryResult, escalationResult);
    return {
      decision: agreement
        ? escalationResult.decision
        : {
            selectedOptionIds: primaryResult.decision.selectedOptionIds,
            confidence: 'low',
            needsReview: true,
          },
      primary: primaryResult,
      escalation: escalationResult,
      escalated: true,
      disagreement: !agreement,
      totalCostUsd: budget.spent,
    };
  }
}

export class SingleAnswerRouter implements AnswerRouter {
  public readonly budgetProvider;

  public constructor(
    private readonly provider: AnswerProvider,
    private readonly perQuestionBudgetUsd: number,
    public readonly routeId: string = `${provider.provider}/${provider.model}`,
  ) {
    this.budgetProvider = provider.provider;
  }

  public estimateMaximumCost(question: ProviderQuestion): number {
    return this.provider.estimateMaximumCost(question);
  }

  public async answer(question: ProviderQuestion): Promise<RoutedAnswer> {
    const budget = new CostBudget(this.perQuestionBudgetUsd);
    budget.assertCanSpend(this.provider.estimateMaximumCost(question), this.provider.provider);
    const primary = await this.provider.answer(question);
    budget.record(primary.estimatedCostUsd);
    return {
      decision: primary.decision,
      primary,
      escalation: null,
      escalated: false,
      disagreement: false,
      totalCostUsd: budget.spent,
    };
  }
}

export function hasObjectiveRisk(question: ProviderQuestion): boolean {
  return (
    question.questionType === 'multiple_selection' ||
    negationPattern.test(question.prompt) ||
    hasNearDuplicateOptions(question)
  );
}

function isUncertain(result: ProviderResult): boolean {
  return result.decision.confidence !== 'high' || result.decision.needsReview;
}

function decisionsAgree(left: ProviderResult, right: ProviderResult): boolean {
  const leftIds = [...left.decision.selectedOptionIds].sort();
  const rightIds = [...right.decision.selectedOptionIds].sort();
  return leftIds.length === rightIds.length && leftIds.every((id, index) => id === rightIds[index]);
}

function hasNearDuplicateOptions(question: ProviderQuestion): boolean {
  const normalized = question.options.map((option) => normalizeComparisonText(option.text));
  for (let left = 0; left < normalized.length; left += 1) {
    for (let right = left + 1; right < normalized.length; right += 1) {
      const first = normalized[left];
      const second = normalized[right];
      if (first === undefined || second === undefined) continue;
      if (first === second || tokenSimilarity(first, second) >= 0.8) return true;
    }
  }
  return false;
}

function normalizeComparisonText(value: string): string {
  return value
    .toLocaleLowerCase('en-US')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function tokenSimilarity(left: string, right: string): number {
  const leftTokens = new Set(left.split(' ').filter(Boolean));
  const rightTokens = new Set(right.split(' ').filter(Boolean));
  const union = new Set([...leftTokens, ...rightTokens]);
  if (union.size === 0) return 1;
  let intersection = 0;
  for (const token of leftTokens) if (rightTokens.has(token)) intersection += 1;
  return intersection / union.size;
}

function canEscalateAfter(error: ProviderError): boolean {
  return ['invalid_response', 'rate_limited', 'request_timeout', 'provider_unavailable'].includes(
    error.code,
  );
}
