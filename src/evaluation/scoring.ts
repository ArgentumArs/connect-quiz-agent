import type { CandidateMetrics, EvaluationCandidate, EvaluationObservation } from './types.js';

export const ECONOMY_GATE = {
  overallAccuracy: 0.9,
  perTypeAccuracy: 0.85,
} as const;

export function scoreCandidate(
  candidate: EvaluationCandidate,
  observations: EvaluationObservation[],
): CandidateMetrics {
  const relevant = observations.filter((observation) => observation.candidateId === candidate.id);
  const single = relevant.filter((observation) => observation.questionType === 'single_choice');
  const multi = relevant.filter((observation) => observation.questionType === 'multiple_selection');
  const correct = relevant.filter((observation) => observation.status === 'correct').length;
  const singleCorrect = single.filter((observation) => observation.status === 'correct').length;
  const multiCorrect = multi.filter((observation) => observation.status === 'correct').length;
  const invalidResponses = relevant.filter(
    (observation) => observation.errorCode === 'invalid_response',
  ).length;
  const escalations = relevant.filter((observation) => observation.escalated).length;
  const totalCostUsd = sum(relevant.map((observation) => observation.costUsd));
  const accuracy = ratio(correct, relevant.length);
  const singleChoiceAccuracy = ratio(singleCorrect, single.length);
  const multiSelectAccuracy = ratio(multiCorrect, multi.length);

  return {
    candidateId: candidate.id,
    total: relevant.length,
    correct,
    singleChoiceTotal: single.length,
    singleChoiceCorrect: singleCorrect,
    multiSelectTotal: multi.length,
    multiSelectCorrect: multiCorrect,
    invalidResponses,
    escalationRate: ratio(escalations, relevant.length),
    accuracy,
    singleChoiceAccuracy,
    multiSelectAccuracy,
    averageLatencyMs:
      relevant.length === 0
        ? 0
        : Math.round(sum(relevant.map((observation) => observation.latencyMs)) / relevant.length),
    totalCostUsd,
    costPerCorrectUsd: correct === 0 ? null : roundUsd(totalCostUsd / correct),
    eligible:
      relevant.length > 0 &&
      accuracy >= ECONOMY_GATE.overallAccuracy &&
      singleChoiceAccuracy >= ECONOMY_GATE.perTypeAccuracy &&
      multiSelectAccuracy >= ECONOMY_GATE.perTypeAccuracy,
  };
}

export function rankCandidates(metrics: CandidateMetrics[]): CandidateMetrics[] {
  return [...metrics].sort((left, right) => {
    if (left.eligible !== right.eligible) return left.eligible ? -1 : 1;
    if (Math.abs(left.accuracy - right.accuracy) > 0.01 + Number.EPSILON) {
      return right.accuracy - left.accuracy;
    }
    return (
      (left.costPerCorrectUsd ?? Number.POSITIVE_INFINITY) -
      (right.costPerCorrectUsd ?? Number.POSITIVE_INFINITY)
    );
  });
}

export function exactOptionSetMatches(actual: string[], expected: string[]): boolean {
  const left = [...actual].sort();
  const right = [...expected].sort();
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

function ratio(numerator: number, denominator: number): number {
  return denominator === 0 ? 0 : numerator / denominator;
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function roundUsd(value: number): number {
  return Math.round(value * 1_000_000_000) / 1_000_000_000;
}
