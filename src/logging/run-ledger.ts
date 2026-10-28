import type { ChoiceQuestion } from '../domain/types.js';

export type QuestionLedgerStatus =
  | 'inspected'
  | 'decided'
  | 'selected'
  | 'submission_pending'
  | 'submitted'
  | 'transition_verified'
  | 'paused'
  | 'failed';

export interface QuestionLedgerEntry {
  contentFingerprint: string;
  latestRenderFingerprint: string;
  status: QuestionLedgerStatus;
  inspections: number;
  decisions: number;
  selections: number;
  submissions: number;
  transitions: number;
  pauses: number;
  failures: number;
}

export type RunFinalStatus = 'running' | 'completed' | 'paused' | 'failed';

export interface RunSummary {
  runId: string;
  finalStatus: RunFinalStatus;
  questionsObserved: number;
  inspections: number;
  decisions: number;
  selections: number;
  submissions: number;
  transitions: number;
  pauses: number;
  failures: number;
}

type LedgerCountField =
  | 'inspections'
  | 'decisions'
  | 'selections'
  | 'submissions'
  | 'transitions'
  | 'pauses'
  | 'failures';

export class RunLedger {
  private readonly entries = new Map<string, QuestionLedgerEntry>();
  private finalStatus: RunFinalStatus = 'running';

  public constructor(public readonly runId: string) {}

  public recordInspection(question: ChoiceQuestion): QuestionLedgerEntry {
    const existing = this.entries.get(question.contentFingerprint);
    if (existing !== undefined) {
      existing.latestRenderFingerprint = question.renderFingerprint;
      existing.inspections += 1;
      if (existing.status === 'transition_verified') existing.status = 'inspected';
      return { ...existing };
    }

    const entry: QuestionLedgerEntry = {
      contentFingerprint: question.contentFingerprint,
      latestRenderFingerprint: question.renderFingerprint,
      status: 'inspected',
      inspections: 1,
      decisions: 0,
      selections: 0,
      submissions: 0,
      transitions: 0,
      pauses: 0,
      failures: 0,
    };
    this.entries.set(question.contentFingerprint, entry);
    return { ...entry };
  }

  public recordDecision(fingerprint: string): void {
    const entry = this.requireEntry(fingerprint);
    this.assertNotCommitted(entry);
    entry.status = 'decided';
    entry.decisions += 1;
  }

  public recordSelection(fingerprint: string): void {
    const entry = this.requireEntry(fingerprint);
    this.assertStatus(entry, ['decided']);
    entry.status = 'selected';
    entry.selections += 1;
  }

  public markSubmissionPending(fingerprint: string): void {
    const entry = this.requireEntry(fingerprint);
    this.assertStatus(entry, ['selected']);
    entry.status = 'submission_pending';
  }

  public markSubmissionVerified(fingerprint: string): void {
    const entry = this.requireEntry(fingerprint);
    this.assertStatus(entry, ['submission_pending']);
    entry.status = 'submitted';
    entry.submissions += 1;
  }

  public markTransitionVerified(fingerprint: string): void {
    const entry = this.requireEntry(fingerprint);
    this.assertStatus(entry, ['submitted']);
    entry.status = 'transition_verified';
    entry.transitions += 1;
  }

  public recordPause(fingerprint: string): void {
    const entry = this.requireEntry(fingerprint);
    entry.status = 'paused';
    entry.pauses += 1;
    this.finalStatus = 'paused';
  }

  public pauseRun(): void {
    this.finalStatus = 'paused';
  }

  public recordFailure(fingerprint?: string): void {
    if (fingerprint !== undefined) {
      const entry = this.requireEntry(fingerprint);
      entry.status = 'failed';
      entry.failures += 1;
    }
    this.finalStatus = 'failed';
  }

  public complete(): void {
    if (this.finalStatus === 'running') this.finalStatus = 'completed';
  }

  public summary(): RunSummary {
    const values = [...this.entries.values()];
    const sum = (field: LedgerCountField): number =>
      values.reduce((total, entry) => total + entry[field], 0);

    return {
      runId: this.runId,
      finalStatus: this.finalStatus,
      questionsObserved: values.length,
      inspections: sum('inspections'),
      decisions: sum('decisions'),
      selections: sum('selections'),
      submissions: sum('submissions'),
      transitions: sum('transitions'),
      pauses: sum('pauses'),
      failures: sum('failures'),
    };
  }

  private requireEntry(fingerprint: string): QuestionLedgerEntry {
    const entry = this.entries.get(fingerprint);
    if (entry === undefined) throw new Error('Question must be inspected before ledger updates.');
    return entry;
  }

  private assertNotCommitted(entry: QuestionLedgerEntry): void {
    if (['submission_pending', 'submitted', 'transition_verified'].includes(entry.status)) {
      throw new Error('A committed question cannot receive another decision.');
    }
  }

  private assertStatus(entry: QuestionLedgerEntry, allowed: QuestionLedgerStatus[]): void {
    if (!allowed.includes(entry.status)) {
      throw new Error(`Invalid ledger transition from ${entry.status}.`);
    }
  }
}
