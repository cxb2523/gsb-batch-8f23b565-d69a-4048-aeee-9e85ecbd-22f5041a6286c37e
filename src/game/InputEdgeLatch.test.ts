import { describe, expect, it } from 'vitest';
import type { PlayerInput } from '@hookblast/game-core';
import { InputEdgeLatch } from './InputEdgeLatch';

const input = (pressed = false): PlayerInput => ({
  moveX: 0,
  aimDirection: { x: 1, y: 0 },
  jump: pressed,
  fire: pressed,
  hook: pressed,
});

describe('InputEdgeLatch', () => {
  it('consumes a sub-tick press once', () => {
    const latch = new InputEdgeLatch();
    latch.sample(input(true));
    latch.sample(input(false));
    expect(latch.consume(input(false))).toMatchObject({ jump: true, fire: true, hook: true });
    expect(latch.consume(input(false))).toMatchObject({ jump: false, fire: false, hook: false });
  });

  it('preserves held controls without inventing new edges', () => {
    const latch = new InputEdgeLatch();
    latch.sample(input(true));
    expect(latch.consume(input(true)).jump).toBe(true);
    expect(latch.consume(input(true)).jump).toBe(true);
    latch.sample(input(false));
    expect(latch.consume(input(false)).jump).toBe(false);
  });
});
