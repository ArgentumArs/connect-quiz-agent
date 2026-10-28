import { describe, expect, it } from 'vitest';

import { parseEvaluationArguments } from '../../src/evaluation/command.js';

describe('evaluation command arguments', () => {
  it('defaults to the local ignored iteration dataset', () => {
    expect(parseEvaluationArguments([])).toEqual({
      stage: 'iteration',
      datasetPath: 'evaluation/datasets/approved-v1.jsonl',
    });
  });

  it('requires a complete iteration report path before release evaluation', () => {
    expect(() => parseEvaluationArguments(['--stage=release'])).toThrow(/iteration-report/);
  });

  it('accepts explicit release paths', () => {
    expect(
      parseEvaluationArguments([
        '--stage=release',
        '--dataset=private.jsonl',
        '--iteration-report=iteration.json',
      ]),
    ).toEqual({
      stage: 'release',
      datasetPath: 'private.jsonl',
      iterationReportPath: 'iteration.json',
    });
  });

  it('accepts a provider filter for a provider-first benchmark', () => {
    expect(parseEvaluationArguments(['--provider=gemini', '--tier=paid'])).toEqual({
      stage: 'iteration',
      datasetPath: 'evaluation/datasets/approved-v1.jsonl',
      provider: 'gemini',
      tier: 'paid',
    });
  });

  it('rejects unsupported provider filters', () => {
    expect(() => parseEvaluationArguments(['--provider=mock'])).toThrow(/provider/);
    expect(() => parseEvaluationArguments(['--tier=trial'])).toThrow(/tier/);
  });
});
