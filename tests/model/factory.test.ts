import { describe, expect, it } from 'vitest';

import { loadConfig, loadEvaluationSecrets } from '../../src/config.js';
import type { EvaluationReport } from '../../src/evaluation/types.js';
import type { ApprovedModelPolicy } from '../../src/model/approved-policy.js';
import { createApprovedAnswerRouter, createEvaluationProvider } from '../../src/model/factory.js';

const freeCandidate = {
  id: 'gemini-free',
  provider: 'gemini' as const,
  model: 'gemini-3.1-flash-lite',
  pricingTier: 'free' as const,
  route: { kind: 'single' as const },
};

describe('evaluation provider credential isolation', () => {
  it('requires an explicit free-tier opt-in', () => {
    expect(() =>
      createEvaluationProvider(
        freeCandidate,
        loadConfig({ ALLOW_FREE_TIER_EVAL: 'false', GEMINI_API_KEY: 'live-key' }),
        loadEvaluationSecrets({ GEMINI_EVAL_API_KEY: 'evaluation-key' }),
      ),
    ).toThrow(/ALLOW_FREE_TIER_EVAL=true/);
  });

  it('never falls back from the isolated evaluation key to the live Gemini key', () => {
    expect(() =>
      createEvaluationProvider(
        freeCandidate,
        loadConfig({ ALLOW_FREE_TIER_EVAL: 'true', GEMINI_API_KEY: 'live-key' }),
        loadEvaluationSecrets({}),
      ),
    ).toThrow(/Missing API key for gemini evaluation/);
  });

  it('never lets a paid live route fall back to the free-tier evaluation key', () => {
    const policy = singlePolicy('gemini', 'gemini-3.1-flash-lite');
    const config = loadConfig({ GEMINI_EVAL_API_KEY: 'evaluation-only' });

    expect(() => createApprovedAnswerRouter(config, policy)).toThrow(/Missing API key for gemini/);
  });

  it('constructs the approved route without making a provider request', () => {
    const policy = singlePolicy('openai', 'gpt-6-luna');
    const router = createApprovedAnswerRouter(loadConfig({ OPENAI_API_KEY: 'test-key' }), policy);
    expect(router.routeId).toBe('approved-route');
  });
});

function singlePolicy(provider: 'gemini' | 'openai', model: string): ApprovedModelPolicy {
  return {
    routeId: 'approved-route',
    kind: 'single',
    primary: {
      id: 'approved-route',
      provider,
      model,
      pricingTier: 'paid',
      route: { kind: 'single' },
    },
    report: {} as EvaluationReport,
  };
}
