import { describe, expect, it } from 'vitest';
import { DT } from './config';
import type { PlayerInput } from './input';
import { step } from './testStep';
import { SeededRng } from './rng';
import { Simulation } from './Simulation';

const input = (overrides: Partial<PlayerInput> = {}): PlayerInput => ({
  moveX: 0,
  aimDirection: { x: 1, y: 0 },
  jump: false,
  fire: false,
  hook: false,
  ...overrides,
});

function captureState(sim: Simulation) {
  return {
    tick: sim.currentTick,
    time: sim.time,
    rng: sim.rng.getState(),
    players: sim.players.map((player) => ({
      id: player.id,
      x: player.position.x,
      y: player.position.y,
      vx: player.velocity.x,
      vy: player.velocity.y,
      health: player.health,
      alive: player.alive,
    })),
    grenades: sim.grenades.map((grenade) => ({
      id: grenade.id,
      x: grenade.position.x,
      y: grenade.position.y,
      ownerId: grenade.ownerId,
    })),
  };
}

describe('deterministic simulation stepping', () => {
  it('advances an authoritative tick and derives simulation time', () => {
    const sim = new Simulation({ arenaId: 'foundry', seed: 42 });
    const player = sim.addPlayer({ x: 800, y: 820 });
    expect(sim.currentTick).toBe(0);
    expect(sim.time).toBe(0);
    step(sim, new Map([[player.id, input({ moveX: 1 })]]));
    expect(sim.currentTick).toBe(1);
    expect(sim.time).toBeCloseTo(DT, 8);
    expect(sim.config.seed).toBe(42);
    expect(sim.config.tickRate).toBe(60);
  });

  it('rejects duplicate explicit player ids', () => {
    const sim = new Simulation({ arenaId: 'foundry', seed: 1 });
    sim.addPlayer({ x: 100, y: 100 }, 'A', 0xff0000, 7);
    expect(() => sim.addPlayer({ x: 200, y: 100 }, 'B', 0x00ff00, 7)).toThrow(/Duplicate player id/);
  });

  it('keeps stable-id order independent from insertion order', () => {
    const run = (ids: number[]) => {
      const sim = new Simulation({ arenaId: 'foundry', seed: 99 });
      for (const id of ids) {
        sim.addPlayer({ x: 700 + id * 20, y: 800 }, `P${id}`, 0xffffff, id);
      }
      expect(sim.players.map((player) => player.id)).toEqual([...ids].sort((a, b) => a - b));
      for (let i = 0; i < 30; i++) {
        const inputs = new Map(sim.players.map((player) => [player.id, input({ moveX: player.id % 2 === 0 ? 1 : -1 })]));
        step(sim, inputs);
      }
      return captureState(sim);
    };

    expect(run([3, 1, 2])).toEqual(run([2, 3, 1]));
  });

  it('replays identical seed and inputs to equivalent state', () => {
    const run = () => {
      const sim = new Simulation({ arenaId: 'foundry', seed: 1234 });
      const a = sim.addPlayer({ x: 700, y: 800 }, 'A', 0xffffff, 1);
      const b = sim.addPlayer({ x: 760, y: 800 }, 'B', 0xffffff, 2);
      for (let i = 0; i < 45; i++) {
        step(sim, new Map([
          [a.id, input({ moveX: 1, fire: i % 17 === 0, aimDirection: { x: 1, y: 0 } })],
          [b.id, input({ moveX: -1, jump: i % 23 === 0 })],
        ]));
      }
      return captureState(sim);
    };

    const frozenFixture = {
      tick: 45,
      time: 0.75,
      rng: 1234,
      players: [
        { id: 1, x: 759.9072621188294, y: 1165.6408972508873, vx: 250.00000000000003, vy: 946.0444053421197, health: 100, alive: true },
        { id: 2, x: 758.9676228842336, y: 789.9999999999999, vx: 0, vy: 0, health: 0, alive: false },
      ],
      grenades: [
        { id: 5, x: 920.8684795475956, y: 1034.8244229381653, ownerId: 1 },
      ],
    };
    expect(run()).toEqual(frozenFixture);
    expect(run()).toEqual(frozenFixture);
  });

  it('seeded rng sequences are reproducible and fork independently', () => {
    const a = new SeededRng(7);
    const b = new SeededRng(7);
    const samplesA = Array.from({ length: 8 }, () => a.nextFloat());
    const samplesB = Array.from({ length: 8 }, () => b.nextFloat());
    expect(samplesA).toEqual(samplesB);

    const parent = new SeededRng(100);
    const childA = parent.fork(1);
    const childB = parent.fork(1);
    expect(childA.nextFloat()).toBe(childB.nextFloat());
    expect(parent.fork(2).nextFloat()).not.toBe(childA.nextFloat());
  });
});
