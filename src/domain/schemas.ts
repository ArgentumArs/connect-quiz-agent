import { z } from 'zod';

export const choiceOptionSchema = z
  .object({
    id: z.string().trim().min(1),
    text: z.string().trim().min(1),
    disabled: z.boolean(),
  })
  .strict();

export const choiceQuestionInputSchema = z
  .object({
    questionType: z.enum(['single_choice', 'multiple_selection']),
    prompt: z.string().trim().min(1),
    options: z.array(choiceOptionSchema).min(2),
    hasImages: z.boolean(),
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

export const answerDecisionSchema = z
  .object({
    selectedOptionIds: z.array(z.string().trim().min(1)).min(1),
    confidence: z.enum(['high', 'medium', 'low']),
    needsReview: z.boolean(),
  })
  .strict();
