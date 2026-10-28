import {
  StructuredAnswerProvider,
  type StructuredProviderOptions,
} from '../structured-provider.js';
import type { ProviderQuestion, RawProviderResponse, TokenUsage } from '../types.js';

export interface MockAnswerProviderOptions extends Omit<
  StructuredProviderOptions,
  'provider' | 'model' | 'pricingTier' | 'timeoutMs' | 'maxAttempts' | 'maxOutputTokens'
> {
  decide: (question: ProviderQuestion) => unknown;
  usage?: TokenUsage;
}

export class MockAnswerProvider extends StructuredAnswerProvider {
  private currentQuestion: ProviderQuestion | undefined;

  public constructor(private readonly mockOptions: MockAnswerProviderOptions) {
    super({
      provider: 'mock',
      model: 'mock-answer-v1',
      pricingTier: 'free',
      timeoutMs: 1_000,
      maxAttempts: 1,
      maxOutputTokens: 256,
      ...(mockOptions.sleep === undefined ? {} : { sleep: mockOptions.sleep }),
    });
  }

  public override async answer(question: ProviderQuestion) {
    this.currentQuestion = question;
    try {
      return await super.answer(question);
    } finally {
      this.currentQuestion = undefined;
    }
  }

  protected async request(): Promise<RawProviderResponse> {
    if (this.currentQuestion === undefined)
      throw new Error('Mock provider question is unavailable.');
    return {
      candidate: await this.mockOptions.decide(this.currentQuestion),
      usage: this.mockOptions.usage ?? {
        inputTokens: 0,
        outputTokens: 0,
        cachedInputTokens: 0,
        reasoningTokens: 0,
      },
    };
  }
}
