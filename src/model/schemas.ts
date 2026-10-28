import { z } from 'zod';

import { answerDecisionSchema } from '../domain/schemas.js';

export const providerQuestionSchema = z
  .object({
    questionType: z.enum(['single_choice', 'multiple_selection']),
    prompt: z.string().trim().min(1),
    options: z
      .array(
        z
          .object({
            id: z.string().trim().min(1),
            text: z.string().trim().min(1),
          })
          .strict(),
      )
      .min(2),
  })
  .strict()
  .superRefine((question, context) => {
    const ids = new Set<string>();
    question.options.forEach((option, index) => {
      if (ids.has(option.id)) {
        context.addIssue({
          code: 'custom',
          path: ['options', index, 'id'],
          message: `Duplicate option ID: ${option.id}`,
        });
      }
      ids.add(option.id);
    });
  });

export const providerAnswerSchema = answerDecisionSchema;

export const providerAnswerJsonSchema = {
  type: 'object',
  properties: {
    selectedOptionIds: {
      type: 'array',
      items: { type: 'string' },
      minItems: 1,
      description: 'The exact IDs of every selected answer option.',
    },
    confidence: {
      type: 'string',
      enum: ['high', 'medium', 'low'],
      description: 'Confidence in the complete selected option set.',
    },
    needsReview: {
      type: 'boolean',
      description: 'True when wording is ambiguous or the answer requires human review.',
    },
  },
  required: ['selectedOptionIds', 'confidence', 'needsReview'],
  additionalProperties: false,
} as const;
