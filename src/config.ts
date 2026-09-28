import 'dotenv/config';
import { z } from 'zod';

const booleanString = z
  .enum(['true', 'false'])
  .default('false')
  .transform((value) => value === 'true');

const optionalUrl = z
  .string()
  .trim()
  .default('')
  .refine((value) => value === '' || URL.canParse(value), 'Must be empty or a valid URL');

const configSchema = z
  .object({
    RUN_MODE: z.enum(['inspect', 'suggest', 'select', 'confirm', 'auto']).default('inspect'),
    QUIZ_URL: optionalUrl,
    MODEL_PROVIDER: z.enum(['anthropic']).default('anthropic'),
    MODEL_PROFILE: z.enum(['economy', 'balanced', 'accuracy']).default('balanced'),
    PRIMARY_MODEL: z.string().trim().min(1).default('claude-sonnet-5'),
    ESCALATION_MODEL: z.string().trim().min(1).default('claude-opus-5-5'),
    ANTHROPIC_API_KEY: z.string().trim().default(''),
    AUTH_STATE_PATH: z.string().trim().min(1).default('.auth/storage-state.json'),
    ALLOW_SANDBOX_SUBMISSION: booleanString,
    LOG_QUESTION_CONTENT: booleanString,
    CAPTURE_FAILURE_SCREENSHOTS: booleanString,
    ACTION_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
    NAVIGATION_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
    MAX_QUESTIONS_PER_RUN: z.coerce.number().int().positive().max(500).default(25),
  })
  .superRefine((config, context) => {
    if (config.RUN_MODE === 'auto' && !config.ALLOW_SANDBOX_SUBMISSION) {
      context.addIssue({
        code: 'custom',
        path: ['ALLOW_SANDBOX_SUBMISSION'],
        message: 'Automatic mode requires explicit sandbox submission authorization.',
      });
    }
  });

export type AppConfig = z.infer<typeof configSchema>;

export function loadConfig(environment: NodeJS.ProcessEnv = process.env): AppConfig {
  return configSchema.parse(environment);
}
