import { describe, expect, it } from 'vitest';
import { SmoothTime } from './SmoothTime';

describe('SmoothTime', () => {
  it('free-runs from target at wall-clock rate', () => {
    const clock = new SmoothTime();
    clock.init(1000, 0);
    expect(clock.get(100)).toBeCloseTo(1100);
  });

  it('rejects single large late spikes', () => {
    const clock = new SmoothTime();
    clock.init(0, 0);
    const updated = clock.update(100, -80, 'up', 10);
    expect(updated).toBe(false);
    expect(clock.getSpikeCounter()).toBeGreaterThan(0);
    // Value should still free-run from original target
    expect(clock.get(10)).toBeCloseTo(10);
  });

  it('speeds up adjust after repeated late samples', () => {
    const clock = new SmoothTime();
    clock.init(0, 0);
    for (let i = 0; i < 5; i++) {
      clock.update(100 + i, -80, 'up', i * 10);
    }
    expect(clock.getAdjustSpeed('up')).toBeGreaterThan(0.3);
  });

  it('decays adjust speed on early samples toward floor', () => {
    const clock = new SmoothTime();
    clock.init(0, 0);
    clock.setAdjustSpeed('down', 10);
    clock.update(50, 20, 'down', 10);
    expect(clock.getAdjustSpeed('down')).toBeLessThan(10);
    expect(clock.getAdjustSpeed('down')).toBeGreaterThanOrEqual(2);
  });

  it('applies margin on get', () => {
    const clock = new SmoothTime();
    clock.init(0, 0);
    clock.updateMargin(25);
    expect(clock.get(0)).toBeCloseTo(25);
  });

});
