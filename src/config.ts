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
    LOGIN_START_URL: optionalUrl,
    BROWSER_CHANNEL: z.enum(['chrome', 'msedge']).default('chrome'),
    BROWSER_HEADLESS: booleanString,
    MODEL_RELEASE_REPORT_PATH: z.string().trim().default(''),
    GEMINI_API_KEY: z.string().trim().default(''),
    OPENAI_API_KEY: z.string().trim().default(''),
    ANTHROPIC_API_KEY: z.string().trim().default(''),
    ALLOW_FREE_TIER_EVAL: booleanString,
    MODEL_REQUEST_TIMEOUT_MS: z.coerce.number().int().positive().max(120_000).default(15_000),
    MODEL_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(3).default(2),
    MODEL_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(64).max(2_048).default(256),
    LIVE_QUESTION_BUDGET_USD: z.coerce.number().nonnegative().max(10).default(0.01),
    LIVE_RUN_BUDGET_USD: z.coerce.number().nonnegative().max(100).default(0.1),
    EVAL_BUDGET_USD: z.coerce.number().nonnegative().max(100).default(1),
    AUTH_STATE_PATH: z.string().trim().min(1).default('.auth/storage-state.json'),
    SESSION_METADATA_PATH: z.string().trim().min(1).default('.auth/session-metadata.json'),
    ALLOW_SANDBOX_SUBMISSION: booleanString,
    LOG_QUESTION_CONTENT: booleanString,
    CAPTURE_FAILURE_SCREENSHOTS: booleanString,
    CAPTURE_FAILURE_TRACES: booleanString,
    ARTIFACTS_DIR: z.string().trim().min(1).default('artifacts'),
    ARTIFACT_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(7),
    PRUNE_EXPIRED_ARTIFACTS: booleanString,
    ACTION_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
    NAVIGATION_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
    MAX_QUESTIONS_PER_RUN: z.coerce.number().int().positive().max(500).default(25),
    AUTO_MAX_QUESTIONS_PER_RUN: z.coerce.number().int().positive().max(25).default(3),
    AUTO_MAX_ACTIONS_PER_RUN: z.coerce.number().int().positive().max(100).default(12),
  })
  .superRefine((config, context) => {
    if (config.RUN_MODE === 'auto' && !config.ALLOW_SANDBOX_SUBMISSION) {
      context.addIssue({
        code: 'custom',
        path: ['ALLOW_SANDBOX_SUBMISSION'],
        message: 'Automatic mode requires explicit sandbox submission authorization.',
      });
    }
    if (config.LIVE_RUN_BUDGET_USD < config.LIVE_QUESTION_BUDGET_USD) {
      context.addIssue({
        code: 'custom',
        path: ['LIVE_RUN_BUDGET_USD'],
        message: 'Live run budget must be at least the per-question budget.',
      });
    }
  });

export type AppConfig = z.infer<typeof configSchema>;

export function loadConfig(environment: NodeJS.ProcessEnv = process.env): AppConfig {
  return configSchema.parse(environment);
}

const evaluationSecretsSchema = z.object({
  GEMINI_EVAL_API_KEY: z.string().trim().default(''),
});

export type EvaluationSecrets = z.infer<typeof evaluationSecretsSchema>;

export function loadEvaluationSecrets(
  environment: NodeJS.ProcessEnv = process.env,
): EvaluationSecrets {
  return evaluationSecretsSchema.parse(environment);
}
