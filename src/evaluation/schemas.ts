import { z } from 'zod';

import { providerQuestionSchema } from '../model/schemas.js';

export const evaluationTagSchema = z.enum([
  'multi_select',
  'negation',
  'ambiguous',
  'long',
  'difficult',
]);

export const evaluationItemSchema = providerQuestionSchema
  .extend({
    id: z.string().regex(/^[a-z0-9][a-z0-9_-]{2,63}$/u),
    expectedOptionIds: z.array(z.string().trim().min(1)).min(1),
    tags: z.array(evaluationTagSchema).default([]),
  })
  .strict()
  .superRefine((item, context) => {
    const expected = new Set(item.expectedOptionIds);
    if (expected.size !== item.expectedOptionIds.length) {
      context.addIssue({
        code: 'custom',
        path: ['expectedOptionIds'],
        message: 'Expected option IDs must be unique.',
      });
    }

    const available = new Set(item.options.map((option) => option.id));
    for (const id of expected) {
      if (!available.has(id)) {
        context.addIssue({
          code: 'custom',
          path: ['expectedOptionIds'],
          message: `Unknown expected option ID: ${id}`,
        });
      }
    }

    if (item.questionType === 'single_choice' && expected.size !== 1) {
      context.addIssue({
        code: 'custom',
        path: ['expectedOptionIds'],
        message: 'Single-choice evaluation items require exactly one expected option.',
      });
    }
  });

const tokenUsageSchema = z
  .object({
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    cachedInputTokens: z.number().int().nonnegative(),
    reasoningTokens: z.number().int().nonnegative(),
  })
  .strict();

const singleRouteSchema = z.object({ kind: z.literal('single') }).strict();
const cascadeRouteSchema = z
  .object({
    kind: z.literal('risk_gated_cascade'),
    primaryCandidateId: z.string().min(1),
    escalationCandidateId: z.string().min(1),
  })
  .strict();

export const evaluationCandidateSchema = z
  .object({
    id: z.string().min(1),
    provider: z.enum(['mock', 'gemini', 'openai', 'anthropic']),
    model: z.string().min(1),
    pricingTier: z.enum(['free', 'paid']),
    route: z.discriminatedUnion('kind', [singleRouteSchema, cascadeRouteSchema]),
  })
  .strict();

export const candidateMetricsSchema = z
  .object({
    candidateId: z.string().min(1),
    total: z.number().int().nonnegative(),
    correct: z.number().int().nonnegative(),
    singleChoiceTotal: z.number().int().nonnegative(),
    singleChoiceCorrect: z.number().int().nonnegative(),
    multiSelectTotal: z.number().int().nonnegative(),
    multiSelectCorrect: z.number().int().nonnegative(),
    invalidResponses: z.number().int().nonnegative(),
    escalationRate: z.number().min(0).max(1),
    accuracy: z.number().min(0).max(1),
    singleChoiceAccuracy: z.number().min(0).max(1),
    multiSelectAccuracy: z.number().min(0).max(1),
    averageLatencyMs: z.number().nonnegative(),
    totalCostUsd: z.number().nonnegative(),
    costPerCorrectUsd: z.number().nonnegative().nullable(),
    eligible: z.boolean(),
  })
  .strict();

const evaluationObservationSchema = z
  .object({
    itemId: z.string().min(1),
    candidateId: z.string().min(1),
    questionType: z.enum(['single_choice', 'multiple_selection']),
    status: z.enum(['correct', 'incorrect', 'error']),
    selectedOptionIds: z.array(z.string()),
    confidence: z.enum(['high', 'medium', 'low']).nullable(),
    needsReview: z.boolean().nullable(),
    usage: tokenUsageSchema,
    latencyMs: z.number().nonnegative(),
    costUsd: z.number().nonnegative(),
    attempts: z.number().int().nonnegative(),
    errorCode: z.string().nullable(),
    escalated: z.boolean(),
  })
  .strict();

const tagCountsSchema = z
  .object({
    multi_select: z.number().int().nonnegative(),
    negation: z.number().int().nonnegative(),
    ambiguous: z.number().int().nonnegative(),
    long: z.number().int().nonnegative(),
    difficult: z.number().int().nonnegative(),
  })
  .strict();

export const evaluationReportSchema = z
  .object({
    schemaVersion: z.literal(2),
    stage: z.enum(['iteration', 'release']),
    createdAt: z.string().datetime(),
    datasetHash: z.string().regex(/^[a-f0-9]{64}$/u),
    datasetItemCount: z.number().int().nonnegative(),
    datasetTagCounts: tagCountsSchema,
    promptVersion: z.string().min(1),
    priceCatalogVersion: z.string().min(1),
    budgetLimitUsd: z.number().nonnegative(),
    paidCostUsd: z.number().nonnegative(),
    complete: z.boolean(),
    candidates: z.array(evaluationCandidateSchema),
    metrics: z.array(candidateMetricsSchema),
    observations: z.array(evaluationObservationSchema),
  })
  .strict()
  .superRefine((report, context) => {
    const candidateIds = new Set(report.candidates.map(({ id }) => id));
    if (candidateIds.size !== report.candidates.length) {
      context.addIssue({
        code: 'custom',
        path: ['candidates'],
        message: 'Candidate IDs must be unique.',
      });
    }
    for (const [index, metrics] of report.metrics.entries()) {
      if (!candidateIds.has(metrics.candidateId)) {
        context.addIssue({
          code: 'custom',
          path: ['metrics', index, 'candidateId'],
          message: 'Metrics reference an unknown candidate.',
        });
      }
    }
  });
