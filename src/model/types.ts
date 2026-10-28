import type { AnswerDecision, ChoiceQuestionType } from '../domain/types.js';

export type ModelProviderName = 'mock' | 'gemini' | 'openai' | 'anthropic';
export type PricingTier = 'free' | 'paid';

export interface ProviderQuestionOption {
  id: string;
  text: string;
}

export interface ProviderQuestion {
  questionType: ChoiceQuestionType;
  prompt: string;
  options: ProviderQuestionOption[];
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  reasoningTokens: number;
}

export interface ProviderResult {
  decision: AnswerDecision;
  provider: ModelProviderName;
  model: string;
  pricingTier: PricingTier;
  usage: TokenUsage;
  latencyMs: number;
  estimatedCostUsd: number;
  attempts: number;
}

export interface AnswerProvider {
  readonly provider: ModelProviderName;
  readonly model: string;
  readonly pricingTier: PricingTier;
  answer(question: ProviderQuestion): Promise<ProviderResult>;
  estimateMaximumCost(question: ProviderQuestion): number;
}

export interface AnswerRouter {
  readonly routeId: string;
  readonly budgetProvider: ModelProviderName;
  answer(question: ProviderQuestion): Promise<RoutedAnswer>;
  estimateMaximumCost(question: ProviderQuestion): number;
}

export interface RoutedAnswer {
  decision: AnswerDecision;
  primary: ProviderResult | null;
  escalation: ProviderResult | null;
  escalated: boolean;
  disagreement: boolean;
  totalCostUsd: number;
}

export interface RawProviderResponse {
  candidate: unknown;
  usage: TokenUsage;
}
