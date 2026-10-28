import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { addRiskGatedCascadeSimulations } from '../../src/evaluation/cascade.js';
import { loadEvaluationDataset } from '../../src/evaluation/dataset.js';
import { runEvaluation } from '../../src/evaluation/runner.js';
import { rankCandidates, scoreCandidate } from '../../src/evaluation/scoring.js';
import type {
  EvaluationCandidate,
  EvaluationDataset,
  EvaluationObservation,
} from '../../src/evaluation/types.js';
import { MockAnswerProvider } from '../../src/model/providers/mock.js';
import type { AnswerProvider } from '../../src/model/types.js';

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((path) => rm(path, { recursive: true })));
});

describe('evaluation dataset', () => {
  it('loads sanitized JSONL, hashes the exact bytes, and counts tags', async () => {
    const path = await writeDataset(makeItems(30));
    const dataset = await loadEvaluationDataset(path);
    expect(dataset.hash).toMatch(/^[a-f0-9]{64}$/u);
    expect(dataset.items).toHaveLength(30);
    expect(dataset.tagCounts.multi_select).toBe(15);
  });

  it.each([
    ['student email', 'Contact learner@example.edu'],
    ['portal URL', 'Open learning.mheducation.com now'],
    ['course identifier', 'Use course ID 123'],
  ])('rejects %s in a supposedly sanitized dataset', async (_name, prompt) => {
    const [item] = makeItems(1);
    const path = await writeDataset([{ ...item!, prompt }]);
    await expect(loadEvaluationDataset(path)).rejects.toThrow(/prohibited identifier/);
  });
});

describe('evaluation runner and scoring', () => {
  it('runs the complete 30-question stage and applies the per-type economy gate', async () => {
    const dataset = datasetFrom(makeItems(30));
    const candidate = candidateOf('perfect');
    const provider = new MockAnswerProvider({
      decide: () => ({ selectedOptionIds: ['a'], confidence: 'high', needsReview: false }),
    });
    const report = await runEvaluation({
      stage: 'iteration',
      dataset,
      bindings: [{ candidate, provider }],
      budgetUsd: 1,
      now: new Date('2026-09-29T00:00:00Z'),
    });

    expect(report.complete).toBe(true);
    expect(report.metrics[0]).toMatchObject({
      accuracy: 1,
      singleChoiceAccuracy: 1,
      multiSelectAccuracy: 1,
      eligible: true,
    });
    expect(report.datasetHash).toBe('test-hash');
  });

  it('marks a run incomplete before a request would exceed the hard budget', async () => {
    const dataset = datasetFrom(makeItems(30));
    const report = await runEvaluation({
      stage: 'iteration',
      dataset,
      bindings: [{ candidate: candidateOf('expensive'), provider: expensiveProvider() }],
      budgetUsd: 0.01,
    });
    expect(report.complete).toBe(false);
    expect(report.observations).toHaveLength(0);
    expect(report.metrics[0]?.eligible).toBe(false);
  });

  it('requires both single-choice and multi-select accuracy to pass', () => {
    const candidate = candidateOf('uneven');
    const observations = [
      ...observationsFor(candidate.id, 'single_choice', 90, 90),
      ...observationsFor(candidate.id, 'multiple_selection', 10, 0),
    ];
    const metrics = scoreCandidate(candidate, observations);
    expect(metrics.accuracy).toBe(0.9);
    expect(metrics.multiSelectAccuracy).toBe(0);
    expect(metrics.eligible).toBe(false);
  });

  it('prefers the cheaper eligible route when accuracy is within one point', () => {
    const expensive = metric('expensive', 0.95, 0.01);
    const cheaper = metric('cheaper', 0.94, 0.001);
    expect(rankCandidates([expensive, cheaper])[0]?.candidateId).toBe('cheaper');
  });
});

describe('offline cascade replay', () => {
  it('creates pairwise risk-gated cascades without new provider calls', () => {
    const items = makeItems(100);
    const dataset = datasetFrom(items);
    const candidates = ['one', 'two', 'three'].map(candidateOf);
    const observations = candidates.flatMap((candidate) =>
      items.map((item) => observation(candidate.id, item.id, item.questionType, ['a'], 'high')),
    );
    const metrics = candidates.map((candidate) => scoreCandidate(candidate, observations));
    const report = addRiskGatedCascadeSimulations(
      {
        schemaVersion: 2,
        stage: 'release',
        createdAt: '2026-09-29T00:00:00.000Z',
        datasetHash: dataset.hash,
        datasetItemCount: 100,
        datasetTagCounts: dataset.tagCounts,
        promptVersion: 'quiz-answer-v1',
        priceCatalogVersion: '2026-10-26',
        budgetLimitUsd: 1,
        paidCostUsd: 0,
        complete: true,
        candidates,
        metrics,
        observations,
      },
      dataset,
    );

    expect(report.candidates).toHaveLength(9);
    expect(report.observations).toHaveLength(900);
    expect(
      report.metrics.filter(({ candidateId }) => candidateId.startsWith('cascade_')),
    ).toHaveLength(6);
  });
});

function makeItems(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `item_${String(index).padStart(3, '0')}`,
    questionType: index % 2 === 0 ? ('single_choice' as const) : ('multiple_selection' as const),
    prompt: `Sanitized prompt ${index}`,
    options: [
      { id: 'a', text: 'Correct' },
      { id: 'b', text: 'Incorrect' },
    ],
    expectedOptionIds: ['a'],
    tags: index % 2 === 0 ? [] : (['multi_select'] as const),
  }));
}

function datasetFrom(items: ReturnType<typeof makeItems>): EvaluationDataset {
  return {
    hash: 'test-hash',
    items: items.map((item) => ({ ...item, tags: [...item.tags] })),
    tagCounts: {
      multi_select: items.filter(({ questionType }) => questionType === 'multiple_selection')
        .length,
      negation: 0,
      ambiguous: 0,
      long: 0,
      difficult: 0,
    },
  };
}

async function writeDataset(items: unknown[]): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'quiz-eval-'));
  temporaryDirectories.push(directory);
  const path = join(directory, 'dataset.jsonl');
  await writeFile(path, `${items.map((item) => JSON.stringify(item)).join('\n')}\n`, 'utf8');
  return path;
}

function candidateOf(id: string): EvaluationCandidate {
  return {
    id,
    provider: 'mock',
    model: 'mock-answer-v1',
    pricingTier: 'free',
    route: { kind: 'single' },
  };
}

function expensiveProvider(): AnswerProvider {
  return {
    provider: 'openai',
    model: 'gpt-6-luna',
    pricingTier: 'paid',
    estimateMaximumCost: () => 0.02,
    answer: () => Promise.reject(new Error('Budget enforcement should prevent this call.')),
  };
}

function observationsFor(
  candidateId: string,
  questionType: 'single_choice' | 'multiple_selection',
  total: number,
  correct: number,
): EvaluationObservation[] {
  return Array.from({ length: total }, (_, index) =>
    observation(
      candidateId,
      `${questionType}_${index}`,
      questionType,
      index < correct ? ['a'] : ['b'],
      'high',
      index < correct,
    ),
  );
}

function observation(
  candidateId: string,
  itemId: string,
  questionType: 'single_choice' | 'multiple_selection',
  selectedOptionIds: string[],
  confidence: 'high' | 'medium' | 'low',
  correct = true,
): EvaluationObservation {
  return {
    itemId,
    candidateId,
    questionType,
    status: correct ? 'correct' : 'incorrect',
    selectedOptionIds,
    confidence,
    needsReview: false,
    usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, reasoningTokens: 0 },
    latencyMs: 1,
    costUsd: 0,
    attempts: 1,
    errorCode: null,
    escalated: false,
  };
}

function metric(candidateId: string, accuracy: number, costPerCorrectUsd: number) {
  return {
    candidateId,
    total: 100,
    correct: accuracy * 100,
    singleChoiceTotal: 50,
    singleChoiceCorrect: accuracy * 50,
    multiSelectTotal: 50,
    multiSelectCorrect: accuracy * 50,
    invalidResponses: 0,
    escalationRate: 0,
    accuracy,
    singleChoiceAccuracy: accuracy,
    multiSelectAccuracy: accuracy,
    averageLatencyMs: 1,
    totalCostUsd: costPerCorrectUsd * accuracy * 100,
    costPerCorrectUsd,
    eligible: true,
  };
}
