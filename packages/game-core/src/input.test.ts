import { describe, expect, it } from 'vitest';
import { PHYSICS_TUNING, TUNING } from './config';
import { Grenade } from './entities';
import {
  createPlayerInputState,
  framesFromInputs,
  resolvePlayerInputs,
  sanitizePlayerInput,
  type PlayerInput,
} from './input';
import { LocalInputSource } from './LocalInputSource';
import { Simulation } from './Simulation';
import { step } from './testStep';

const input = (overrides: Partial<PlayerInput> = {}): PlayerInput => ({
  moveX: 0,
  aimDirection: { x: 1, y: 0 },
  jump: false,
  fire: false,
  hook: false,
  ...overrides,
});

describe('tick-addressed simulation inputs', () => {
  it('sanitizes invalid movement and aim values', () => {
    const cleaned = sanitizePlayerInput({
      moveX: 4,
      aimDirection: { x: Number.NaN, y: Number.POSITIVE_INFINITY },
      aimDistance: 9999,
      jump: 1 as unknown as boolean,
      fire: 0 as unknown as boolean,
      hook: 'yes' as unknown as boolean,
    });
    expect(cleaned.moveX).toBe(1);
    expect(cleaned.aimDirection).toEqual({ x: 1, y: 0 });
    expect(cleaned.aimDistance).toBe(PHYSICS_TUNING.hookLength);
    expect(cleaned.jump).toBe(true);
    expect(cleaned.fire).toBe(false);
    expect(cleaned.hook).toBe(true);
  });

  it('keeps gravity, hook, and cooldowns moving when fresh input is missing', () => {
    const sim = new Simulation({ arenaId: 'foundry', seed: 1 });
    const player = sim.addPlayer({ x: 800, y: 500 });
    step(sim, new Map([[player.id, input({ aimDirection: { x: 0, y: -1 }, hook: true })]]));
    expect(player.hook).toBeDefined();
    const yBefore = player.position.y;
    const cooldownBefore = player.fireCooldown;
    player.fireCooldown = TUNING.grenade.reload;
    step(sim, new Map());
    expect(player.hook).toBeDefined();
    expect(player.position.y).not.toBe(yBefore);
    expect(player.fireCooldown).toBeLessThan(cooldownBefore > 0 ? TUNING.grenade.reload : 1);
  });

  it('does not double-fire from a duplicated sequence', () => {
    const sim = new Simulation({ arenaId: 'foundry', seed: 1 });
    const player = sim.addPlayer({ x: 800, y: 800 });
    const frame = {
      playerId: player.id,
      sequence: 1,
      targetTick: 1,
      input: input({ fire: true, aimDirection: { x: 0, y: -1 } }),
    };
    sim.step([frame, { ...frame }]);
    expect(sim.grenades).toHaveLength(1);
    sim.step([{ ...frame, targetTick: 2 }]);
    expect(sim.grenades).toHaveLength(1);
  });

  it('rejects stale and future-invalid frames predictably', () => {
    const states = new Map([[1, createPlayerInputState()]]);
    const resolved = resolvePlayerInputs(
      [
        { playerId: 1, sequence: 1, targetTick: 5, input: input({ moveX: 1 }) },
        { playerId: 1, sequence: 2, targetTick: 1, input: input({ moveX: -1 }) },
        { playerId: 1, sequence: 3, targetTick: 1, input: input({ moveX: 0.5 }) },
      ],
      1,
      [{ id: 1, alive: true }],
      states,
    );
    expect(resolved.get(1)?.moveX).toBe(0.5);
    expect(states.get(1)?.lastSequence).toBe(3);

    const stale = resolvePlayerInputs(
      [{ playerId: 1, sequence: 2, targetTick: 2, input: input({ moveX: -1 }) }],
      2,
      [{ id: 1, alive: true }],
      states,
    );
    expect(stale.get(1)?.moveX).toBe(0.5);
    expect(stale.get(1)?.fire).toBe(false);
  });

  it('persists held hook and clears released hook across missing frames', () => {
    const sim = new Simulation({ arenaId: 'foundry', seed: 1 });
    const player = sim.addPlayer({ x: 800, y: 500 });
    step(sim, new Map([[player.id, input({ aimDirection: { x: 0, y: -1 }, hook: true })]]));
    step(sim, new Map());
    expect(player.hook).toBeDefined();
    step(sim, new Map([[player.id, input({ hook: false })]]));
    expect(player.hook).toBeUndefined();
    step(sim, new Map());
    expect(player.hook).toBeUndefined();
  });

  it('keeps held jump across missing frames without creating a second rising edge', () => {
    const sim = new Simulation({ arenaId: 'foundry', seed: 1 });
    const player = sim.addPlayer({ x: 800, y: 800 });
    const first = step(sim, new Map([[player.id, input({ jump: true })]]));
    expect(first.events.filter((event) => event.type === 'jump')).toHaveLength(1);
    const airJumpsUsed = player.physics.airJumpsUsed;

    for (let tick = 0; tick < 3; tick += 1) {
      const gap = step(sim, new Map());
      expect(gap.events.some((event) => event.type === 'jump')).toBe(false);
    }
    const resumedHeld = step(sim, new Map([[player.id, input({ jump: true })]]));
    expect(resumedHeld.events.some((event) => event.type === 'jump')).toBe(false);
    expect(player.physics.airJumpsUsed).toBe(airJumpsUsed);
  });

  it('ignores dead and unknown player frames', () => {
    const sim = new Simulation({ arenaId: 'foundry', seed: 1 });
    const living = sim.addPlayer({ x: 700, y: 800 }, 'A');
    const dead = sim.addPlayer({ x: 820, y: 800 }, 'B');
    dead.alive = false;
    dead.respawnTimer = 10;
    sim.step(framesFromInputs([
      [living.id, input({ moveX: 1 })],
      [dead.id, input({ moveX: -1, fire: true })],
      [999, input({ fire: true })],
    ], 1));
    expect(sim.grenades).toHaveLength(0);
    expect(living.velocity.x).toBeGreaterThan(0);
  });

  it('continues respawn timers without fresh input', () => {
    const sim = new Simulation({ arenaId: 'foundry', seed: 1 });
    const player = sim.addPlayer({ x: 800, y: 800 });
    sim.grenades.push(new Grenade(99, player.id, { x: 750, y: 800 }, { x: 0, y: 0 }, 1));
    player.alive = false;
    player.respawnTimer = TUNING.combat.respawnDelay;
    for (let i = 0; i < 90; i++) step(sim, new Map());
    expect(player.alive).toBe(true);
  });

  it('local input source emits increasing sequences for a target tick', () => {
    const source = new LocalInputSource();
    const first = source.next(new Map([[1, input({ moveX: 1 })]]), 1);
    const second = source.next(new Map([[1, input({ moveX: -1 })]]), 2);
    expect(first[0].sequence).toBe(1);
    expect(second[0].sequence).toBe(2);
    expect(second[0].targetTick).toBe(2);
  });
});
