import type {
  ModelProviderName,
  PricingTier,
  ProviderQuestion,
  TokenUsage,
} from '../model/types.js';

export type EvaluationTag = 'multi_select' | 'negation' | 'ambiguous' | 'long' | 'difficult';

export interface EvaluationItem extends ProviderQuestion {
  id: string;
  expectedOptionIds: string[];
  tags: EvaluationTag[];
}

export interface EvaluationDataset {
  hash: string;
  items: EvaluationItem[];
  tagCounts: Record<EvaluationTag, number>;
}

export interface EvaluationCandidate {
  id: string;
  provider: ModelProviderName;
  model: string;
  pricingTier: PricingTier;
  route:
    | { kind: 'single' }
    | {
        kind: 'risk_gated_cascade';
        primaryCandidateId: string;
        escalationCandidateId: string;
      };
}

export type ObservationStatus = 'correct' | 'incorrect' | 'error';

export interface EvaluationObservation {
  itemId: string;
  candidateId: string;
  questionType: EvaluationItem['questionType'];
  status: ObservationStatus;
  selectedOptionIds: string[];
  confidence: 'high' | 'medium' | 'low' | null;
  needsReview: boolean | null;
  usage: TokenUsage;
  latencyMs: number;
  costUsd: number;
  attempts: number;
  errorCode: string | null;
  escalated: boolean;
}

export interface CandidateMetrics {
  candidateId: string;
  total: number;
  correct: number;
  singleChoiceTotal: number;
  singleChoiceCorrect: number;
  multiSelectTotal: number;
  multiSelectCorrect: number;
  invalidResponses: number;
  escalationRate: number;
  accuracy: number;
  singleChoiceAccuracy: number;
  multiSelectAccuracy: number;
  averageLatencyMs: number;
  totalCostUsd: number;
  costPerCorrectUsd: number | null;
  eligible: boolean;
}

export interface EvaluationReport {
  schemaVersion: 2;
  stage: 'iteration' | 'release';
  createdAt: string;
  datasetHash: string;
  datasetItemCount: number;
  datasetTagCounts: Record<EvaluationTag, number>;
  promptVersion: string;
  priceCatalogVersion: string;
  budgetLimitUsd: number;
  paidCostUsd: number;
  complete: boolean;
  candidates: EvaluationCandidate[];
  metrics: CandidateMetrics[];
  observations: EvaluationObservation[];
}
