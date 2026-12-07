import { describe, expect, it } from 'vitest';
import { playerAppearance, type GameSnapshotV1 } from '@hookblast/game-core';
import { INTERP_DELAY_TICKS, SnapshotInterpolator } from './SnapshotInterpolator';

function makeSnapshot(overrides: {
  tick: number;
  x: number;
  y?: number;
  playerId?: number;
}): GameSnapshotV1 {
  const id = overrides.playerId ?? 1;
  return {
    version: 1,
    tick: overrides.tick,
    config: {
      arenaId: 'skyline',
      killTarget: 15,
      seed: 1,
      tickRate: 60,
    },
    nextEntityId: 2,
    nextEventId: 1,
    spawnCursor: 0,
    rngState: 1,
    mode: {},
    players: [
      {
        id,
        name: 'P1',
        color: 0xffffff,
        appearance: playerAppearance('p1'),
        physics: {
          position: { x: overrides.x, y: overrides.y ?? 0 },
          velocity: { x: 60, y: 0 },
          grounded: true,
          airJumpsUsed: 0,
          previousJump: false,
          previousHook: false,
          hook: {
            phase: 'idle',
            position: { x: overrides.x, y: overrides.y ?? 0 },
            direction: { x: 1, y: 0 },
            travelled: 0,
            retractTicks: 0,
          },
        },
        aimDirection: { x: 1, y: 0 },
        aimDistance: 100,
        fireCooldown: 0,
        health: 100,
        alive: true,
        respawnTimer: 0,
        invulnerability: 0,
        kills: 0,
        deaths: 0,
        streak: 0,
        bestStreak: 0,
        input: {
          lastSequence: 0,
          session: 0,
          moveX: 0,
          aimDirection: { x: 1, y: 0 },
          aimDistance: 100,
          hook: false,
          jump: false,
        },
      },
    ],
    grenades: [
      {
        id: 10,
        ownerId: id,
        spawnSequence: id,
        position: { x: overrides.x + 50, y: 0 },
        velocity: { x: 1, y: 0 },
        age: overrides.tick,
        lifetime: 2,
      },
    ],
    explosions: [
      {
        id: 20,
        ownerId: id,
        spawnSequence: id,
        position: { x: overrides.x + 100, y: 0 },
        age: overrides.tick,
        radius: 40,
      },
    ],
  };
}

describe('SnapshotInterpolator', () => {
  it('returns null when empty', () => {
    const interpolator = new SnapshotInterpolator();
    expect(interpolator.sample(10)).toBeNull();
  });

  it('returns oldest snapshot before the interpolation delay window', () => {
    const interpolator = new SnapshotInterpolator();
    interpolator.push(makeSnapshot({ tick: 10, x: 0 }), []);
    interpolator.push(makeSnapshot({ tick: 20, x: 100 }), []);
    // gameTick such that renderTick = gameTick - delay is before oldest
    const sampled = interpolator.sample(10 + INTERP_DELAY_TICKS - 1);
    expect(sampled?.snapshot.players[0]?.physics.position.x).toBe(0);
  });

  it('evolves past newest snapshot using velocity', () => {
    const interpolator = new SnapshotInterpolator();
    interpolator.push(makeSnapshot({ tick: 10, x: 0 }), []);
    interpolator.push(makeSnapshot({ tick: 20, x: 100 }), []);
    const sampled = interpolator.sample(20 + INTERP_DELAY_TICKS + 1);
    expect(sampled!.snapshot.players[0]!.physics.position.x).toBeGreaterThan(100);
  });

  it('does not evolve attached hook tips with player velocity', () => {
    const interpolator = new SnapshotInterpolator();
    const snap = makeSnapshot({ tick: 20, x: 100 });
    const attach = { x: 400, y: -50 };
    snap.players[0]!.physics.hook.phase = 'attached';
    snap.players[0]!.physics.hook.position = { ...attach };
    snap.players[0]!.physics.velocity = { x: 200, y: 0 };
    interpolator.push(makeSnapshot({ tick: 10, x: 0 }), []);
    interpolator.push(snap, []);
    const sampled = interpolator.sample(20 + INTERP_DELAY_TICKS + 2);
    expect(sampled!.snapshot.players[0]!.physics.position.x).toBeGreaterThan(100);
    expect(sampled!.snapshot.players[0]!.physics.hook.position).toEqual(attach);
  });

  it('still evolves flying hook tips past newest snapshot', () => {
    const interpolator = new SnapshotInterpolator();
    const snap = makeSnapshot({ tick: 20, x: 100 });
    snap.players[0]!.physics.hook.phase = 'flying';
    snap.players[0]!.physics.hook.position = { x: 160, y: 0 };
    snap.players[0]!.physics.velocity = { x: 200, y: 0 };
    interpolator.push(makeSnapshot({ tick: 10, x: 0 }), []);
    interpolator.push(snap, []);
    const sampled = interpolator.sample(20 + INTERP_DELAY_TICKS + 2);
    expect(sampled!.snapshot.players[0]!.physics.hook.position.x).toBeGreaterThan(160);
  });

  it('lerps continuous fields between surrounding snapshots by tick', () => {
    const interpolator = new SnapshotInterpolator();
    interpolator.push(makeSnapshot({ tick: 10, x: 0 }), []);
    interpolator.push(makeSnapshot({ tick: 20, x: 100 }), []);
    // renderTick = 15 → halfway
    const sampled = interpolator.sample(15 + INTERP_DELAY_TICKS);
    expect(sampled?.snapshot.players[0]?.physics.position.x).toBeCloseTo(50);
    expect(sampled?.snapshot.grenades[0]?.position.x).toBeCloseTo(100);
    expect(sampled?.intra).toBeCloseTo(0.5);
  });

  it('reuses its steady-state sample buffers', () => {
    const interpolator = new SnapshotInterpolator();
    interpolator.push(makeSnapshot({ tick: 10, x: 0 }), []);
    interpolator.push(makeSnapshot({ tick: 20, x: 100 }), []);
    const first = interpolator.sample(14 + INTERP_DELAY_TICKS)!;
    const firstSnapshot = first.snapshot;
    const second = interpolator.sample(15 + INTERP_DELAY_TICKS)!;
    expect(second).toBe(first);
    expect(second.snapshot).toBe(firstSnapshot);
  });

  it('copies discrete fields from the newer snapshot', () => {
    const interpolator = new SnapshotInterpolator();
    const older = makeSnapshot({ tick: 10, x: 0 });
    older.players[0]!.health = 100;
    older.players[0]!.alive = true;
    const newer = makeSnapshot({ tick: 20, x: 100 });
    newer.players[0]!.health = 40;
    newer.players[0]!.alive = false;
    newer.players[0]!.kills = 3;
    interpolator.push(older, []);
    interpolator.push(newer, []);
    const sampled = interpolator.sample(15 + INTERP_DELAY_TICKS);
    expect(sampled?.snapshot.players[0]?.health).toBe(40);
    expect(sampled?.snapshot.players[0]?.alive).toBe(false);
    expect(sampled?.snapshot.players[0]?.kills).toBe(3);
  });

  it('delays events until render tick reaches them', () => {
    const interpolator = new SnapshotInterpolator();
    const snap = makeSnapshot({ tick: 10, x: 0 });
    interpolator.push(snap, [{
      id: 1,
      tick: 10,
      type: 'jump',
      jumpKind: 'ground',
      playerId: 1,
      position: { x: 0, y: 0 },
    }]);
    const early = interpolator.sample(5 + INTERP_DELAY_TICKS);
    expect(early?.events).toHaveLength(0);
    const due = interpolator.sample(10 + INTERP_DELAY_TICKS);
    expect(due?.events).toHaveLength(1);
    const again = interpolator.sample(12 + INTERP_DELAY_TICKS);
    expect(again?.events).toHaveLength(0);
  });

  it('caps buffer length', () => {
    const interpolator = new SnapshotInterpolator();
    for (let i = 0; i < 80; i++) {
      interpolator.push(makeSnapshot({ tick: i, x: i }), []);
    }
    expect(interpolator.size).toBe(48);
  });

  it('clear empties the buffer', () => {
    const interpolator = new SnapshotInterpolator();
    interpolator.push(makeSnapshot({ tick: 1, x: 0 }), []);
    interpolator.clear();
    expect(interpolator.size).toBe(0);
    expect(interpolator.sample(10)).toBeNull();
  });
});
