import { describe, expect, it } from 'vitest';
import { stepBallistic, type BallisticBody, type BallisticTuning } from './ballistics';
import { RectCollisionWorld } from './collision';

const DT = 1 / 60;
const tuning: BallisticTuning = { gravity: 1_400, dynamicCollisionRadius: 6, maxVelocity: 20_000 };

describe('stepBallistic', () => {
  it('matches analytic TeeWorlds grenade trajectory samples', () => {
    const body: BallisticBody = { position: { x: 0, y: 0 }, velocity: { x: 1_000, y: 0 }, age: 0, lifetime: 2 };
    const world = new RectCollisionWorld([]);
    for (let tick = 0; tick < 30; tick += 1) stepBallistic(body, world, tuning, DT);
    expect(body.position.x).toBeCloseTo(500);
    expect(body.position.y).toBeCloseTo(175);
    expect(body.velocity.y).toBeCloseTo(700);
  });

  it('sweeps point trajectory into thin terrain without tunneling', () => {
    const body: BallisticBody = { position: { x: 0, y: 50 }, velocity: { x: 20_000, y: 0 }, age: 0, lifetime: 2 };
    const world = new RectCollisionWorld([{ x: 100, y: 0, width: 4, height: 100 }]);
    const result = stepBallistic(body, world, { ...tuning, gravity: 0 }, DT);
    expect(result.impact?.kind).toBe('terrain');
    expect(body.position.x).toBeCloseTo(100);
  });

  it('hits dynamic circles and reports collider identity', () => {
    const body: BallisticBody = { position: { x: 0, y: 50 }, velocity: { x: 12_000, y: 0 }, age: 0, lifetime: 2 };
    const result = stepBallistic(body, new RectCollisionWorld([]), { ...tuning, gravity: 0 }, DT, [
      { id: 'target', position: { x: 100, y: 50 }, radius: 28 },
    ]);
    expect(result.impact?.kind).toBe('dynamic');
    if (result.impact?.kind === 'dynamic') expect(result.impact.colliderId).toBe('target');
    expect(body.position.x).toBeCloseTo(66);
  });

  it('selects earliest terrain or dynamic impact', () => {
    const body: BallisticBody = { position: { x: 0, y: 50 }, velocity: { x: 12_000, y: 0 }, age: 0, lifetime: 2 };
    const world = new RectCollisionWorld([{ x: 150, y: 0, width: 4, height: 100 }]);
    const result = stepBallistic(body, world, { ...tuning, gravity: 0 }, DT, [
      { id: 7, position: { x: 100, y: 50 }, radius: 28 },
    ]);
    expect(result.impact?.kind).toBe('dynamic');
    expect(body.position.x).toBeLessThan(150);
  });

  it('reports timeout independently from collision', () => {
    const body: BallisticBody = { position: { x: 0, y: 0 }, velocity: { x: 0, y: 0 }, age: 0, lifetime: DT };
    expect(stepBallistic(body, new RectCollisionWorld([]), tuning, DT).expired).toBe(true);
  });
});
