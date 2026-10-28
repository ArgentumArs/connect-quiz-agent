import type { EvaluationCandidate } from './types.js';

export const ITERATION_CANDIDATES: readonly EvaluationCandidate[] = [
  {
    id: 'gemini-3-5-flash-lite-free',
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
    pricingTier: 'free',
    route: { kind: 'single' },
  },
  {
    id: 'gemini-3-1-flash-lite-free',
    provider: 'gemini',
    model: 'gemini-3.1-flash-lite',
    pricingTier: 'free',
    route: { kind: 'single' },
  },
  {
    id: 'gemini-3-5-flash-lite-paid',
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
    pricingTier: 'paid',
    route: { kind: 'single' },
  },
  {
    id: 'openai-gpt-6-luna',
    provider: 'openai',
    model: 'gpt-6-luna',
    pricingTier: 'paid',
    route: { kind: 'single' },
  },
  {
    id: 'gemini-3-1-flash-lite-paid',
    provider: 'gemini',
    model: 'gemini-3.1-flash-lite',
    pricingTier: 'paid',
    route: { kind: 'single' },
  },
  {
    id: 'gemini-3-8-flash-paid',
    provider: 'gemini',
    model: 'gemini-3.8-flash',
    pricingTier: 'paid',
    route: { kind: 'single' },
  },
  {
    id: 'anthropic-claude-haiku-4-5',
    provider: 'anthropic',
    model: 'claude-haiku-4-5-20251001',
    pricingTier: 'paid',
    route: { kind: 'single' },
  },
  {
    id: 'anthropic-claude-sonnet-5-5',
    provider: 'anthropic',
    model: 'claude-sonnet-5-5',
    pricingTier: 'paid',
    route: { kind: 'single' },
  },
] as const;
