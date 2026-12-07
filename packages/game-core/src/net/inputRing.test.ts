import { describe, expect, it } from 'vitest';
import { TickInputRing } from './inputRing';

const input = (moveX: number) => ({
  moveX,
  aimDirection: { x: 1, y: 0 },
  aimDistance: 100,
  jump: false,
  fire: false,
  hook: false,
});

describe('TickInputRing', () => {
  it('returns sticky last input with intendedTick <= query', () => {
    const ring = new TickInputRing();
    ring.push(1, 1, input(0));
    ring.push(3, 3, input(1));
    ring.push(5, 5, input(-1));

    expect(ring.getForTick(1)?.sequence).toBe(1);
    expect(ring.getForTick(2)?.sequence).toBe(1);
    expect(ring.getForTick(3)?.input.moveX).toBe(1);
    expect(ring.getForTick(4)?.input.moveX).toBe(1);
    expect(ring.getForTick(5)?.input.moveX).toBe(-1);
    expect(ring.getForTick(0)).toBeNull();
  });

  it('overwrites same tick with newer sequence only', () => {
    const ring = new TickInputRing();
    ring.push(2, 2, input(1));
    ring.push(2, 1, input(-1));
    expect(ring.getForTick(2)?.input.moveX).toBe(1);
    ring.push(2, 3, input(0.5));
    expect(ring.getForTick(2)?.input.moveX).toBeCloseTo(0.5);
    expect(ring.getForTick(2)?.sequence).toBe(3);
  });

  it('pendingAfter filters future ticks', () => {
    const ring = new TickInputRing();
    ring.push(1, 1, input(0));
    ring.push(2, 2, input(1));
    ring.push(3, 3, input(-1));
    expect(ring.pendingAfter(1).map((e) => e.intendedTick)).toEqual([2, 3]);
  });

  it('pruneBefore keeps sticky base', () => {
    const ring = new TickInputRing();
    for (let t = 1; t <= 10; t++) ring.push(t, t, input(t / 10));
    ring.pruneBefore(8);
    expect(ring.getForTick(7)?.intendedTick).toBe(7);
    expect(ring.getForTick(5)).toBeNull();
    expect(ring.newest()?.intendedTick).toBe(10);
  });

  it('rebases unacknowledged sequences without collapsing action transitions', () => {
    const ring = new TickInputRing();
    ring.push(10, 10, { ...input(0), jump: true });
    ring.push(11, 11, { ...input(0), jump: false });
    ring.push(12, 12, { ...input(0), fire: true });

    ring.rebaseAfterSequence(9, 20);

    expect(ring.pendingAfter(19).map((entry) => [entry.intendedTick, entry.sequence])).toEqual([
      [20, 10], [21, 11], [22, 12],
    ]);
  });
});
