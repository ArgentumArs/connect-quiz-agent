import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import type { AppConfig } from '../config.js';
import { loadEvaluationSecrets } from '../config.js';
import { AuditLogger, resolveArtifactsRoot } from '../logging/audit-logger.js';
import { createEvaluationProvider } from '../model/factory.js';
import type { ModelProviderName, PricingTier } from '../model/types.js';
import { rankCandidates } from './scoring.js';
import { addRiskGatedCascadeSimulations } from './cascade.js';
import { ITERATION_CANDIDATES } from './catalog.js';
import { loadEvaluationDataset } from './dataset.js';
import { evaluationReportSchema } from './schemas.js';
import { runEvaluation, type EvaluationBinding } from './runner.js';
import type { EvaluationCandidate, EvaluationReport } from './types.js';

export interface EvaluationCommandOptions {
  stage: 'iteration' | 'release';
  datasetPath: string;
  iterationReportPath?: string;
  provider?: Exclude<ModelProviderName, 'mock'>;
  tier?: PricingTier;
}

export async function runEvaluationCommand(
  config: AppConfig,
  environment: NodeJS.ProcessEnv,
  options: EvaluationCommandOptions,
): Promise<string> {
  const dataset = await loadEvaluationDataset(resolve(options.datasetPath));
  const selectedCandidates =
    options.stage === 'iteration'
      ? [...ITERATION_CANDIDATES]
      : await loadReleaseCandidates(options.iterationReportPath);
  const providerCandidates = options.provider
    ? selectedCandidates.filter((candidate) => candidate.provider === options.provider)
    : selectedCandidates;
  const candidates = options.tier
    ? providerCandidates.filter((candidate) => candidate.pricingTier === options.tier)
    : providerCandidates;
  if (candidates.length === 0) {
    throw new Error(`No ${options.provider ?? 'requested'} evaluation candidates are configured.`);
  }
  if (options.stage === 'release' && candidates.length < 3) {
    throw new Error('Release evaluation requires three candidates after provider filtering.');
  }
  const secrets = loadEvaluationSecrets(environment);
  const bindings: EvaluationBinding[] = candidates.map((candidate) => ({
    candidate,
    provider: createEvaluationProvider(candidate, config, secrets),
  }));
  const logger = await AuditLogger.create({
    artifactsDirectory: config.ARTIFACTS_DIR,
    includeQuestionContent: false,
  });

  try {
    await logger.log('evaluation_started', {
      stage: options.stage,
      datasetHash: dataset.hash,
      itemCount: options.stage === 'iteration' ? 30 : 100,
      candidateIds: candidates.map((candidate) => candidate.id),
      budgetLimitUsd: config.EVAL_BUDGET_USD,
    });

    const singleModelReport = await runEvaluation({
      stage: options.stage,
      dataset,
      bindings,
      budgetUsd: config.EVAL_BUDGET_USD,
    });
    const report =
      options.stage === 'release'
        ? addRiskGatedCascadeSimulations(singleModelReport, dataset)
        : singleModelReport;
    for (const metrics of report.metrics) {
      await logger.log('candidate_evaluated', metrics);
    }
    await logger.log('evaluation_completed', {
      complete: report.complete,
      paidCostUsd: report.paidCostUsd,
      eligibleCandidateIds: rankCandidates(report.metrics)
        .filter((metrics) => metrics.eligible)
        .map((metrics) => metrics.candidateId),
    });

    const reportPath = await writeEvaluationReport(config, report);
    console.log(formatEvaluationSummary(report, reportPath));
    return reportPath;
  } finally {
    await logger.close();
  }
}

export function parseEvaluationArguments(args: string[]): EvaluationCommandOptions {
  const values = new Map<string, string>();
  for (const argument of args) {
    const match = /^--([^=]+)=(.+)$/u.exec(argument);
    if (match === null || match[1] === undefined || match[2] === undefined) {
      throw new Error(`Invalid evaluation argument: ${argument}. Use --name=value.`);
    }
    values.set(match[1], match[2]);
  }

  const stage = values.get('stage') ?? 'iteration';
  if (stage !== 'iteration' && stage !== 'release') {
    throw new Error('Evaluation stage must be iteration or release.');
  }
  const datasetPath = values.get('dataset') ?? 'evaluation/datasets/approved-v1.jsonl';
  const iterationReportPath = values.get('iteration-report');
  const provider = values.get('provider');
  const tier = values.get('tier');

  if (
    provider !== undefined &&
    provider !== 'gemini' &&
    provider !== 'openai' &&
    provider !== 'anthropic'
  ) {
    throw new Error('Evaluation provider must be gemini, openai, or anthropic.');
  }
  if (tier !== undefined && tier !== 'free' && tier !== 'paid') {
    throw new Error('Evaluation tier must be free or paid.');
  }

  if (stage === 'release' && iterationReportPath === undefined) {
    throw new Error('Release evaluation requires --iteration-report=PATH.');
  }
  return {
    stage,
    datasetPath,
    ...(iterationReportPath === undefined ? {} : { iterationReportPath }),
    ...(provider === undefined ? {} : { provider }),
    ...(tier === undefined ? {} : { tier }),
  };
}

async function loadReleaseCandidates(path: string | undefined): Promise<EvaluationCandidate[]> {
  if (path === undefined) throw new Error('Iteration report path is required.');
  const report = evaluationReportSchema.parse(
    JSON.parse(await readFile(resolve(path), 'utf8')) as unknown,
  );
  if (report.stage !== 'iteration' || !report.complete) {
    throw new Error('Release evaluation requires a complete iteration report.');
  }
  const catalogById = new Map(ITERATION_CANDIDATES.map((candidate) => [candidate.id, candidate]));
  const selected = rankCandidates(report.metrics)
    .map((metrics) => catalogById.get(metrics.candidateId))
    .filter((candidate): candidate is EvaluationCandidate => candidate !== undefined)
    .slice(0, 3);
  if (selected.length < 3) throw new Error('Iteration report does not contain three candidates.');
  return selected;
}

async function writeEvaluationReport(config: AppConfig, report: EvaluationReport): Promise<string> {
  const root = resolveArtifactsRoot(config.ARTIFACTS_DIR);
  const timestamp = report.createdAt.replace(/[-:]/gu, '').replace(/\.\d{3}Z$/u, 'Z');
  const directory = resolve(root, 'evaluations', `${timestamp}_${report.stage}`);
  await mkdir(directory, { recursive: true });
  const path = resolve(directory, 'report.json');
  await writeFile(path, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return path;
}

function formatEvaluationSummary(report: EvaluationReport, reportPath: string): string {
  const ranked = rankCandidates(report.metrics);
  const winner = report.complete ? ranked.find((metrics) => metrics.eligible) : undefined;
  return [
    `Evaluation stage: ${report.stage}`,
    `Dataset hash: ${report.datasetHash}`,
    `Questions evaluated: ${report.datasetItemCount}`,
    `Paid cost: $${report.paidCostUsd.toFixed(6)} / $${report.budgetLimitUsd.toFixed(2)}`,
    `Complete: ${report.complete ? 'yes' : 'no'}`,
    `Eligible route: ${winner?.candidateId ?? 'none'}`,
    `Report: ${reportPath}`,
  ].join('\n');
}
