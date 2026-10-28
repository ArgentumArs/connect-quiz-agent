import OpenAI from 'openai';
import { zodTextFormat } from 'openai/helpers/zod';

import { ANSWER_SYSTEM_PROMPT } from '../prompt.js';
import { providerAnswerSchema } from '../schemas.js';
import {
  StructuredAnswerProvider,
  type StructuredProviderOptions,
} from '../structured-provider.js';
import type { RawProviderResponse } from '../types.js';

export interface OpenAIAnswerProviderOptions extends Omit<
  StructuredProviderOptions,
  'provider' | 'pricingTier'
> {
  apiKey: string;
  client?: OpenAI;
}

export class OpenAIAnswerProvider extends StructuredAnswerProvider {
  private readonly client: OpenAI;

  public constructor(options: OpenAIAnswerProviderOptions) {
    super({ ...options, provider: 'openai', pricingTier: 'paid' });
    this.client = options.client ?? new OpenAI({ apiKey: options.apiKey, maxRetries: 0 });
  }

  protected async request(prompt: string, signal: AbortSignal): Promise<RawProviderResponse> {
    const response = await this.client.responses.parse(
      {
        model: this.model,
        input: [
          { role: 'system', content: ANSWER_SYSTEM_PROMPT },
          { role: 'user', content: prompt },
        ],
        text: {
          format: zodTextFormat(providerAnswerSchema, 'answer_decision'),
        },
        max_output_tokens: this.maxOutputTokens,
        reasoning: { effort: 'none' },
        store: false,
      },
      { signal },
    );

    if (response.output_parsed === null) {
      throw new SyntaxError('OpenAI returned no parsed structured output.');
    }

    return {
      candidate: response.output_parsed,
      usage: {
        inputTokens: response.usage?.input_tokens ?? 0,
        outputTokens: response.usage?.output_tokens ?? 0,
        cachedInputTokens: response.usage?.input_tokens_details.cached_tokens ?? 0,
        reasoningTokens: response.usage?.output_tokens_details.reasoning_tokens ?? 0,
      },
    };
  }
}
