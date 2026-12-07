export interface SmoothnessSnapshot {
  sampleCount: number;
  excludedSamples: number;
  detectedRefreshHz: number;
  frameBudgetMs: number;
  frameIntervalMs: { p50: number; p95: number; p99: number; max: number };
  frameWorkMs: { p50: number; p95: number; p99: number; max: number };
  overBudgetRate: number;
  missedFrameRate: number;
  overOnePointFiveBudgetRate: number;
  overTwoBudgetRate: number;
  longTasks: number;
  longestTaskMs: number;
}

const DEFAULT_CAPACITY = 2048;

class SampleRing {
  private readonly values: Float64Array;
  private writeIndex = 0;
  private size = 0;

  constructor(capacity: number) {
    this.values = new Float64Array(capacity);
  }

  push(value: number): void {
    this.values[this.writeIndex] = value;
    this.writeIndex = (this.writeIndex + 1) % this.values.length;
    this.size = Math.min(this.size + 1, this.values.length);
  }

  sorted(): number[] {
    const result = new Array<number>(this.size);
    const start = this.size === this.values.length ? this.writeIndex : 0;
    for (let i = 0; i < this.size; i++) result[i] = this.values[(start + i) % this.values.length];
    return result.sort((a, b) => a - b);
  }

  get count(): number {
    return this.size;
  }
}

function percentile(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * fraction))];
}

function stats(sorted: readonly number[]): { p50: number; p95: number; p99: number; max: number } {
  return {
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    p99: percentile(sorted, 0.99),
    max: sorted.at(-1) ?? 0,
  };
}

/** Fixed-capacity, allocation-free recording. Snapshot allocation happens only on demand. */
export class SmoothnessTelemetry {
  private readonly frameIntervals: SampleRing;
  private readonly frameWork: SampleRing;
  private excludedSamples = 0;
  private overBudget = 0;
  private missedFrames = 0;
  private overOnePointFiveBudget = 0;
  private overTwoBudget = 0;
  private longTasks = 0;
  private longestTaskMs = 0;
  private observer: PerformanceObserver | null = null;
  private cadenceEstimateMs = 1000 / 60;
  private cadenceSamples = 0;

  constructor(capacity = DEFAULT_CAPACITY) {
    this.frameIntervals = new SampleRing(capacity);
    this.frameWork = new SampleRing(capacity);
  }

  startLongTaskObserver(): void {
    if (typeof PerformanceObserver === 'undefined') return;
    try {
      this.observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          this.longTasks += 1;
          this.longestTaskMs = Math.max(this.longestTaskMs, entry.duration);
        }
      });
      this.observer.observe({ type: 'longtask' });
    } catch {
      this.observer = null;
    }
  }

  destroy(): void {
    this.observer?.disconnect();
    this.observer = null;
  }

  recordFrame(intervalMs: number, workMs: number, excluded = false): void {
    if (excluded || !Number.isFinite(intervalMs) || intervalMs <= 0 || intervalMs > 1000) {
      this.excludedSamples += 1;
      return;
    }
    this.frameIntervals.push(intervalMs);
    this.frameWork.push(Math.max(0, workMs));

    if (this.cadenceSamples === 0 || intervalMs <= this.cadenceEstimateMs * 1.25) {
      const weight = this.cadenceSamples < 30 ? 1 / (this.cadenceSamples + 1) : 0.02;
      this.cadenceEstimateMs += (intervalMs - this.cadenceEstimateMs) * weight;
      this.cadenceSamples += 1;
    }
    const budget = this.estimateFrameBudgetMs();
    if (intervalMs > budget) this.overBudget += 1;
    if (intervalMs > budget * 1.1) this.missedFrames += 1;
    if (intervalMs > budget * 1.5) this.overOnePointFiveBudget += 1;
    if (intervalMs > budget * 2) this.overTwoBudget += 1;
  }

  snapshot(): SmoothnessSnapshot {
    const intervals = this.frameIntervals.sorted();
    const work = this.frameWork.sorted();
    const budget = this.estimateFrameBudgetMs(intervals);
    const count = this.frameIntervals.count;
    return {
      sampleCount: count,
      excludedSamples: this.excludedSamples,
      detectedRefreshHz: budget > 0 ? 1000 / budget : 0,
      frameBudgetMs: budget,
      frameIntervalMs: stats(intervals),
      frameWorkMs: stats(work),
      overBudgetRate: count > 0 ? this.overBudget / count : 0,
      missedFrameRate: count > 0 ? this.missedFrames / count : 0,
      overOnePointFiveBudgetRate: count > 0 ? this.overOnePointFiveBudget / count : 0,
      overTwoBudgetRate: count > 0 ? this.overTwoBudget / count : 0,
      longTasks: this.longTasks,
      longestTaskMs: this.longestTaskMs,
    };
  }

  private estimateFrameBudgetMs(sorted?: readonly number[]): number {
    const median = sorted && sorted.length >= 30
      ? percentile(sorted, 0.5)
      : this.cadenceEstimateMs;
    if (this.cadenceSamples < 30 && !sorted) return 1000 / 60;
    const commonRates = [60, 75, 90, 100, 120, 144, 165, 180, 200, 240, 360];
    let bestBudget = median;
    let bestError = Number.POSITIVE_INFINITY;
    for (const hz of commonRates) {
      const candidate = 1000 / hz;
      const error = Math.abs(candidate - median);
      if (error < bestError) {
        bestError = error;
        bestBudget = candidate;
      }
    }
    return bestError <= median * 0.12 ? bestBudget : median;
  }
}
