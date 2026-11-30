import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

import type { EvaluationCandidate, EvaluationReport } from '../evaluation/types.js';
import { evaluationReportSchema } from '../evaluation/schemas.js';
import { rankCandidates } from '../evaluation/scoring.js';
import { ECONOMY_GATE } from '../evaluation/scoring.js';
import { ANSWER_PROMPT_VERSION } from './prompt.js';
import { PRICE_CATALOG_VERSION } from './pricing.js';

const MAX_RELEASE_EVALUATION_COST_USD = 1;

export type ApprovedModelPolicy =
  | {
      routeId: string;
      kind: 'single';
      primary: EvaluationCandidate;
      report: EvaluationReport;
    }
  | {
      routeId: string;
      kind: 'risk_gated_cascade';
      primary: EvaluationCandidate;
      escalation: EvaluationCandidate;
      report: EvaluationReport;
    };

export async function loadApprovedModelPolicy(path: string): Promise<ApprovedModelPolicy> {
  if (path.trim() === '') {
    throw new Error(
      'Live suggestion mode requires MODEL_RELEASE_REPORT_PATH from a passing Phase 6 release evaluation.',
    );
  }
  const resolvedPath =
    path.trim().toLocaleLowerCase('en-US') === 'bundled'
      ? fileURLToPath(new URL('../../config/approved-release-report.json', import.meta.url))
      : resolve(path);
  const raw = JSON.parse(await readFile(resolvedPath, 'utf8')) as unknown;
  return approveModelPolicy(evaluationReportSchema.parse(raw));
}

export function approveModelPolicy(report: EvaluationReport): ApprovedModelPolicy {
  if (report.stage !== 'release' || !report.complete || report.datasetItemCount !== 100) {
    throw new Error('Live suggestion mode requires a complete 100-question release report.');
  }
  if (report.promptVersion !== ANSWER_PROMPT_VERSION) {
    throw new Error('The release report prompt version does not match the running application.');
  }
  if (report.priceCatalogVersion !== PRICE_CATALOG_VERSION) {
    throw new Error('The release report pricing catalog does not match the running application.');
  }
  if (report.paidCostUsd > report.budgetLimitUsd + Number.EPSILON) {
    throw new Error('The release evaluation exceeded its configured paid budget.');
  }
  if (report.paidCostUsd > MAX_RELEASE_EVALUATION_COST_USD + Number.EPSILON) {
    throw new Error('The release evaluation exceeded the $1.00 production-policy ceiling.');
  }

  const candidates = new Map(report.candidates.map((candidate) => [candidate.id, candidate]));
  for (const metrics of rankCandidates(report.metrics)) {
    if (!passesReleaseGate(metrics)) continue;
    const candidate = candidates.get(metrics.candidateId);
    if (candidate === undefined) continue;
    const policy = resolveLivePolicy(candidate, candidates, report);
    if (policy !== undefined) return policy;
  }
  throw new Error('The release report contains no eligible paid live route.');
}

function passesReleaseGate(metrics: EvaluationReport['metrics'][number]): boolean {
  return (
    metrics.eligible &&
    metrics.total === 100 &&
    metrics.singleChoiceTotal > 0 &&
    metrics.multiSelectTotal > 0 &&
    metrics.singleChoiceTotal + metrics.multiSelectTotal === 100 &&
    metrics.accuracy >= ECONOMY_GATE.overallAccuracy &&
    metrics.singleChoiceAccuracy >= ECONOMY_GATE.perTypeAccuracy &&
    metrics.multiSelectAccuracy >= ECONOMY_GATE.perTypeAccuracy
  );
}

function resolveLivePolicy(
  candidate: EvaluationCandidate,
  candidates: Map<string, EvaluationCandidate>,
  report: EvaluationReport,
): ApprovedModelPolicy | undefined {
  if (candidate.route.kind === 'single') {
    if (!isPaidProviderCandidate(candidate)) return undefined;
    return { routeId: candidate.id, kind: 'single', primary: candidate, report };
  }

  const primary = candidates.get(candidate.route.primaryCandidateId);
  const escalation = candidates.get(candidate.route.escalationCandidateId);
  if (
    primary === undefined ||
    escalation === undefined ||
    !isPaidProviderCandidate(primary) ||
    !isPaidProviderCandidate(escalation) ||
    primary.route.kind !== 'single' ||
    escalation.route.kind !== 'single'
  ) {
    return undefined;
  }
  return {
    routeId: candidate.id,
    kind: 'risk_gated_cascade',
    primary,
    escalation,
    report,
  };
}

function isPaidProviderCandidate(candidate: EvaluationCandidate): boolean {
  return candidate.pricingTier === 'paid' && candidate.provider !== 'mock';
}
