import type { AppConfig, EvaluationSecrets } from '../config.js';
import type { EvaluationCandidate } from '../evaluation/types.js';
import type { ApprovedModelPolicy } from './approved-policy.js';
import { AnthropicAnswerProvider } from './providers/anthropic.js';
import { GeminiAnswerProvider } from './providers/gemini.js';
import { OpenAIAnswerProvider } from './providers/openai.js';
import { RiskGatedAnswerRouter, SingleAnswerRouter } from './router.js';
import type { AnswerProvider, AnswerRouter, ModelProviderName } from './types.js';

export function createApprovedAnswerRouter(
  config: AppConfig,
  policy: ApprovedModelPolicy,
): AnswerRouter {
  const primary = createLiveProvider(policy.primary, config);
  if (policy.kind === 'single') {
    return new SingleAnswerRouter(primary, config.LIVE_QUESTION_BUDGET_USD, policy.routeId);
  }
  const escalation = createLiveProvider(policy.escalation, config);
  return new RiskGatedAnswerRouter(
    primary,
    escalation,
    config.LIVE_QUESTION_BUDGET_USD,
    policy.routeId,
  );
}

export function createEvaluationProvider(
  candidate: EvaluationCandidate,
  config: AppConfig,
  secrets: EvaluationSecrets,
): AnswerProvider {
  const common = {
    model: candidate.model,
    timeoutMs: config.MODEL_REQUEST_TIMEOUT_MS,
    maxAttempts: config.MODEL_MAX_ATTEMPTS,
    maxOutputTokens: config.MODEL_MAX_OUTPUT_TOKENS,
  };

  switch (candidate.provider) {
    case 'gemini': {
      const apiKey =
        candidate.pricingTier === 'free'
          ? requireFreeEvaluationKey(config, secrets)
          : requireKey('gemini', config.GEMINI_API_KEY);
      return new GeminiAnswerProvider({
        ...common,
        apiKey,
        pricingTier: candidate.pricingTier,
      });
    }
    case 'openai':
      return new OpenAIAnswerProvider({
        ...common,
        apiKey: requireKey('openai', config.OPENAI_API_KEY),
      });
    case 'anthropic':
      return new AnthropicAnswerProvider({
        ...common,
        apiKey: requireKey('anthropic', config.ANTHROPIC_API_KEY),
      });
    case 'mock':
      throw new Error('Mock providers require an explicit deterministic decision function.');
  }
}

function createLiveProvider(candidate: EvaluationCandidate, config: AppConfig): AnswerProvider {
  if (candidate.pricingTier !== 'paid') {
    throw new Error('Live suggestion providers must use a paid API tier.');
  }
  const common = {
    model: candidate.model,
    timeoutMs: config.MODEL_REQUEST_TIMEOUT_MS,
    maxAttempts: config.MODEL_MAX_ATTEMPTS,
    maxOutputTokens: config.MODEL_MAX_OUTPUT_TOKENS,
  };

  switch (candidate.provider) {
    case 'gemini':
      return new GeminiAnswerProvider({
        ...common,
        apiKey: requireKey('gemini', config.GEMINI_API_KEY),
        pricingTier: 'paid',
      });
    case 'openai':
      return new OpenAIAnswerProvider({
        ...common,
        apiKey: requireKey('openai', config.OPENAI_API_KEY),
      });
    case 'anthropic':
      return new AnthropicAnswerProvider({
        ...common,
        apiKey: requireKey('anthropic', config.ANTHROPIC_API_KEY),
      });
    case 'mock':
      throw new Error('Mock candidates cannot be used by the live suggestion factory.');
  }
}

function requireFreeEvaluationKey(config: AppConfig, secrets: EvaluationSecrets): string {
  if (!config.ALLOW_FREE_TIER_EVAL) {
    throw new Error('Free-tier evaluation requires ALLOW_FREE_TIER_EVAL=true.');
  }
  return requireKey('gemini evaluation', secrets.GEMINI_EVAL_API_KEY);
}

function requireKey(provider: ModelProviderName | 'gemini evaluation', value: string): string {
  if (value === '') throw new Error(`Missing API key for ${provider}.`);
  return value;
}
