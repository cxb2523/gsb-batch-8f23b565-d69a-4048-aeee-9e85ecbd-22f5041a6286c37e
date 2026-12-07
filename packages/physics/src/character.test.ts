import { describe, expect, it } from 'vitest';
import { applyImpulse, stepCharacter, stepCharacterWorld } from './character';
import { RectCollisionWorld } from './collision';
import { distance } from './math';
import { createCharacterState } from './state';
import { TEE_PHYSICS_TUNING } from './tuning';
import type { CharacterInput, PhysicsTuning } from './types';

const DT = 1 / 60;
const world = new RectCollisionWorld([
  { x: 0, y: 200, width: 600, height: 20 },
  { x: 400, y: 0, width: 20, height: 220 },
]);
const tuning: PhysicsTuning = { ...TEE_PHYSICS_TUNING, bodyHalfSize: { x: 14, y: 14 } };
const input = (overrides: Partial<CharacterInput> = {}): CharacterInput => ({
  direction: 0,
  aimDirection: { x: 1, y: 0 },
  jump: false,
  hook: false,
  ...overrides,
});

describe('stepCharacter movement', () => {
  it('uses TeeWorlds-style ground acceleration and stopping friction', () => {
    const state = createCharacterState({ x: 100, y: 186 });
    stepCharacter(state, input({ direction: 1 }), world, tuning, DT);
    expect(state.velocity.x).toBeCloseTo(tuning.groundControlAcceleration * DT);
    const moving = state.velocity.x;
    stepCharacter(state, input(), world, tuning, DT);
    expect(state.velocity.x).toBeLessThan(moving);
  });

  it('uses lower air control and applies terminal fall speed', () => {
    const state = createCharacterState({ x: 100, y: 50 });
    stepCharacter(state, input({ direction: 1 }), world, tuning, DT);
    expect(state.velocity.x).toBeCloseTo(tuning.airControlAcceleration * DT);
    state.velocity.y = tuning.maxFallSpeed;
    stepCharacter(state, input(), world, tuning, DT);
    expect(state.velocity.y).toBeLessThanOrEqual(tuning.maxFallSpeed);
  });

  it('allows ground jump plus one air jump, but rejects held and third jumps', () => {
    const state = createCharacterState({ x: 100, y: 186 });
    expect(stepCharacter(state, input({ jump: true }), world, tuning, DT)).toContainEqual({ type: 'ground-jump' });
    expect(stepCharacter(state, input({ jump: true }), world, tuning, DT)).toHaveLength(0);
    stepCharacter(state, input(), world, tuning, DT);
    expect(stepCharacter(state, input({ jump: true }), world, tuning, DT)).toContainEqual({ type: 'air-jump' });
    stepCharacter(state, input(), world, tuning, DT);
    expect(stepCharacter(state, input({ jump: true }), world, tuning, DT)).toHaveLength(0);
  });

  it('resets air jump after landing', () => {
    const state = createCharacterState({ x: 100, y: 100 });
    state.airJumpsUsed = 1;
    for (let tick = 0; tick < 120 && !state.grounded; tick += 1) stepCharacter(state, input(), world, tuning, DT);
    expect(state.grounded).toBe(true);
    expect(state.airJumpsUsed).toBe(0);
  });

  it('ramps high-speed displacement without replacing stored momentum', () => {
    const state = createCharacterState({ x: 50, y: 100 });
    state.velocity.x = 1_500;
    const startX = state.position.x;
    stepCharacter(state, input({ direction: 1 }), world, tuning, DT);
    expect(state.position.x - startX).toBeLessThan(state.velocity.x * DT);
    expect(state.velocity.x).toBeGreaterThan(1_400);
  });

  it('stops at walls and ceilings', () => {
    const state = createCharacterState({ x: 350, y: 100 });
    state.velocity.x = 5_000;
    stepCharacter(state, input({ direction: 1 }), world, tuning, DT);
    expect(state.position.x).toBeLessThanOrEqual(386.001);
    expect(state.velocity.x).toBe(0);

    state.position = { x: 100, y: 40 };
    state.velocity = { x: 0, y: -5_000 };
    const ceilingWorld = new RectCollisionWorld([{ x: 0, y: 0, width: 300, height: 20 }]);
    stepCharacter(state, input(), ceilingWorld, tuning, DT);
    expect(state.position.y).toBeGreaterThanOrEqual(33.999);
    expect(state.velocity.y).toBe(0);
  });
});

describe('stepCharacter terrain hook', () => {
  it('uses TeeWorlds launch offset and maximum range', () => {
    const state = createCharacterState({ x: 100, y: 100 });
    const emptyWorld = new RectCollisionWorld([]);
    const first = stepCharacter(state, input({ hook: true }), emptyWorld, { ...tuning, gravity: 0 }, DT);
    expect(first).toContainEqual({ type: 'hook-launch' });
    expect(state.hook.position.x).toBeCloseTo(100 + tuning.hookLaunchOffset + tuning.hookFireSpeed * DT);
    for (let tick = 0; tick < 20 && state.hook.phase === 'flying'; tick += 1) {
      stepCharacter(state, input({ hook: true }), emptyWorld, { ...tuning, gravity: 0 }, DT);
    }
    expect(state.hook.phase).toBe('retracting');
    expect(state.hook.travelled).toBeCloseTo(tuning.hookLength);
  });

  it('launches a travelling hook and attaches on segment collision', () => {
    const state = createCharacterState({ x: 100, y: 100 });
    const first = stepCharacter(state, input({ aimDirection: { x: 1, y: 0 }, hook: true }), world, tuning, DT);
    expect(first).toContainEqual({ type: 'hook-launch' });
    expect(state.hook.phase).toBe('flying');
    for (let tick = 0; tick < 10 && state.hook.phase === 'flying'; tick += 1) {
      stepCharacter(state, input({ aimDirection: { x: 1, y: 0 }, hook: true }), world, tuning, DT);
    }
    expect(state.hook.phase).toBe('attached');
    expect(state.hook.position.x).toBeCloseTo(400);
  });

  it('retracts a missed hook at maximum range and does not relaunch while held', () => {
    const state = createCharacterState({ x: 50, y: 50 });
    const emptyWorld = new RectCollisionWorld([]);
    for (let tick = 0; tick < 20; tick += 1) {
      stepCharacter(state, input({ aimDirection: { x: -1, y: 0 }, hook: true }), emptyWorld, tuning, DT);
    }
    expect(state.hook.phase).toBe('retracting');
    const travelled = state.hook.travelled;
    for (let tick = 0; tick < tuning.hookRetractTicks; tick += 1) {
      stepCharacter(state, input({ aimDirection: { x: -1, y: 0 }, hook: true }), emptyWorld, tuning, DT);
    }
    expect(state.hook.travelled).toBe(travelled);
    expect(state.hook.retractTicks).toBe(tuning.hookRetractTicks);
    expect(state.hook.phase).toBe('retracting');
  });

  it('releases immediately without removing existing momentum', () => {
    const state = createCharacterState({ x: 300, y: 100 });
    state.velocity.x = 900;
    state.hook.phase = 'attached';
    state.hook.position = { x: 400, y: 100 };
    const events = stepCharacter(state, input({ direction: 1, hook: false }), world, tuning, DT);
    expect(events).toContainEqual({ type: 'hook-release' });
    expect(state.hook.phase).toBe('idle');
    expect(state.velocity.x).toBeGreaterThan(850);
  });

  it('caps hook acceleration and lets movement direction shape horizontal pull', () => {
    const withDirection = createCharacterState({ x: 100, y: 80 });
    const againstDirection = createCharacterState({ x: 100, y: 80 });
    for (const state of [withDirection, againstDirection]) {
      state.hook.phase = 'attached';
      state.hook.position = { x: 300, y: 20 };
    }
    stepCharacter(withDirection, input({ direction: 1, hook: true }), world, tuning, DT);
    stepCharacter(againstDirection, input({ direction: -1, hook: true }), world, tuning, DT);
    expect(withDirection.velocity.x).toBeGreaterThan(againstDirection.velocity.x);
    expect(Math.hypot(withDirection.velocity.x, withDirection.velocity.y)).toBeLessThanOrEqual(tuning.hookDragSpeed);
  });

  it('ignores zero aim and keeps impulses additive during hook travel', () => {
    const state = createCharacterState({ x: 100, y: 80 });
    stepCharacter(state, input({ aimDirection: { x: 0, y: 0 }, hook: true }), world, tuning, DT);
    expect(state.hook.phase).toBe('idle');
    state.hook.phase = 'flying';
    state.velocity = { x: 300, y: -100 };
    applyImpulse(state, { x: 200, y: -400 });
    expect(state.velocity).toEqual({ x: 500, y: -500 });
  });
});

describe('stepCharacterWorld collisions', () => {
  const collisionTuning: PhysicsTuning = {
    ...tuning,
    gravity: 0,
    velocityRampStart: 100_000,
  };
  const emptyWorld = new RectCollisionWorld([]);

  it('soft-pushes overlapping stationary characters apart', () => {
    const left = createCharacterState({ x: 100, y: 100 });
    const right = createCharacterState({ x: 125, y: 100 });
    stepCharacterWorld([
      { state: left, input: input() },
      { state: right, input: input() },
    ], emptyWorld, collisionTuning, DT);
    expect(left.velocity.x).toBeLessThan(0);
    expect(right.velocity.x).toBeGreaterThan(0);
    stepCharacterWorld([
      { state: left, input: input() },
      { state: right, input: input() },
    ], emptyWorld, collisionTuning, DT);
    expect(distance(left.position, right.position)).toBeGreaterThan(25);
  });

  it('prevents high-speed head-on crossing', () => {
    const left = createCharacterState({ x: 100, y: 100 });
    const right = createCharacterState({ x: 200, y: 100 });
    left.velocity.x = 1_000;
    right.velocity.x = -1_000;
    stepCharacterWorld([
      { state: left, input: input({ direction: 1 }) },
      { state: right, input: input({ direction: -1 }) },
    ], emptyWorld, collisionTuning, 0.1);
    expect(left.position.x).toBeLessThan(right.position.x);
    expect(distance(left.position, right.position)).toBeGreaterThanOrEqual(collisionTuning.characterCollisionSize - 0.01);
  });

  it('keeps collision order deterministic and ignores disabled entries', () => {
    const mover = createCharacterState({ x: 100, y: 100 });
    const disabled = createCharacterState({ x: 150, y: 100 });
    mover.velocity.x = 1_000;
    const events = stepCharacterWorld([
      { state: mover, input: input({ direction: 1 }) },
      { state: disabled, input: input(), enabled: false },
    ], emptyWorld, collisionTuning, 0.1);
    expect(mover.position.x).toBeCloseTo(200);
    expect(disabled.position.x).toBe(150);
    expect(events[1]).toEqual([]);
  });

  it('blocks a moving character against a wall-pinned character', () => {
    const pinned = createCharacterState({ x: 126, y: 100 });
    const mover = createCharacterState({ x: 60, y: 100 });
    mover.velocity.x = 1_000;
    const wallWorld = new RectCollisionWorld([{ x: 140, y: 0, width: 20, height: 200 }]);
    stepCharacterWorld([
      { state: mover, input: input({ direction: 1 }) },
      { state: pinned, input: input() },
    ], wallWorld, collisionTuning, 0.1);
    expect(mover.position.x).toBeLessThan(pinned.position.x);
    expect(distance(mover.position, pinned.position)).toBeGreaterThanOrEqual(collisionTuning.characterCollisionSize - 0.01);
  });
});
