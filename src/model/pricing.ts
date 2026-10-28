import type { ModelProviderName, PricingTier, TokenUsage } from './types.js';

export const PRICE_CATALOG_VERSION = '2026-10-26';

export interface ModelPrice {
  provider: ModelProviderName;
  model: string;
  tier: PricingTier;
  inputUsdPerMillion: number;
  cachedInputUsdPerMillion: number;
  outputUsdPerMillion: number;
}

export const MODEL_PRICES: readonly ModelPrice[] = [
  price('gemini', 'gemini-3.5-flash-lite', 'free', 0, 0, 0),
  price('gemini', 'gemini-3.1-flash-lite', 'free', 0, 0, 0),
  price('gemini', 'gemini-3.5-flash-lite', 'paid', 0.3, 0.03, 2.5),
  price('gemini', 'gemini-3.1-flash-lite', 'paid', 0.25, 0.025, 1.5),
  price('gemini', 'gemini-3.8-flash', 'paid', 0.75, 0.075, 4.5),
  price('openai', 'gpt-6-luna', 'paid', 0.1, 0.1, 0.5),
  price('anthropic', 'claude-haiku-4-5-20251001', 'paid', 1, 0.1, 5),
  price('anthropic', 'claude-sonnet-5-5', 'paid', 2, 0.2, 10),
  price('mock', 'mock-answer-v1', 'free', 0, 0, 0),
] as const;

export function findModelPrice(
  provider: ModelProviderName,
  model: string,
  tier: PricingTier,
): ModelPrice {
  const match = MODEL_PRICES.find(
    (entry) => entry.provider === provider && entry.model === model && entry.tier === tier,
  );
  if (match === undefined) {
    throw new Error(
      `No ${PRICE_CATALOG_VERSION} price configured for ${provider}/${model}/${tier}.`,
    );
  }
  return match;
}

export function estimateUsageCost(usage: TokenUsage, modelPrice: ModelPrice): number {
  const cached = Math.min(usage.cachedInputTokens, usage.inputTokens);
  const uncached = Math.max(0, usage.inputTokens - cached);
  return roundUsd(
    (uncached * modelPrice.inputUsdPerMillion +
      cached * modelPrice.cachedInputUsdPerMillion +
      usage.outputTokens * modelPrice.outputUsdPerMillion) /
      1_000_000,
  );
}

function price(
  provider: ModelProviderName,
  model: string,
  tier: PricingTier,
  inputUsdPerMillion: number,
  cachedInputUsdPerMillion: number,
  outputUsdPerMillion: number,
): ModelPrice {
  return {
    provider,
    model,
    tier,
    inputUsdPerMillion,
    cachedInputUsdPerMillion,
    outputUsdPerMillion,
  };
}

function roundUsd(value: number): number {
  return Math.round(value * 1_000_000_000) / 1_000_000_000;
}
