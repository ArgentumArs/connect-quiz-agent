import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const source = resolve(
  process.argv[2] ?? 'artifacts/evaluations/20261027T003126Z_release/report.json',
);
const destination = resolve(process.argv[3] ?? 'config/approved-release-report.json');
const parsed: unknown = JSON.parse(await readFile(source, 'utf8'));

if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
  throw new Error('Source release report must be a JSON object.');
}
const report = parsed as Record<string, unknown>;
if (
  report['schemaVersion'] !== 2 ||
  report['stage'] !== 'release' ||
  report['complete'] !== true ||
  report['datasetItemCount'] !== 100
) {
  throw new Error('Source must be a complete 100-question schema-v2 release report.');
}

const publicReport = { ...report, observations: [] };
await mkdir(dirname(destination), { recursive: true });
await writeFile(destination, `${JSON.stringify(publicReport, null, 2)}\n`, 'utf8');
console.log(`Wrote sanitized approved policy report to ${destination}.`);
