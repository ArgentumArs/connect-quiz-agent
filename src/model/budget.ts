import { ProviderError } from './errors.js';
import type { ModelProviderName } from './types.js';

export class CostBudget {
  private spentUsd = 0;

  public constructor(public readonly limitUsd: number) {
    if (!Number.isFinite(limitUsd) || limitUsd < 0) {
      throw new Error('Cost budget must be a non-negative finite number.');
    }
  }

  public get spent(): number {
    return this.spentUsd;
  }

  public get remaining(): number {
    return Math.max(0, this.limitUsd - this.spentUsd);
  }

  public assertCanSpend(estimatedUsd: number, provider: ModelProviderName): void {
    if (estimatedUsd > this.remaining + Number.EPSILON) {
      throw new ProviderError(
        'budget_exceeded',
        provider,
        'The configured model cost budget would be exceeded.',
        false,
      );
    }
  }

  public record(actualUsd: number): void {
    if (!Number.isFinite(actualUsd) || actualUsd < 0) {
      throw new Error('Recorded model cost must be a non-negative finite number.');
    }
    this.spentUsd = Math.round((this.spentUsd + actualUsd) * 1_000_000_000) / 1_000_000_000;
  }
}
