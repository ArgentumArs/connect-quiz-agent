import { normalizeProviderError, type ProviderError } from './errors.js';
import type { ModelProviderName } from './types.js';

export interface RetryOptions {
  provider: ModelProviderName;
  timeoutMs: number;
  maxAttempts: number;
  sleep?: (milliseconds: number) => Promise<void>;
}

export interface RetryResult<T> {
  value: T;
  attempts: number;
}

export async function executeWithRetry<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  options: RetryOptions,
): Promise<RetryResult<T>> {
  const sleep = options.sleep ?? defaultSleep;
  let lastError: ProviderError | undefined;

  for (let attempt = 1; attempt <= options.maxAttempts; attempt += 1) {
    try {
      const value = await withTimeout(operation, options.timeoutMs);
      return { value, attempts: attempt };
    } catch (error) {
      lastError = normalizeProviderError(options.provider, error);
      if (!lastError.retriable || attempt === options.maxAttempts) throw lastError;
      await sleep(Math.min(250 * 2 ** (attempt - 1), 1_000));
    }
  }

  throw lastError ?? new Error('Retry loop ended unexpectedly.');
}

async function withTimeout<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await operation(controller.signal);
  } finally {
    clearTimeout(timeout);
  }
}

function defaultSleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}
