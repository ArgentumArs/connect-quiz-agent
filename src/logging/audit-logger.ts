import { randomUUID } from 'node:crypto';
import { appendFile, mkdir } from 'node:fs/promises';
import { relative, resolve, sep } from 'node:path';

import type { PageState } from '../domain/types.js';
import { sanitizeForLog, type JsonValue } from './redaction.js';

export type AuditEventType =
  | 'run_started'
  | 'page_inspected'
  | 'informational_dialog_dismissed'
  | 'decision_received'
  | 'suggestion_displayed'
  | 'suggestion_review_required'
  | 'suggestion_stale'
  | 'suggestion_retry_requested'
  | 'model_budget_exhausted'
  | 'model_request_failed'
  | 'evaluation_started'
  | 'candidate_evaluated'
  | 'evaluation_completed'
  | 'options_selected'
  | 'selection_cleared'
  | 'submission_cancelled'
  | 'automatic_started'
  | 'automatic_stop_requested'
  | 'automatic_limit_reached'
  | 'manual_handoff_started'
  | 'manual_handoff_resumed'
  | 'repeated_question_observed'
  | 'next_question_clicked'
  | 'submission_pending'
  | 'submission_verified'
  | 'transition_verified'
  | 'run_paused'
  | 'failure'
  | 'run_completed';

export type AuditSeverity = 'info' | 'warning' | 'error';

export interface AuditEvent {
  timestamp: string;
  runId: string;
  type: AuditEventType;
  severity: AuditSeverity;
  data: JsonValue;
}

export interface AuditLoggerOptions {
  artifactsDirectory: string;
  includeQuestionContent: boolean;
  projectRoot?: string;
  now?: Date;
  runId?: string;
}

export class AuditLogger {
  public readonly runId: string;
  public readonly runDirectory: string;
  public readonly eventFilePath: string;
  public readonly includeQuestionContent: boolean;
  private writeChain: Promise<void> = Promise.resolve();

  private constructor(options: AuditLoggerOptions, runDirectory: string) {
    this.runId = options.runId ?? randomUUID();
    this.runDirectory = runDirectory;
    this.eventFilePath = resolve(runDirectory, 'events.jsonl');
    this.includeQuestionContent = options.includeQuestionContent;
  }

  public static async create(options: AuditLoggerOptions): Promise<AuditLogger> {
    const runId = options.runId ?? randomUUID();
    const timestamp = formatRunTimestamp(options.now ?? new Date());
    const root = resolveArtifactsRoot(options.artifactsDirectory, options.projectRoot);
    const runDirectory = resolve(root, 'runs', `${timestamp}_${runId}`);
    await mkdir(runDirectory, { recursive: true });
    return new AuditLogger({ ...options, runId }, runDirectory);
  }

  public log(
    type: AuditEventType,
    data: unknown = {},
    severity: AuditSeverity = 'info',
  ): Promise<void> {
    const event: AuditEvent = {
      timestamp: new Date().toISOString(),
      runId: this.runId,
      type,
      severity,
      data: sanitizeForLog(data),
    };
    const line = `${JSON.stringify(event)}\n`;
    this.writeChain = this.writeChain.then(() => appendFile(this.eventFilePath, line, 'utf8'));
    return this.writeChain;
  }

  public pageInspectionData(state: PageState): JsonValue {
    if (state.kind !== 'choice_question') {
      switch (state.kind) {
        case 'feedback':
          return sanitizeForLog({ kind: state.kind, result: state.result });
        case 'unexpected':
          return sanitizeForLog({ kind: state.kind, diagnosticCode: state.diagnosticCode });
        case 'unsupported_question':
          return sanitizeForLog({
            kind: state.kind,
            detectedType: state.detectedType,
            reason: state.reason,
          });
        default:
          return sanitizeForLog({ kind: state.kind });
      }
    }

    const data: Record<string, unknown> = {
      kind: state.kind,
      questionType: state.question.questionType,
      optionCount: state.question.options.length,
      hasImages: state.question.hasImages,
      contentFingerprint: state.question.contentFingerprint,
      renderFingerprint: state.question.renderFingerprint,
    };

    if (this.includeQuestionContent) {
      data['prompt'] = state.question.prompt;
      data['options'] = state.question.options.map(({ id, text, disabled }) => ({
        id,
        text,
        disabled,
      }));
    }

    return sanitizeForLog(data);
  }

  public async close(): Promise<void> {
    await this.writeChain;
  }
}

export function resolveArtifactsRoot(
  configuredDirectory: string,
  projectRoot: string = process.cwd(),
): string {
  const resolvedProject = resolve(projectRoot);
  const resolvedArtifacts = resolve(resolvedProject, configuredDirectory);
  const relation = relative(resolvedProject, resolvedArtifacts);

  if (relation === '' || relation === '..' || relation.startsWith(`..${sep}`)) {
    throw new Error('Artifacts directory must be a child of the project directory.');
  }
  return resolvedArtifacts;
}

function formatRunTimestamp(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/gu, '')
    .replace(/\.\d{3}Z$/u, 'Z');
}
