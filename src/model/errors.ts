import type { ModelProviderName } from './types.js';

export type ProviderErrorCode =
  | 'authentication_failed'
  | 'permission_denied'
  | 'rate_limited'
  | 'request_timeout'
  | 'provider_unavailable'
  | 'invalid_response'
  | 'unsupported_model'
  | 'budget_exceeded'
  | 'unknown_provider_error';

export class ProviderError extends Error {
  public constructor(
    public readonly code: ProviderErrorCode,
    public readonly provider: ModelProviderName,
    message: string,
    public readonly retriable: boolean,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'ProviderError';
  }
}

export function normalizeProviderError(provider: ModelProviderName, error: unknown): ProviderError {
  if (error instanceof ProviderError) return error;
  if (error instanceof DOMException && error.name === 'AbortError') {
    return new ProviderError('request_timeout', provider, 'The model request timed out.', true, {
      cause: error,
    });
  }

  const status = readNumber(error, 'status');
  const code = readString(error, 'code').toLowerCase();
  const name = error instanceof Error ? error.name.toLowerCase() : '';

  if (status === 401 || code.includes('api_key') || code.includes('authentication')) {
    return new ProviderError(
      'authentication_failed',
      provider,
      'The provider rejected its API credentials.',
      false,
      { cause: error },
    );
  }
  if (status === 403 || code.includes('permission')) {
    return new ProviderError(
      'permission_denied',
      provider,
      'The provider denied access to the requested model.',
      false,
      { cause: error },
    );
  }
  if (status === 404 || code.includes('model_not_found')) {
    return new ProviderError(
      'unsupported_model',
      provider,
      'The configured provider model is unavailable.',
      false,
      { cause: error },
    );
  }
  if (status === 429 || code.includes('rate') || code.includes('quota')) {
    return new ProviderError(
      'rate_limited',
      provider,
      'The provider rate limit was reached.',
      true,
      { cause: error },
    );
  }
  if (status !== undefined && status >= 500) {
    return new ProviderError(
      'provider_unavailable',
      provider,
      'The provider is temporarily unavailable.',
      true,
      { cause: error },
    );
  }
  if (name.includes('timeout') || name.includes('connection')) {
    return new ProviderError('request_timeout', provider, 'The model request timed out.', true, {
      cause: error,
    });
  }

  return new ProviderError(
    'unknown_provider_error',
    provider,
    'The provider request failed.',
    false,
    { cause: error },
  );
}

function readNumber(value: unknown, key: string): number | undefined {
  if (typeof value !== 'object' || value === null || !(key in value)) return undefined;
  const candidate = (value as Record<string, unknown>)[key];
  return typeof candidate === 'number' ? candidate : undefined;
}

function readString(value: unknown, key: string): string {
  if (typeof value !== 'object' || value === null || !(key in value)) return '';
  const candidate = (value as Record<string, unknown>)[key];
  return typeof candidate === 'string' ? candidate : '';
}
