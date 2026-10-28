import { hasObjectiveRisk } from '../model/router.js';
import type { TokenUsage } from '../model/types.js';
import { exactOptionSetMatches, rankCandidates, scoreCandidate } from './scoring.js';
import type {
  EvaluationCandidate,
  EvaluationDataset,
  EvaluationObservation,
  EvaluationReport,
} from './types.js';

export function addRiskGatedCascadeSimulations(
  report: EvaluationReport,
  dataset: EvaluationDataset,
): EvaluationReport {
  const rankedIds = rankCandidates(report.metrics)
    .filter((metrics) =>
      report.candidates.some((candidate) => candidate.id === metrics.candidateId),
    )
    .slice(0, 3)
    .map((metrics) => metrics.candidateId);
  const syntheticCandidates: EvaluationCandidate[] = [];
  const syntheticObservations: EvaluationObservation[] = [];

  for (const primaryId of rankedIds) {
    for (const escalationId of rankedIds) {
      if (primaryId === escalationId) continue;
      const candidate = cascadeCandidate(primaryId, escalationId);
      syntheticCandidates.push(candidate);
      syntheticObservations.push(
        ...simulateCascade(dataset, report.observations, candidate, primaryId, escalationId),
      );
    }
  }

  return {
    ...report,
    candidates: [...report.candidates, ...syntheticCandidates],
    observations: [...report.observations, ...syntheticObservations],
    metrics: [
      ...report.metrics,
      ...syntheticCandidates.map((candidate) => scoreCandidate(candidate, syntheticObservations)),
    ],
  };
}

function simulateCascade(
  dataset: EvaluationDataset,
  observations: EvaluationObservation[],
  candidate: EvaluationCandidate,
  primaryId: string,
  escalationId: string,
): EvaluationObservation[] {
  const itemById = new Map(dataset.items.map((item) => [item.id, item]));
  const primaryByItem = observationMap(observations, primaryId);
  const escalationByItem = observationMap(observations, escalationId);
  const output: EvaluationObservation[] = [];

  for (const [itemId, primary] of primaryByItem) {
    const item = itemById.get(itemId);
    if (item === undefined) continue;
    const shouldEscalate =
      primary.status === 'error' ||
      primary.confidence !== 'high' ||
      primary.needsReview === true ||
      hasObjectiveRisk(item);

    if (!shouldEscalate) {
      output.push({ ...primary, candidateId: candidate.id });
      continue;
    }

    const escalation = escalationByItem.get(itemId);
    if (escalation === undefined || escalation.status === 'error') {
      output.push(
        cascadeObservation(candidate.id, item, primary, escalation, [], 'cascade_provider_error'),
      );
      continue;
    }

    if (primary.status === 'error') {
      output.push(
        cascadeObservation(
          candidate.id,
          item,
          primary,
          escalation,
          escalation.selectedOptionIds,
          null,
        ),
      );
      continue;
    }

    const agreement = exactOptionSetMatches(
      primary.selectedOptionIds,
      escalation.selectedOptionIds,
    );
    output.push(
      cascadeObservation(
        candidate.id,
        item,
        primary,
        escalation,
        agreement ? escalation.selectedOptionIds : [],
        agreement ? null : 'model_disagreement',
      ),
    );
  }
  return output;
}

function cascadeObservation(
  candidateId: string,
  item: EvaluationDataset['items'][number],
  primary: EvaluationObservation,
  escalation: EvaluationObservation | undefined,
  selectedOptionIds: string[],
  errorCode: string | null,
): EvaluationObservation {
  const usage = addUsage(primary.usage, escalation?.usage);
  const status =
    errorCode === null
      ? exactOptionSetMatches(selectedOptionIds, item.expectedOptionIds)
        ? 'correct'
        : 'incorrect'
      : 'error';
  return {
    itemId: item.id,
    candidateId,
    questionType: item.questionType,
    status,
    selectedOptionIds,
    confidence: errorCode === null ? (escalation?.confidence ?? primary.confidence) : null,
    needsReview: errorCode === 'model_disagreement' ? true : (escalation?.needsReview ?? null),
    usage,
    latencyMs: primary.latencyMs + (escalation?.latencyMs ?? 0),
    costUsd: roundUsd(primary.costUsd + (escalation?.costUsd ?? 0)),
    attempts: primary.attempts + (escalation?.attempts ?? 0),
    errorCode,
    escalated: true,
  };
}

function observationMap(
  observations: EvaluationObservation[],
  candidateId: string,
): Map<string, EvaluationObservation> {
  return new Map(
    observations
      .filter((observation) => observation.candidateId === candidateId)
      .map((observation) => [observation.itemId, observation]),
  );
}

function cascadeCandidate(primaryId: string, escalationId: string): EvaluationCandidate {
  return {
    id: `cascade_${primaryId}__${escalationId}`,
    provider: 'mock',
    model: `${primaryId}->${escalationId}`,
    pricingTier: 'paid',
    route: {
      kind: 'risk_gated_cascade',
      primaryCandidateId: primaryId,
      escalationCandidateId: escalationId,
    },
  };
}

function addUsage(left: TokenUsage, right?: TokenUsage): TokenUsage {
  return {
    inputTokens: left.inputTokens + (right?.inputTokens ?? 0),
    outputTokens: left.outputTokens + (right?.outputTokens ?? 0),
    cachedInputTokens: left.cachedInputTokens + (right?.cachedInputTokens ?? 0),
    reasoningTokens: left.reasoningTokens + (right?.reasoningTokens ?? 0),
  };
}

function roundUsd(value: number): number {
  return Math.round(value * 1_000_000_000) / 1_000_000_000;
}
