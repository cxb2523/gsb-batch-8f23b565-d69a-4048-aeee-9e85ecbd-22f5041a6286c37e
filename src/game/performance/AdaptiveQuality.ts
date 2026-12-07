import type { SmoothnessSnapshot } from './SmoothnessTelemetry';

export type QualityTier = 'high' | 'balanced' | 'performance';

const TIERS: readonly QualityTier[] = ['performance', 'balanced', 'high'];

export class AdaptiveQuality {
  private tierIndex = 2;
  private pressureSinceMs = 0;
  private stableSinceMs = 0;
  private lastTransitionMs = Number.NEGATIVE_INFINITY;

  get tier(): QualityTier { return TIERS[this.tierIndex]!; }

  update(sample: SmoothnessSnapshot, nowMs: number): QualityTier | null {
    if (sample.sampleCount < 120 || nowMs - this.lastTransitionMs < 10_000) return null;
    const pressured = sample.frameWorkMs.p95 > sample.frameBudgetMs * 0.9 || sample.missedFrameRate > 0.03;
    const stable = sample.frameWorkMs.p95 < sample.frameBudgetMs * 0.65 && sample.missedFrameRate < 0.01;
    if (pressured) {
      this.stableSinceMs = 0;
      if (this.pressureSinceMs === 0) this.pressureSinceMs = nowMs;
      if (nowMs - this.pressureSinceMs >= 2_000 && this.tierIndex > 0) return this.transition(this.tierIndex - 1, nowMs);
    } else this.pressureSinceMs = 0;
    if (stable) {
      if (this.stableSinceMs === 0) this.stableSinceMs = nowMs;
      if (nowMs - this.stableSinceMs >= 10_000 && this.tierIndex < TIERS.length - 1) return this.transition(this.tierIndex + 1, nowMs);
    } else this.stableSinceMs = 0;
    return null;
  }

  private transition(index: number, nowMs: number): QualityTier {
    this.tierIndex = index;
    this.lastTransitionMs = nowMs;
    this.pressureSinceMs = 0;
    this.stableSinceMs = 0;
    return this.tier;
  }
}

