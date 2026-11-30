import { describe, expect, it } from 'vitest';

import { loadConfig, loadEvaluationSecrets } from '../src/config.js';

describe('loadConfig', () => {
  it('uses safe non-submitting defaults', () => {
    const config = loadConfig({});

    expect(config.RUN_MODE).toBe('inspect');
    expect(config.ALLOW_SANDBOX_SUBMISSION).toBe(false);
    expect(config.LOG_QUESTION_CONTENT).toBe(false);
    expect(config.BROWSER_CHANNEL).toBe('chrome');
    expect(config.BROWSER_HEADLESS).toBe(false);
    expect(config.CAPTURE_FAILURE_SCREENSHOTS).toBe(false);
    expect(config.CAPTURE_FAILURE_TRACES).toBe(false);
    expect(config.PRUNE_EXPIRED_ARTIFACTS).toBe(false);
    expect(config.MODEL_RELEASE_REPORT_PATH).toBe('bundled');
    expect(config.LIVE_RUN_BUDGET_USD).toBe(0.1);
    expect(config.ALLOW_FREE_TIER_EVAL).toBe(false);
    expect(config.EVAL_BUDGET_USD).toBe(1);
    expect(config.AUTO_MAX_QUESTIONS_PER_RUN).toBe(3);
    expect(config.AUTO_MAX_ACTIONS_PER_RUN).toBe(12);
  });

  it('rejects automatic mode without explicit sandbox authorization', () => {
    expect(() => loadConfig({ RUN_MODE: 'auto' })).toThrow(
      /Automatic mode requires explicit sandbox submission authorization/,
    );
  });

  it('allows automatic mode only when explicitly authorized', () => {
    const config = loadConfig({
      RUN_MODE: 'auto',
      ALLOW_SANDBOX_SUBMISSION: 'true',
    });

    expect(config.RUN_MODE).toBe('auto');
    expect(config.ALLOW_SANDBOX_SUBMISSION).toBe(true);
  });

  it('allows operator-configured positive automatic submission and action limits', () => {
    expect(loadConfig({ AUTO_MAX_QUESTIONS_PER_RUN: '10000' }).AUTO_MAX_QUESTIONS_PER_RUN).toBe(
      10_000,
    );
    expect(loadConfig({ AUTO_MAX_ACTIONS_PER_RUN: '30000' }).AUTO_MAX_ACTIONS_PER_RUN).toBe(30_000);
    expect(() => loadConfig({ AUTO_MAX_QUESTIONS_PER_RUN: '0' })).toThrow();
    expect(() => loadConfig({ AUTO_MAX_ACTIONS_PER_RUN: '0' })).toThrow();
  });

  it('loads the free-tier key only through the evaluation secret boundary', () => {
    const environment = { GEMINI_EVAL_API_KEY: 'evaluation-only' };
    expect(loadConfig(environment)).not.toHaveProperty('GEMINI_EVAL_API_KEY');
    expect(loadEvaluationSecrets(environment)).toEqual({
      GEMINI_EVAL_API_KEY: 'evaluation-only',
    });
  });

  it('rejects a live run budget below the per-question budget', () => {
    expect(() =>
      loadConfig({ LIVE_QUESTION_BUDGET_USD: '0.02', LIVE_RUN_BUDGET_USD: '0.01' }),
    ).toThrow(/run budget must be at least/iu);
  });
});
