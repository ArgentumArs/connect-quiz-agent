import { describe, expect, it } from 'vitest';

import type {
  CandidateMetrics,
  EvaluationCandidate,
  EvaluationReport,
} from '../../src/evaluation/types.js';
import { approveModelPolicy, loadApprovedModelPolicy } from '../../src/model/approved-policy.js';
import { ANSWER_PROMPT_VERSION } from '../../src/model/prompt.js';
import { PRICE_CATALOG_VERSION } from '../../src/model/pricing.js';

describe('approved live model policy', () => {
  it('loads the sanitized bundled release policy', async () => {
    await expect(loadApprovedModelPolicy('bundled')).resolves.toMatchObject({
      routeId: 'gemini-3-5-flash-lite-paid',
      kind: 'single',
      primary: {
        provider: 'gemini',
        model: 'gemini-3.5-flash-lite',
        pricingTier: 'paid',
      },
    });
  });

  it('selects the cheapest eligible paid route and skips free evaluation candidates', () => {
    const free = candidate('free', 'gemini', 'gemini-3.1-flash-lite', 'free');
    const paid = candidate('paid', 'openai', 'gpt-6-luna', 'paid');
    const report = releaseReport(
      [free, paid],
      [metrics('free', 1, 0), metrics('paid', 0.99, 0.0001)],
    );

    expect(approveModelPolicy(report)).toMatchObject({
      routeId: 'paid',
      kind: 'single',
      primary: { provider: 'openai', model: 'gpt-6-luna' },
    });
  });

  it('resolves a self-described cascade into its paid providers', () => {
    const primary = candidate('primary', 'openai', 'gpt-6-luna', 'paid');
    const escalation = candidate('escalation', 'anthropic', 'claude-haiku-4-5-20251001', 'paid');
    const cascade: EvaluationCandidate = {
      id: 'cascade',
      provider: 'mock',
      model: 'primary->escalation',
      pricingTier: 'paid',
      route: {
        kind: 'risk_gated_cascade',
        primaryCandidateId: 'primary',
        escalationCandidateId: 'escalation',
      },
    };
    const report = releaseReport(
      [primary, escalation, cascade],
      [metrics('cascade', 0.95, 0.001), metrics('primary', 0.89, 0.0001)],
    );

    expect(approveModelPolicy(report)).toMatchObject({
      routeId: 'cascade',
      kind: 'risk_gated_cascade',
      primary: { id: 'primary' },
      escalation: { id: 'escalation' },
    });
  });

  it.each([
    ['iteration report', { stage: 'iteration' as const }],
    ['incomplete report', { complete: false }],
    ['short report', { datasetItemCount: 99 }],
    ['old prompt', { promptVersion: 'old-prompt' }],
    ['old prices', { priceCatalogVersion: 'old-prices' }],
  ])('rejects a %s', (_name, override) => {
    const paid = candidate('paid', 'openai', 'gpt-6-luna', 'paid');
    expect(() =>
      approveModelPolicy({
        ...releaseReport([paid], [metrics('paid', 0.95, 0.001)]),
        ...override,
      }),
    ).toThrow();
  });

  it('rejects a report with no passing paid route', () => {
    const free = candidate('free', 'gemini', 'gemini-3.1-flash-lite', 'free');
    expect(() => approveModelPolicy(releaseReport([free], [metrics('free', 1, 0)]))).toThrow(
      /no eligible paid live route/iu,
    );
  });

  it('rejects a release evaluation that spent more than the absolute $1 ceiling', () => {
    const paid = candidate('paid', 'openai', 'gpt-6-luna', 'paid');
    const report = releaseReport([paid], [metrics('paid', 0.95, 0.001)]);
    report.budgetLimitUsd = 5;
    report.paidCostUsd = 1.01;
    expect(() => approveModelPolicy(report)).toThrow(/\$1\.00 production-policy ceiling/iu);
  });
});

function candidate(
  id: string,
  provider: EvaluationCandidate['provider'],
  model: string,
  pricingTier: EvaluationCandidate['pricingTier'],
): EvaluationCandidate {
  return { id, provider, model, pricingTier, route: { kind: 'single' } };
}

function metrics(candidateId: string, accuracy: number, cost: number): CandidateMetrics {
  return {
    candidateId,
    total: 100,
    correct: Math.round(accuracy * 100),
    singleChoiceTotal: 50,
    singleChoiceCorrect: Math.round(accuracy * 50),
    multiSelectTotal: 50,
    multiSelectCorrect: Math.round(accuracy * 50),
    invalidResponses: 0,
    escalationRate: 0,
    accuracy,
    singleChoiceAccuracy: accuracy,
    multiSelectAccuracy: accuracy,
    averageLatencyMs: 1,
    totalCostUsd: cost * Math.round(accuracy * 100),
    costPerCorrectUsd: cost,
    eligible: accuracy >= 0.9,
  };
}

function releaseReport(
  candidates: EvaluationCandidate[],
  reportMetrics: CandidateMetrics[],
): EvaluationReport {
  return {
    schemaVersion: 2,
    stage: 'release',
    createdAt: '2026-10-06T00:00:00.000Z',
    datasetHash: 'a'.repeat(64),
    datasetItemCount: 100,
    datasetTagCounts: {
      multi_select: 50,
      negation: 10,
      ambiguous: 10,
      long: 10,
      difficult: 20,
    },
    promptVersion: ANSWER_PROMPT_VERSION,
    priceCatalogVersion: PRICE_CATALOG_VERSION,
    budgetLimitUsd: 1,
    paidCostUsd: 0.5,
    complete: true,
    candidates,
    metrics: reportMetrics,
    observations: [],
  };
}
