import { describe, expect, it } from 'vitest';
import { RectCollisionWorld } from './collision';

describe('RectCollisionWorld', () => {
  const world = new RectCollisionWorld([
    { x: 0, y: 100, width: 300, height: 20 },
    { x: 180, y: 0, width: 20, height: 120 },
  ]);

  it('reports box overlap and grounding without treating touching edges as penetration', () => {
    expect(world.overlapsBox({ x: 50, y: 90 }, { x: 10, y: 10 })).toBe(false);
    expect(world.isGrounded({ x: 50, y: 90 }, { x: 10, y: 10 })).toBe(true);
  });

  it('returns closest segment hit with contact normal', () => {
    const hit = world.castSegment({ x: 20, y: 50 }, { x: 250, y: 50 });
    expect(hit?.point.x).toBeCloseTo(180);
    expect(hit?.normal).toEqual({ x: -1, y: 0 });
  });

  it('stops fast bodies at thin terrain instead of tunneling', () => {
    const result = world.moveBox({ x: 50, y: 50 }, { x: 10_000, y: 0 }, { x: 10, y: 10 }, 1 / 60);
    expect(result.position.x).toBeCloseTo(170, 3);
    expect(result.velocity.x).toBe(0);
    expect(result.hitX).toBe(true);
  });

  it('slides along terrain and records landing', () => {
    const result = world.moveBox({ x: 50, y: 50 }, { x: 120, y: 600 }, { x: 10, y: 10 }, 0.1);
    expect(result.position.x).toBeCloseTo(62);
    expect(result.position.y).toBeCloseTo(90, 3);
    expect(result.grounded).toBe(true);
  });
});
