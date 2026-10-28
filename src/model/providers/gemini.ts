import { GoogleGenAI } from '@google/genai';

import { ANSWER_SYSTEM_PROMPT } from '../prompt.js';
import { providerAnswerJsonSchema } from '../schemas.js';
import {
  StructuredAnswerProvider,
  type StructuredProviderOptions,
} from '../structured-provider.js';
import type { PricingTier, RawProviderResponse } from '../types.js';

export interface GeminiAnswerProviderOptions extends Omit<
  StructuredProviderOptions,
  'provider' | 'pricingTier'
> {
  apiKey: string;
  pricingTier: PricingTier;
  client?: GoogleGenAI;
}

export class GeminiAnswerProvider extends StructuredAnswerProvider {
  private readonly client: GoogleGenAI;

  public constructor(options: GeminiAnswerProviderOptions) {
    super({ ...options, provider: 'gemini' });
    this.client = options.client ?? new GoogleGenAI({ apiKey: options.apiKey });
  }

  protected async request(prompt: string, signal: AbortSignal): Promise<RawProviderResponse> {
    const interaction = await this.client.interactions.create(
      {
        model: this.model,
        system_instruction: ANSWER_SYSTEM_PROMPT,
        input: prompt,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: providerAnswerJsonSchema,
        },
        generation_config: {
          max_output_tokens: this.maxOutputTokens,
          thinking_level: 'minimal',
        },
        store: false,
      },
      { signal },
    );

    if (interaction.output_text === undefined || interaction.output_text === '') {
      throw new SyntaxError('Gemini returned no structured output.');
    }

    return {
      candidate: JSON.parse(interaction.output_text) as unknown,
      usage: {
        inputTokens: interaction.usage?.total_input_tokens ?? 0,
        outputTokens: interaction.usage?.total_output_tokens ?? 0,
        cachedInputTokens: 0,
        reasoningTokens: interaction.usage?.total_thought_tokens ?? 0,
      },
    };
  }
}
