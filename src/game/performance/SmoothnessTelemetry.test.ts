import { describe, expect, it } from 'vitest';
import { SmoothnessTelemetry } from './SmoothnessTelemetry';

describe('SmoothnessTelemetry', () => {
  it.each([60, 120, 144, 165, 240])('detects %i Hz cadence', (hz) => {
    const telemetry = new SmoothnessTelemetry(512);
    const interval = 1000 / hz;
    for (let i = 0; i < 300; i++) telemetry.recordFrame(interval + Math.sin(i) * 0.02, interval * 0.2);
    const snapshot = telemetry.snapshot();
    expect(snapshot.detectedRefreshHz).toBeCloseTo(hz, 3);
    expect(snapshot.frameIntervalMs.p99).toBeLessThan(interval * 1.01);
  });

  it('counts cadence misses and excludes invalid transitions', () => {
    const telemetry = new SmoothnessTelemetry(64);
    for (let i = 0; i < 40; i++) telemetry.recordFrame(1000 / 60, 2);
    telemetry.recordFrame(30, 10);
    telemetry.recordFrame(40, 12);
    telemetry.recordFrame(500, 1, true);
    const snapshot = telemetry.snapshot();
    expect(snapshot.sampleCount).toBe(42);
    expect(snapshot.excludedSamples).toBe(1);
    expect(snapshot.overBudgetRate).toBeGreaterThan(0);
    expect(snapshot.missedFrameRate).toBeGreaterThan(0);
    expect(snapshot.overTwoBudgetRate).toBeGreaterThan(0);
  });

  it('keeps only fixed-capacity newest samples', () => {
    const telemetry = new SmoothnessTelemetry(32);
    for (let i = 0; i < 100; i++) telemetry.recordFrame(4, i);
    const snapshot = telemetry.snapshot();
    expect(snapshot.sampleCount).toBe(32);
    expect(snapshot.frameWorkMs.max).toBe(99);
    expect(snapshot.frameWorkMs.p50).toBeGreaterThanOrEqual(82);
  });
});
