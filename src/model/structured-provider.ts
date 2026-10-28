import { validateAnswerDecision, DecisionValidationError } from '../domain/decision-validation.js';
import { ProviderError, normalizeProviderError } from './errors.js';
import { buildQuestionPrompt } from './prompt.js';
import { estimateUsageCost, findModelPrice, type ModelPrice } from './pricing.js';
import { providerQuestionSchema } from './schemas.js';
import { executeWithRetry, type RetryOptions } from './retry.js';
import type {
  AnswerProvider,
  ModelProviderName,
  PricingTier,
  ProviderQuestion,
  ProviderResult,
  RawProviderResponse,
} from './types.js';

export interface StructuredProviderOptions {
  provider: ModelProviderName;
  model: string;
  pricingTier: PricingTier;
  timeoutMs: number;
  maxAttempts: number;
  maxOutputTokens: number;
  sleep?: RetryOptions['sleep'];
}

export abstract class StructuredAnswerProvider implements AnswerProvider {
  public readonly provider: ModelProviderName;
  public readonly model: string;
  public readonly pricingTier: PricingTier;
  protected readonly maxOutputTokens: number;
  private readonly modelPrice: ModelPrice;
  private readonly timeoutMs: number;
  private readonly maxAttempts: number;
  private readonly sleep: RetryOptions['sleep'];

  protected constructor(options: StructuredProviderOptions) {
    this.provider = options.provider;
    this.model = options.model;
    this.pricingTier = options.pricingTier;
    this.maxOutputTokens = options.maxOutputTokens;
    this.timeoutMs = options.timeoutMs;
    this.maxAttempts = options.maxAttempts;
    this.sleep = options.sleep;
    this.modelPrice = findModelPrice(this.provider, this.model, this.pricingTier);
  }

  public async answer(questionInput: ProviderQuestion): Promise<ProviderResult> {
    const question = providerQuestionSchema.parse(questionInput);
    const prompt = buildQuestionPrompt(question);
    const started = performance.now();

    const retryOptions: RetryOptions = {
      provider: this.provider,
      timeoutMs: this.timeoutMs,
      maxAttempts: this.maxAttempts,
    };
    if (this.sleep !== undefined) retryOptions.sleep = this.sleep;

    const response = await executeWithRetry(async (signal) => {
      try {
        const raw = await this.request(prompt, signal);
        const decision = validateAnswerDecision(
          {
            questionType: question.questionType,
            options: question.options.map(({ id }) => ({ id, disabled: false })),
          },
          raw.candidate,
        );
        return { raw, decision };
      } catch (error) {
        if (error instanceof DecisionValidationError || error instanceof SyntaxError) {
          throw new ProviderError(
            'invalid_response',
            this.provider,
            'The provider returned an invalid answer decision.',
            true,
            { cause: error },
          );
        }
        throw normalizeProviderError(this.provider, error);
      }
    }, retryOptions);

    return {
      decision: response.value.decision,
      provider: this.provider,
      model: this.model,
      pricingTier: this.pricingTier,
      usage: response.value.raw.usage,
      latencyMs: Math.round(performance.now() - started),
      estimatedCostUsd: estimateUsageCost(response.value.raw.usage, this.modelPrice),
      attempts: response.attempts,
    };
  }

  public estimateMaximumCost(questionInput: ProviderQuestion): number {
    const question = providerQuestionSchema.parse(questionInput);
    const inputTokens = Math.ceil((buildQuestionPrompt(question).length + 1_000) / 4);
    return estimateUsageCost(
      {
        inputTokens,
        outputTokens: this.maxOutputTokens,
        cachedInputTokens: 0,
        reasoningTokens: 0,
      },
      this.modelPrice,
    );
  }

  protected abstract request(prompt: string, signal: AbortSignal): Promise<RawProviderResponse>;
}
