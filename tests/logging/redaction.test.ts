import { describe, expect, it } from 'vitest';

import { redactText, sanitizeForLog } from '../../src/logging/redaction.js';

describe('sanitizeForLog', () => {
  it('redacts sensitive keys recursively', () => {
    expect(
      sanitizeForLog({
        authorization: 'Bearer private',
        nested: {
          apiKey: 'key-value',
          cookie: 'session=value',
          sessionStorage: { launchToken: 'token-value' },
        },
        safeCount: 3,
      }),
    ).toEqual({
      authorization: '[REDACTED]',
      nested: {
        apiKey: '[REDACTED]',
        cookie: '[REDACTED]',
        sessionStorage: '[REDACTED]',
      },
      safeCount: 3,
    });
  });

  it('redacts common identifiers and credentials embedded in text', () => {
    const sanitized = redactText(
      'Contact learner@example.edu with Bearer abc.def-123 or visit https://example.test/quiz?user=42#answer.',
    );

    expect(sanitized).toContain('[REDACTED_EMAIL]');
    expect(sanitized).toContain('Bearer [REDACTED]');
    expect(sanitized).toContain('https://example.test/quiz?[REDACTED]');
    expect(sanitized).not.toContain('learner@example.edu');
    expect(sanitized).not.toContain('user=42');
  });

  it('handles circular objects without throwing', () => {
    const value: { name: string; self?: unknown } = { name: 'safe' };
    value.self = value;

    expect(sanitizeForLog(value)).toEqual({ name: 'safe', self: '[REDACTED_CIRCULAR]' });
  });
});
