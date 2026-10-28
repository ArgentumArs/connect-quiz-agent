import type Anthropic from '@anthropic-ai/sdk';
import type { GoogleGenAI } from '@google/genai';
import type OpenAI from 'openai';
import { describe, expect, it, vi } from 'vitest';

import { AnthropicAnswerProvider } from '../../src/model/providers/anthropic.js';
import { GeminiAnswerProvider } from '../../src/model/providers/gemini.js';
import { OpenAIAnswerProvider } from '../../src/model/providers/openai.js';

const question = {
  questionType: 'single_choice' as const,
  prompt: 'Prompt',
  options: [
    { id: 'a', text: 'Alpha' },
    { id: 'b', text: 'Beta' },
  ],
};
const answer = { selectedOptionIds: ['a'], confidence: 'high' as const, needsReview: false };
const common = {
  apiKey: 'test-only',
  model: '',
  timeoutMs: 1_000,
  maxAttempts: 1,
  maxOutputTokens: 256,
};

describe('provider SDK adapters', () => {
  it('uses OpenAI structured output with storage disabled', async () => {
    const parse = vi.fn().mockResolvedValue({
      output_parsed: answer,
      usage: {
        input_tokens: 10,
        output_tokens: 3,
        input_tokens_details: { cached_tokens: 2 },
        output_tokens_details: { reasoning_tokens: 1 },
      },
    });
    const client = { responses: { parse } } as unknown as OpenAI;
    const provider = new OpenAIAnswerProvider({ ...common, model: 'gpt-6-luna', client });
    const result = await provider.answer(question);

    expect(result.decision).toEqual(answer);
    expect(parse).toHaveBeenCalledOnce();
    expect(JSON.stringify(parse.mock.calls[0])).toContain('"store":false');
    expect(JSON.stringify(parse.mock.calls[0])).toContain('"max_output_tokens":256');
  });

  it('uses Gemini JSON schema output with interaction storage disabled', async () => {
    const create = vi.fn().mockResolvedValue({
      output_text: JSON.stringify(answer),
      usage: { total_input_tokens: 10, total_output_tokens: 3, total_thought_tokens: 1 },
    });
    const client = { interactions: { create } } as unknown as GoogleGenAI;
    const provider = new GeminiAnswerProvider({
      ...common,
      model: 'gemini-3.1-flash-lite',
      pricingTier: 'free',
      client,
    });
    const result = await provider.answer(question);

    expect(result.decision).toEqual(answer);
    expect(create).toHaveBeenCalledOnce();
    expect(JSON.stringify(create.mock.calls[0])).toContain('"store":false');
    expect(JSON.stringify(create.mock.calls[0])).toContain('"mime_type":"application/json"');
  });

  it('uses Anthropic parsed structured output', async () => {
    const parse = vi.fn().mockResolvedValue({
      parsed_output: answer,
      usage: { input_tokens: 10, output_tokens: 3, cache_read_input_tokens: 2 },
    });
    const client = { messages: { parse } } as unknown as Anthropic;
    const provider = new AnthropicAnswerProvider({
      ...common,
      model: 'claude-haiku-4-5-20251001',
      client,
    });
    const result = await provider.answer(question);

    expect(result.decision).toEqual(answer);
    expect(parse).toHaveBeenCalledOnce();
    expect(JSON.stringify(parse.mock.calls[0])).toContain('"max_tokens":256');
    expect(JSON.stringify(parse.mock.calls[0])).toContain('"output_config"');
  });
});
