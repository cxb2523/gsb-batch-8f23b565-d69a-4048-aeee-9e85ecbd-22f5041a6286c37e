import { describe, expect, it } from 'vitest';
import { DT, TUNING } from './config';
import { framesFromInputs, type PlayerInput } from './input';
import { DeathmatchMode } from './modes/DeathmatchMode';
import { Simulation } from './Simulation';
import type { GameSnapshotV1 } from './snapshot';

const input = (overrides: Partial<PlayerInput> = {}): PlayerInput => ({
  moveX: 0,
  aimDirection: { x: 1, y: 0 },
  jump: false,
  fire: false,
  hook: false,
  ...overrides,
});

function snapshotState(sim: Simulation) {
  return {
    tick: sim.currentTick,
    nextEventId: sim.createSnapshot().nextEventId,
    rngState: sim.rng.getState(),
    players: sim.players.map((player) => ({
      id: player.id,
      alive: player.alive,
      health: player.health,
      x: player.position.x,
      y: player.position.y,
      vx: player.velocity.x,
      vy: player.velocity.y,
      hookPhase: player.physics.hook.phase,
      hookX: player.physics.hook.position.x,
      hookY: player.physics.hook.position.y,
      fireCooldown: player.fireCooldown,
      invulnerability: player.invulnerability,
      respawnTimer: player.respawnTimer,
      input: sim.createSnapshot().players.find((candidate) => candidate.id === player.id)!.input,
    })),
    grenades: sim.grenades.map((grenade) => ({
      id: grenade.id,
      ownerId: grenade.ownerId,
      spawnSequence: grenade.spawnSequence,
      x: grenade.position.x,
      y: grenade.position.y,
      age: grenade.age,
    })),
    explosions: sim.explosions.map((explosion) => ({ id: explosion.id, ownerId: explosion.ownerId, age: explosion.age })),
  };
}

describe('authoritative per-player input sessions', () => {
  it('starts mid-match joins from a clean input slate', () => {
    const sim = new Simulation({ arenaId: 'skyline', seed: 1, killTarget: 15 });
    const bot = sim.addPlayer({ id: 1, name: 'BOT', color: 1, spawnIndex: 0 });
    sim.start(new DeathmatchMode(15));

    // Drive the bot into a held move + hook state before it is replaced.
    for (let tick = 0; tick < 3; tick += 1) {
      sim.step(framesFromInputs([[bot.id, input({ moveX: 1, hook: true, aimDirection: { x: 0, y: -1 } })]], tick + 1));
    }
    expect(bot.hook).toBeDefined();
    sim.removePlayer(bot.id, { removeOwnedProjectiles: true });

    const late = sim.addPlayerMidMatch({ id: 2, name: 'LATE', color: 2 });
    expect(late.invulnerability).toBe(TUNING.combat.spawnProtection);
    expect(late.position).toEqual(sim.arena.spawnPoints[1]);

    const snapshot = sim.createSnapshot().players.find((player) => player.id === late.id)!;
    expect(snapshot.input).toEqual({
      lastSequence: 0,
      session: snapshot.input.session,
      moveX: 0,
      aimDirection: { x: 1, y: 0 },
      aimDistance: snapshot.input.aimDistance,
      hook: false,
      jump: false,
    });
    expect(snapshot.input.session).toBeGreaterThan(0);
    expect(late.velocity).toEqual({ x: 0, y: 0 });
    expect(late.hook).toBeUndefined();
  });

  it('does not inherit sequences or held buttons when the same id is re-added', () => {
    const sim = new Simulation({ arenaId: 'skyline', seed: 1 });
    const original = sim.addPlayer({ id: 7, name: 'ORIGINAL', color: 1, spawnIndex: 0 });
    sim.step(framesFromInputs([[original.id, input({ moveX: 1, hook: true, jump: true })]], 1, 5));
    expect(sim.inputSessionFor(original.id)).toBeGreaterThan(0);
    expect(sim.removePlayer(original.id)).toBe(true);

    // Re-add the same id: fresh slate and a brand-new session.
    const resumed = sim.addPlayer({ id: 7, name: 'RESUMED', color: 1, position: sim.arena.spawnPoints[1] });
    const state = sim.createSnapshot().players.find((player) => player.id === 7)!.input;
    expect(state.lastSequence).toBe(5);
    expect(state.moveX).toBe(0);
    expect(state.hook).toBe(false);
    expect(state.jump).toBe(false);
    expect(resumed.id).toBe(7);

    // A frame from the previous session never advances the resumed player,
    // even though its sequence is greater than anything the resumed one has.
    const { events } = sim.step([{
      playerId: 7,
      sequence: 9,
      targetTick: 1,
      session: 1,
      input: input({ moveX: -1, hook: true, fire: true }),
    }]);
    expect(events.some((event) => event.type === 'fire')).toBe(false);
    expect(resumed.hook).toBeUndefined();
    expect(resumed.velocity.x).toBe(0);
    expect(sim.createSnapshot().players.find((player) => player.id === 7)!.input.lastSequence).toBe(5);

    // Sequence equality with the retired high-water mark is also rejected.
    const stale = sim.step([{
      playerId: 7,
      sequence: 5,
      targetTick: 2,
      session: 1,
      input: input({ moveX: 1, fire: true }),
    }]);
    expect(stale.events.some((event) => event.type === 'fire')).toBe(false);
  });

  it('accepts the resumed session and only advances behaviour from its frames', () => {
    const sim = new Simulation({ arenaId: 'skyline', seed: 1 });
    const player = sim.addPlayer({ id: 7, name: 'P', color: 1, spawnIndex: 0 });
    sim.step(framesFromInputs([[player.id, input({ moveX: 1 })]], 1, 4));
    const retiredSession = sim.inputSessionFor(player.id);
    sim.removePlayer(player.id);
    sim.addPlayer({ id: 7, name: 'P', color: 1, position: sim.arena.spawnPoints[2] });
    const resumedSession = sim.inputSessionFor(7);
    expect(resumedSession).not.toBe(retiredSession);

    const accepted = sim.step([{
      playerId: 7,
      sequence: 6,
      targetTick: 2,
      session: resumedSession,
      input: input({ moveX: 1 }),
    }]);
    expect(accepted.events).toEqual([]);
    expect(sim.createSnapshot().players.find((entry) => entry.id === 7)!.input.lastSequence).toBe(6);
    expect(sim.players.find((entry) => entry.id === 7)!.velocity.x).toBeGreaterThan(0);
  });

  it('rejects late frames from an old sequence after a reconnect adopts a new session', () => {
    const sim = new Simulation({ arenaId: 'skyline', seed: 1 });
    const player = sim.addPlayer({ id: 3, name: 'RECONNECT', color: 1, spawnIndex: 0 });
    sim.step(framesFromInputs([[player.id, input({ moveX: 1, hook: true, aimDirection: { x: 0, y: -1 } })]], 1, 8));
    expect(player.hook).toBeDefined();
    const beforeSession = sim.inputSessionFor(player.id);
    const beforeSequence = sim.createSnapshot().players.find((entry) => entry.id === player.id)!.input.lastSequence;

    const state = sim.reconnectPlayer(player.id, { sequenceFloor: beforeSequence });
    expect(state).not.toBeNull();
    expect(state!.session).toBeGreaterThan(beforeSession);
    expect(state!.hook).toBe(false);
    expect(state!.moveX).toBe(0);

    const velocityBefore = player.velocity.x;

    // Late frames from the pre-drop stream carry the old session and are dropped.
    const dropped = sim.step([{
      playerId: player.id,
      sequence: beforeSequence + 5,
      targetTick: 2,
      session: beforeSession,
      input: input({ moveX: -1, hook: true, fire: true }),
    }]);
    expect(dropped.events.some((event) => event.type === 'fire')).toBe(false);
    // Old held inputs no longer drive the body: the hook stays idle and the
    // character coasts (no fresh moveX input is applied).
    expect(player.hook).toBeUndefined();
    // No fresh move input is applied: normal friction may bleed momentum, but
    // the stale leftward moveX must not reverse the body.
    expect(player.velocity.x).toBeLessThanOrEqual(velocityBefore);
    expect(player.velocity.x).toBeGreaterThan(0);

    // Untagged frames at or below the retired floor are also stale.
    const staleUntagged = sim.step(framesFromInputs([[player.id, input({ moveX: -1, fire: true })]], 3, beforeSequence));
    expect(staleUntagged.events.some((event) => event.type === 'fire')).toBe(false);

    // Frames from the new session with a fresh sequence apply normally.
    const accepted = sim.step([{
      playerId: player.id,
      sequence: beforeSequence + 6,
      targetTick: 4,
      session: state!.session,
      input: input({ moveX: 1 }),
    }]);
    expect(sim.createSnapshot().players.find((entry) => entry.id === player.id)!.input.lastSequence)
      .toBe(beforeSequence + 6);
    expect(sim.createSnapshot().players.find((entry) => entry.id === player.id)!.input.moveX).toBe(1);
    expect(player.velocity.x).toBeGreaterThanOrEqual(velocityBefore);
    expect(accepted.events).toEqual([]);
  });

  it('drops an old-session frame even when its sequence is numerically newer than the new one', () => {
    const sim = new Simulation({ arenaId: 'skyline', seed: 1 });
    const player = sim.addPlayer({ id: 4, name: 'P', color: 1, spawnIndex: 0 });
    const newSession = sim.inputSessionFor(player.id);
    expect(newSession).toBe(1); // first seat outside of reconnect gets session 1

    const old = sim.reconnectPlayer(player.id);
    expect(old!.session).toBe(newSession + 1);

    // This old-session frame has a huge sequence that would win a pure ordering check.
    sim.step([{
      playerId: player.id,
      sequence: 1_000_000,
      targetTick: 1,
      session: newSession,
      input: input({ moveX: 1 }),
    }]);
    expect(sim.createSnapshot().players.find((entry) => entry.id === player.id)!.input.lastSequence).toBe(old!.lastSequence);
    expect(player.velocity.x).toBe(0);
  });

  it('clears held movement and hook when a player dies and respawns', () => {
    const sim = new Simulation({ arenaId: 'skyline', seed: 1 });
    const attacker = sim.addPlayer({ id: 1, name: 'A', color: 1, spawnIndex: 0 });
    const victim = sim.addPlayer({ id: 2, name: 'V', color: 2, position: { x: 1_000, y: 700 } });
    attacker.kills = 0;
    victim.alive = false;
    victim.respawnTimer = TUNING.combat.respawnDelay;
    victim.physics.hook = { phase: 'attached', position: { x: 1_000, y: 600 }, direction: { x: 0, y: -1 }, travelled: 100, retractTicks: 0 };
    const state = sim.createSnapshot().players.find((entry) => entry.id === victim.id)!.input;
    expect(state.moveX).toBe(0);

    for (let tick = 0; tick < 90; tick += 1) sim.step([]);
    expect(victim.alive).toBe(true);
    expect(sim.createSnapshot().players.find((entry) => entry.id === victim.id)!.input.hook).toBe(false);
    expect(sim.createSnapshot().players.find((entry) => entry.id === victim.id)!.input.moveX).toBe(0);
  });

  it('round-trips snapshot floors and sessions so a restored sim still rejects stale input', () => {
    const sim = new Simulation({ arenaId: 'skyline', seed: 1 });
    sim.addPlayer({ id: 1, name: 'A', color: 1, spawnIndex: 0 });
    sim.step(framesFromInputs([[1, input({ moveX: 1 })]], 1, 11));
    sim.removePlayer(1);
    const snapshot = sim.createSnapshot();
    expect(snapshot.inputSequenceFloors).toEqual([{ playerId: 1, sequence: 11 }]);
    expect(snapshot.nextInputSession).toBeGreaterThan(0);

    const decoded = JSON.parse(JSON.stringify(snapshot)) as GameSnapshotV1;
    const restored = Simulation.fromSnapshot(decoded);
    restored.addPlayer({ id: 1, name: 'A', color: 1, position: sim.arena.spawnPoints[1] });
    const state = restored.createSnapshot().players.find((entry) => entry.id === 1)!.input;
    expect(state.lastSequence).toBe(11);
    expect(state.session).toBeGreaterThan(0);

    const stale = restored.step([{
      playerId: 1,
      sequence: 12,
      targetTick: 1,
      session: 1,
      input: input({ moveX: 1, fire: true }),
    }]);
    expect(stale.events.some((event) => event.type === 'fire')).toBe(false);
  });
});

describe('snapshot restore continues identically', () => {
  it('matches uninterrupted stepping including input state, sequences, and held hooks', () => {
    const scenario = (restoreAt: number | null) => {
      const sim = new Simulation({ arenaId: 'foundry', seed: 12, killTarget: 15 });
      const a = sim.addPlayer({ id: 1, name: 'A', color: 1, position: { x: 700, y: 800 } });
      const b = sim.addPlayer({ id: 2, name: 'B', color: 2, position: { x: 760, y: 800 } });
      const c = sim.addPlayer({ id: 3, name: 'C', color: 3, position: { x: 900, y: 800 } });
      sim.start(new DeathmatchMode(15));

      let active = sim;
      const run = (fromTick: number, toTick: number) => {
        for (let tick = fromTick; tick < toTick; tick++) {
          const frames = framesFromInputs(new Map([
            [a.id, input({ moveX: 1, hook: tick >= 2, aimDirection: tick % 2 ? { x: 0, y: -1 } : { x: 1, y: 0 } })],
            [b.id, input({ moveX: -1, jump: tick === 6 || tick === 7 })],
            [c.id, input({ fire: tick === 9, aimDirection: { x: 0, y: 1 } })],
          ]), tick + 1, tick + 1);
          active.step(frames);
        }
      };

      run(0, restoreAt ?? 12);
      if (restoreAt !== null) {
        active = Simulation.fromSnapshot(active.createSnapshot());
      }
      run(restoreAt ?? 12, 24);
      return snapshotState(active);
    };

    const uninterrupted = scenario(null);
    const restoredAtSix = scenario(6);
    const restoredAtEleven = scenario(11);
    expect(restoredAtSix).toEqual(uninterrupted);
    expect(restoredAtEleven).toEqual(uninterrupted);

    // Held hook must be genuinely exercised by this scenario.
    const hookPhaseAtEnd = uninterrupted.players.find((player) => player.id === 1)!.hookPhase;
    expect(['flying', 'attached', 'retracting']).toContain(hookPhaseAtEnd);
    // Back-to-back duplicates must not diverge.
    expect(scenario(11)).toEqual(scenario(11));
  });
});

describe('DT and snapshot plumbing', () => {
  it('keeps input aim distance and DT stable across restore', () => {
    const sim = new Simulation({ arenaId: 'foundry', seed: 1 });
    const player = sim.addPlayer({ id: 1, name: 'A', color: 1, position: { x: 800, y: 800 } });
    sim.step(framesFromInputs([[1, input({ aimDistance: 200 })]], 1));
    const restored = Simulation.fromSnapshot(sim.createSnapshot());
    expect(restored.createSnapshot().players[0]!.input.aimDistance).toBe(200);
    expect(restored.currentTick).toBe(sim.currentTick);
    restored.step([]);
    expect(restored.currentTick).toBeGreaterThan(sim.currentTick);
    expect(DT).toBeCloseTo(1 / 60, 12);
    expect(player.id).toBe(1);
  });
});
