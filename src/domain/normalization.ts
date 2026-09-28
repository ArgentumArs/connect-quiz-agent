export function normalizeWhitespace(value: string): string {
  return value.normalize('NFKC').replace(/\s+/gu, ' ').trim();
}

export function normalizeForFingerprint(value: string): string {
  return normalizeWhitespace(value).toLocaleLowerCase('en-US');
}
