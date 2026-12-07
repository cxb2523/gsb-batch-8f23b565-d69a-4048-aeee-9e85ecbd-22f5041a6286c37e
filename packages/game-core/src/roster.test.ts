import { describe, expect, it } from 'vitest';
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

describe('roster lifecycle', () => {
  it('adds players from descriptors with explicit ids and spawn indices', () => {
    const sim = new Simulation({ arenaId: 'skyline', seed: 1 });
    const a = sim.addPlayer({ id: 10, name: 'A', color: 1, spawnIndex: 0 });
    const b = sim.addPlayer({ id: 11, name: 'B', color: 2, spawnIndex: 1 });
    expect(a.position).toEqual(sim.arena.spawnPoints[0]);
    expect(b.position).toEqual(sim.arena.spawnPoints[1]);
    expect(sim.players.map((player) => player.id)).toEqual([10, 11]);
  });

  it('rejects duplicate explicit ids', () => {
    const sim = new Simulation({ arenaId: 'foundry', seed: 1 });
    sim.addPlayer({ id: 3, name: 'A', color: 1, position: { x: 100, y: 100 } });
    expect(() => sim.addPlayer({ id: 3, name: 'B', color: 2, position: { x: 200, y: 100 } })).toThrow(/Duplicate player id/);
  });

  it('removes players without awarding kills and drops them from standings', () => {
    const sim = new Simulation({ arenaId: 'foundry', seed: 1, killTarget: 15 });
    const keeper = sim.addPlayer({ id: 1, name: 'KEEP', color: 1, position: { x: 700, y: 800 } });
    const leaving = sim.addPlayer({ id: 2, name: 'LEAVE', color: 2, position: { x: 760, y: 800 } });
    sim.start(new DeathmatchMode(15));
    leaving.kills = 4;
    keeper.kills = 1;

    expect(sim.removePlayer(leaving.id)).toBe(true);
    expect(sim.players.map((player) => player.id)).toEqual([keeper.id]);
    expect(keeper.kills).toBe(1);
    expect(sim.mode?.getResults(sim.modeContext()).standings).toEqual([
      expect.objectContaining({ id: keeper.id, kills: 1 }),
    ]);

    step(sim, new Map([[leaving.id, input({ moveX: 1, fire: true })], [keeper.id, input()]]));
    expect(sim.grenades).toHaveLength(0);
    expect(keeper.velocity.x).toBe(0);
  });

  it('keeps removed-owner grenades hazardous without kill credit', () => {
    const sim = new Simulation({ arenaId: 'foundry', seed: 1, killTarget: 15 });
    const owner = sim.addPlayer({ id: 1, name: 'OWNER', color: 1, position: { x: 700, y: 800 } });
    const victim = sim.addPlayer({ id: 2, name: 'VICTIM', color: 2, position: { x: 760, y: 800 } });
    sim.start(new DeathmatchMode(15));
    sim.grenades.push(new Grenade(99, owner.id, { x: 750, y: 800 }, { x: 0, y: 0 }, DT / 2));
    sim.removePlayer(owner.id);

    const { events } = step(sim, new Map([[victim.id, input()]]));
    expect(victim.alive).toBe(false);
    expect(victim.deaths).toBe(1);
    expect(events.some((event) => event.type === 'kill')).toBe(false);
    expect(sim.mode?.getResults(sim.modeContext()).standings[0]?.kills).toBe(0);
  });

  it('spawns fresh mid-match players and can remove owned projectiles', () => {
    const sim = new Simulation({ arenaId: 'skyline', seed: 1, killTarget: 15 });
    const bot = sim.addPlayer({ id: 1, name: 'BOT', color: 1, spawnIndex: 0 });
    sim.start(new DeathmatchMode(15));
    bot.kills = 7;
    sim.grenades.push(new Grenade(99, bot.id, { ...bot.position }, { x: 0, y: 0 }, 1));

    expect(sim.removePlayer(bot.id, { removeOwnedProjectiles: true })).toBe(true);
    const human = sim.addPlayerMidMatch({ id: 2, name: 'HUMAN', color: 2 });

    expect(sim.grenades).toHaveLength(0);
    expect(human.position).toEqual(sim.arena.spawnPoints[1]);
    expect(human.invulnerability).toBe(TUNING.combat.spawnProtection);
    expect(human.kills).toBe(0);
    expect(human.deaths).toBe(0);
  });

  it('does not respawn or collide after removal', () => {
    const sim = new Simulation({ arenaId: 'foundry', seed: 1 });
    const player = sim.addPlayer({ id: 1, name: 'X', color: 1, position: { x: 800, y: 800 } });
    player.alive = false;
    player.respawnTimer = DT;
    sim.removePlayer(player.id);
    for (let i = 0; i < 10; i++) step(sim, new Map());
    expect(sim.players).toHaveLength(0);
  });
});
