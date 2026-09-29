export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

const sensitiveKeyPattern =
  /api.?key|authorization|cookie|credential|password|secret|session.?storage|storage.?state|token/iu;
const emailPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu;
const bearerPattern = /\bBearer\s+[A-Za-z0-9._~+/=-]+/giu;
const jwtPattern = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/gu;
const urlPattern = /https?:\/\/[^\s"'<>]+/giu;

export function sanitizeForLog(value: unknown): JsonValue {
  return sanitizeValue(value, undefined, new WeakSet<object>());
}

function sanitizeValue(value: unknown, key: string | undefined, seen: WeakSet<object>): JsonValue {
  if (key !== undefined && sensitiveKeyPattern.test(key)) {
    return '[REDACTED]';
  }
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return redactText(value);
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'symbol') return value.description ?? '[SYMBOL]';
  if (typeof value === 'function') return '[FUNCTION]';

  if (seen.has(value)) return '[REDACTED_CIRCULAR]';
  seen.add(value);

  if (Array.isArray(value)) {
    return value.slice(0, 100).map((item) => sanitizeValue(item, undefined, seen));
  }

  const output: { [key: string]: JsonValue } = {};
  for (const [property, propertyValue] of Object.entries(value)) {
    output[property] = sanitizeValue(propertyValue, property, seen);
  }
  return output;
}

export function redactText(value: string): string {
  return value
    .replace(bearerPattern, 'Bearer [REDACTED]')
    .replace(jwtPattern, '[REDACTED_TOKEN]')
    .replace(emailPattern, '[REDACTED_EMAIL]')
    .replace(urlPattern, redactUrlMatch);
}

function redactUrlMatch(value: string): string {
  try {
    const url = new URL(value);
    return `${url.origin}${url.pathname}${url.search || url.hash ? '?[REDACTED]' : ''}`;
  } catch {
    return '[REDACTED_URL]';
  }
}
