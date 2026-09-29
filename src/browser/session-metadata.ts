import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

import { z } from 'zod';

const sessionMetadataSchema = z
  .object({
    schemaVersion: z.literal(2),
    capturedAt: z.string().datetime(),
    quizUrl: z.string().url(),
    authorizedOrigin: z.string().url(),
    sessionStorage: z.record(z.string(), z.string()),
  })
  .strict();

export type SessionMetadata = z.infer<typeof sessionMetadataSchema>;

export function resolveProjectPath(path: string, cwd: string = process.cwd()): string {
  return resolve(cwd, path);
}

export async function writeSessionMetadata(path: string, metadata: SessionMetadata): Promise<void> {
  const parsed = sessionMetadataSchema.parse(metadata);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(parsed, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  await restrictFilePermissions(path);
}

export async function readSessionMetadata(path: string): Promise<SessionMetadata> {
  const contents = await readFile(path, 'utf8');
  return sessionMetadataSchema.parse(JSON.parse(contents) as unknown);
}

export function createSessionMetadata(
  quizUrl: string,
  sessionStorage: Record<string, string>,
  now: Date = new Date(),
): SessionMetadata {
  const url = new URL(quizUrl);
  if (url.protocol !== 'https:') {
    throw new Error('Captured quiz URL must use HTTPS.');
  }

  return {
    schemaVersion: 2,
    capturedAt: now.toISOString(),
    quizUrl: url.href,
    authorizedOrigin: url.origin,
    sessionStorage,
  };
}

export async function restrictFilePermissions(path: string): Promise<void> {
  try {
    await chmod(path, 0o600);
  } catch {
    // Windows ACLs do not always map to POSIX modes. The ignored .auth directory remains required.
  }
}
