import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { evaluationItemSchema } from './schemas.js';
import type { EvaluationDataset, EvaluationItem, EvaluationTag } from './types.js';

const identifierPatterns = [
  /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/iu,
  /learning\.mheducation\.com/iu,
  /\b(?:student|course|assignment|section)\s*(?:id|number)\b/iu,
  /\bBearer\s+[A-Za-z0-9._~+/=-]+/iu,
];

export async function loadEvaluationDataset(path: string): Promise<EvaluationDataset> {
  const raw = await readFile(path, 'utf8');
  const items = raw
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((line, index) => {
      let value: unknown;
      try {
        value = JSON.parse(line) as unknown;
      } catch (error) {
        throw new Error(`Evaluation dataset line ${index + 1} is not valid JSON.`, {
          cause: error,
        });
      }
      return evaluationItemSchema.parse(value);
    });

  const ids = new Set<string>();
  for (const item of items) {
    if (ids.has(item.id)) throw new Error(`Duplicate evaluation item ID: ${item.id}.`);
    ids.add(item.id);
    assertSanitizedItem(item);
  }

  return {
    hash: createHash('sha256').update(raw).digest('hex'),
    items,
    tagCounts: countTags(items),
  };
}

export function assertSanitizedItem(item: EvaluationItem): void {
  const text = [item.prompt, ...item.options.map((option) => option.text)].join('\n');
  if (identifierPatterns.some((pattern) => pattern.test(text))) {
    throw new Error(`Evaluation item ${item.id} contains a prohibited identifier pattern.`);
  }
}

function countTags(items: EvaluationItem[]): Record<EvaluationTag, number> {
  const counts: Record<EvaluationTag, number> = {
    multi_select: 0,
    negation: 0,
    ambiguous: 0,
    long: 0,
    difficult: 0,
  };
  for (const item of items) {
    for (const tag of item.tags) counts[tag] += 1;
  }
  return counts;
}
