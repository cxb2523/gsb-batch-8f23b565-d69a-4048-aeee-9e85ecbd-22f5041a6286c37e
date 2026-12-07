import { describe, expect, it } from 'vitest';
import { playerAppearance } from './appearance';
import { DT, TUNING } from './config';
import { Grenade } from './entities';
import type { PlayerInput } from './input';
import { DeathmatchMode } from './modes/DeathmatchMode';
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

function capture(sim: Simulation) {
  return {
    tick: sim.currentTick,
    nextEventProbe: sim.createSnapshot().nextEventId,
    rng: sim.rng.getState(),
    players: sim.players.map((player) => ({
      id: player.id,
      x: player.position.x,
      y: player.position.y,
      vx: player.velocity.x,
      vy: player.velocity.y,
      health: player.health,
      alive: player.alive,
      kills: player.kills,
      deaths: player.deaths,
      fireCooldown: player.fireCooldown,
      invulnerability: player.invulnerability,
      hookPhase: player.physics.hook.phase,
      hookX: player.physics.hook.position.x,
      hookY: player.physics.hook.position.y,
    })),
    grenades: sim.grenades.map((grenade) => ({
      id: grenade.id,
      x: grenade.position.x,
      y: grenade.position.y,
      age: grenade.age,
      ownerId: grenade.ownerId,
    })),
    modeOver: sim.mode?.isMatchOver() ?? false,
  };
}

describe('serializable game snapshots and events', () => {
  it('assigns stable event ids and ticks from step results', () => {
    const sim = new Simulation({ arenaId: 'foundry', seed: 1 });
    const player = sim.addPlayer({ x: 800, y: 800 });
    const first = step(sim, new Map([[player.id, input({ fire: true, aimDirection: { x: 0, y: -1 } })]]));
    expect(first.events[0]).toEqual(expect.objectContaining({ id: 1, tick: 1, type: 'fire' }));
    const second = step(sim, new Map([[player.id, input()]]));
    expect(second.tick).toBe(2);
    expect(second.events.every((event) => event.tick === 2)).toBe(true);
    expect(second.events.every((event) => event.id > 1)).toBe(true);
  });

  it('round-trips through JSON without shared mutable references', () => {
    const sim = new Simulation({ arenaId: 'foundry', seed: 9 });
    const player = sim.addPlayer({ x: 800, y: 500 }, 'Hooker', 0xffffff, undefined, playerAppearance('hooker-face'));
    sim.start(new DeathmatchMode(15));
    step(sim, new Map([[player.id, input({ aimDirection: { x: 0, y: -1 }, hook: true })]]));
    const snapshot = sim.createSnapshot();
    const encoded = JSON.stringify(snapshot);
    const decoded = JSON.parse(encoded) as ReturnType<Simulation['createSnapshot']>;
    expect(decoded).toEqual(snapshot);
    expect(decoded.players[0].appearance.avatarSeed).toBe('hooker-face');

    decoded.players[0].physics.position.x = -999;
    expect(sim.players[0].position.x).not.toBe(-999);
    snapshot.players[0].physics.position.y = -888;
    expect(sim.players[0].position.y).not.toBe(-888);
  });

  it('restores mid-hook, mid-grenade, death timer, and match completion', () => {
    const sim = new Simulation({ arenaId: 'foundry', seed: 21, killTarget: 1 });
    const attacker = sim.addPlayer({ x: 700, y: 800 }, 'A', 0xffffff, 1);
    const victim = sim.addPlayer({ x: 760, y: 800 }, 'B', 0xffffff, 2);
    sim.start(new DeathmatchMode(1));

    step(sim, new Map([
      [attacker.id, input({ aimDirection: { x: 0, y: -1 }, hook: true })],
      [victim.id, input()],
    ]));
    expect(attacker.hook?.phase).toBe('flying');

    sim.grenades.push(new Grenade(50, attacker.id, { x: 750, y: 800 }, { x: 0, y: 0 }, DT / 2));
    step(sim, new Map([[attacker.id, input({ hook: true })], [victim.id, input()]]));
    expect(sim.mode?.isMatchOver()).toBe(true);
    expect(victim.alive).toBe(false);

    const snapshot = sim.createSnapshot();
    const restored = Simulation.fromSnapshot(snapshot);
    expect(capture(restored)).toEqual(capture(sim));
    expect(restored.mode?.isMatchOver()).toBe(true);
    expect(restored.mode?.getResults(restored.modeContext()).winnerId).toBe(attacker.id);

    const continued = Simulation.fromSnapshot(snapshot);
    continued.step([]);
    expect(continued.currentTick).toBe(snapshot.tick);
    expect(continued.drainEvents()).toEqual([]);
  });

  it('continues identically after restore during spawn protection', () => {
    const run = (restoreMidway: boolean) => {
      const sim = new Simulation({ arenaId: 'foundry', seed: 77 });
      const a = sim.addPlayer({ x: 700, y: 800 }, 'A', 0xffffff, 1);
      const b = sim.addPlayer({ x: 820, y: 800 }, 'B', 0xffffff, 2);
      sim.start(new DeathmatchMode(15));
      b.invulnerability = TUNING.combat.spawnProtection;
      for (let i = 0; i < 10; i++) {
        if (restoreMidway && i === 5) {
          const restored = Simulation.fromSnapshot(sim.createSnapshot());
          return finish(restored, a.id, b.id, i);
        }
        step(sim, new Map([
          [a.id, input({ moveX: 1, fire: i === 2, aimDirection: { x: 1, y: 0 } })],
          [b.id, input({ moveX: -1 })],
        ]));
      }
      return capture(sim);
    };

    const finish = (sim: Simulation, aId: number, bId: number, start: number) => {
      for (let i = start; i < 10; i++) {
        step(sim, new Map([
          [aId, input({ moveX: 1, fire: i === 2, aimDirection: { x: 1, y: 0 } })],
          [bId, input({ moveX: -1 })],
        ]));
      }
      return capture(sim);
    };

    expect(run(true)).toEqual(run(false));
  });

  it('rejects unsupported snapshot versions', () => {
    const sim = new Simulation({ arenaId: 'foundry', seed: 1 });
    sim.addPlayer({ x: 800, y: 800 });
    const snapshot = sim.createSnapshot() as { version: number };
    snapshot.version = 2;
    expect(() => Simulation.fromSnapshot(snapshot as never)).toThrow(/Unsupported snapshot version/);
  });
});
