import { describe, expect, it } from 'vitest';
import { AdaptiveQuality } from './AdaptiveQuality';
import type { SmoothnessSnapshot } from './SmoothnessTelemetry';

const sample = (work: number, missed: number): SmoothnessSnapshot => ({
  sampleCount: 500, excludedSamples: 0, detectedRefreshHz: 165, frameBudgetMs: 6,
  frameIntervalMs: { p50: 6, p95: 6, p99: 6, max: 6 },
  frameWorkMs: { p50: work, p95: work, p99: work, max: work },
  overBudgetRate: 0, missedFrameRate: missed, overOnePointFiveBudgetRate: 0, overTwoBudgetRate: 0,
  longTasks: 0, longestTaskMs: 0,
});

describe('AdaptiveQuality', () => {
  it('downgrades after sustained pressure and observes cooldown', () => {
    const quality = new AdaptiveQuality();
    expect(quality.update(sample(5.8, 0.04), 1_000)).toBeNull();
    expect(quality.update(sample(5.8, 0.04), 3_100)).toBe('balanced');
    expect(quality.update(sample(5.8, 0.04), 6_000)).toBeNull();
  });
});
