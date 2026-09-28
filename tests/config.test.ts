import { describe, expect, it } from 'vitest';

import { loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('uses safe non-submitting defaults', () => {
    const config = loadConfig({});

    expect(config.RUN_MODE).toBe('inspect');
    expect(config.ALLOW_SANDBOX_SUBMISSION).toBe(false);
    expect(config.LOG_QUESTION_CONTENT).toBe(false);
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
});
