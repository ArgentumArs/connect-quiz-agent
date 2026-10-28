import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';

import { ANSWER_SYSTEM_PROMPT } from '../prompt.js';
import { providerAnswerSchema } from '../schemas.js';
import {
  StructuredAnswerProvider,
  type StructuredProviderOptions,
} from '../structured-provider.js';
import type { RawProviderResponse } from '../types.js';

export interface AnthropicAnswerProviderOptions extends Omit<
  StructuredProviderOptions,
  'provider' | 'pricingTier'
> {
  apiKey: string;
  client?: Anthropic;
}

export class AnthropicAnswerProvider extends StructuredAnswerProvider {
  private readonly client: Anthropic;

  public constructor(options: AnthropicAnswerProviderOptions) {
    super({ ...options, provider: 'anthropic', pricingTier: 'paid' });
    this.client = options.client ?? new Anthropic({ apiKey: options.apiKey, maxRetries: 0 });
  }

  protected async request(prompt: string, signal: AbortSignal): Promise<RawProviderResponse> {
    const response = await this.client.messages.parse(
      {
        model: this.model,
        max_tokens: this.maxOutputTokens,
        system: ANSWER_SYSTEM_PROMPT,
        messages: [{ role: 'user', content: prompt }],
        output_config: {
          format: zodOutputFormat(providerAnswerSchema),
        },
      },
      { signal },
    );

    if (response.parsed_output === null) {
      throw new SyntaxError('Anthropic returned no parsed structured output.');
    }

    return {
      candidate: response.parsed_output,
      usage: {
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
        cachedInputTokens: response.usage.cache_read_input_tokens ?? 0,
        reasoningTokens: response.usage.output_tokens_details?.thinking_tokens ?? 0,
      },
    };
  }
}
