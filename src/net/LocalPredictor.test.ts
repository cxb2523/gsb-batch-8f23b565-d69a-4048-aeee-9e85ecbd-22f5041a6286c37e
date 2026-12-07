import { describe, expect, it } from 'vitest';
import { DT, DeathmatchMode, Simulation, TUNING, type PlayerInput } from '@hookblast/game-core';
import { LocalPredictor } from './LocalPredictor';

const moveRight = (): PlayerInput => ({
  moveX: 1,
  aimDirection: { x: 1, y: 0 },
  aimDistance: 400,
  jump: false,
  fire: false,
  hook: false,
});

const fireUp = (): PlayerInput => ({
  moveX: 0,
  aimDirection: { x: 0, y: -1 },
  aimDistance: 400,
  jump: false,
  fire: true,
  hook: false,
});

function bootMatch() {
  const sim = new Simulation({ arenaId: 'skyline', seed: 42, killTarget: 15 });
  const player = sim.addPlayer(sim.arena.spawnPoints[0]!, 'P1', 0xffffff, 1);
  sim.addPlayer(sim.arena.spawnPoints[1]!, 'P2', 0xff0000, 2);
  sim.start(new DeathmatchMode(15));
  return { sim, playerId: player.id, snapshot: sim.createSnapshot() };
}

function predictUntilLocalBoom(predictor: LocalPredictor, fire: PlayerInput) {
  predictor.predict(fire);
  predictor.drainPredictedCosmetics();
  for (let i = 0; i < 180; i++) {
    predictor.predict({ ...fire, fire: false });
    const drained = predictor.drainPredictedCosmetics();
    const boom = drained.find((event) => event.type === 'explosion');
    if (boom) return [boom];
  }
  return [] as ReturnType<LocalPredictor['drainPredictedCosmetics']>;
}

describe('LocalPredictor', () => {
  it('predicts local movement immediately', () => {
    const { snapshot, playerId } = bootMatch();
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    const startX = predictor.simulation!.players.find((p) => p.id === playerId)!.position.x;
    for (let i = 0; i < 10; i++) predictor.predict(moveRight());
    const endX = predictor.simulation!.players.find((p) => p.id === playerId)!.position.x;
    expect(endX).toBeGreaterThan(startX);
    expect(predictor.simulation!.currentTick).toBe(10);
  });

  it('does not apply speculative enemy grenade damage or impulse to local player', () => {
    const { snapshot, playerId } = bootMatch();
    const local = snapshot.players.find((player) => player.id === playerId)!;
    snapshot.grenades.push({
      id: 999,
      ownerId: 2,
      spawnSequence: 99,
      position: { ...local.physics.position },
      velocity: { x: 0, y: 0 },
      age: 2,
      lifetime: 2,
    });

    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    predictor.predict({ ...moveRight(), moveX: 0 });

    const predictedLocal = predictor.simulation!.players.find((player) => player.id === playerId)!;
    expect(predictedLocal.alive).toBe(true);
    expect(predictedLocal.health).toBe(100);
    expect(predictor.simulation!.grenades.some((grenade) => grenade.ownerId === 2)).toBe(false);

    const composed = predictor.composeRenderSnapshot(snapshot)!;
    expect(composed.grenades.some((grenade) => grenade.ownerId === 2)).toBe(true);
  });

  it('reconcile replays unacked ticks to match open-loop prediction', () => {
    const { snapshot, playerId } = bootMatch();
    const control = new LocalPredictor();
    control.start(snapshot, playerId);
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);

    for (let i = 0; i < 5; i++) {
      control.predict(moveRight());
      predictor.predict(moveRight());
    }
    const midSnap = control.simulation!.createSnapshot();

    for (let i = 0; i < 5; i++) {
      control.predict(moveRight());
      predictor.predict(moveRight());
    }

    predictor.reconcile(midSnap);

    const controlPlayer = control.simulation!.players.find((p) => p.id === playerId)!;
    const predictedPlayer = predictor.simulation!.players.find((p) => p.id === playerId)!;
    expect(predictor.simulation!.currentTick).toBe(control.simulation!.currentTick);
    expect(predictedPlayer.position.x).toBeCloseTo(controlPlayer.position.x, 4);
    expect(predictedPlayer.position.y).toBeCloseTo(controlPlayer.position.y, 4);
  });

  it('composeRenderSnapshot uses predicted local and AntiPing remotes', () => {
    const { snapshot, playerId } = bootMatch();
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    predictor.setAntiPingPlayers(true);
    for (let i = 0; i < 8; i++) predictor.predict(moveRight());

    const remote = structuredClone(snapshot);
    remote.players[0]!.physics.position.x = 10;
    remote.players[1]!.physics.position.x = 999;

    const aim = {
      moveX: 0,
      aimDirection: { x: 0, y: -1 },
      aimDistance: 250,
      jump: false,
      fire: false,
      hook: false,
    };
    const composed = predictor.composeRenderSnapshot(remote, aim, 1)!;
    const local = composed.players.find((player) => player.id === playerId)!;
    const other = composed.players.find((player) => player.id !== playerId)!;
    const predicted = predictor.simulation!.players.find((player) => player.id === playerId)!;
    const predictedOther = predictor.simulation!.players.find((player) => player.id === other.id)!;

    expect(local.physics.position.x).toBeCloseTo(predicted.position.x, 4);
    expect(local.aimDirection).toEqual({ x: 0, y: -1 });
    expect(local.aimDistance).toBe(250);
    expect(other.physics.position.x).toBeCloseTo(predictedOther.position.x, 4);
    expect(other.aimDirection).toEqual(predictedOther.aimDirection);
    expect(predictor.composeRenderSnapshot(remote, aim, 1)).toBe(composed);
  });

  it('falls back to interpolator remotes when AntiPingPlayers is disabled', () => {
    const { snapshot, playerId } = bootMatch();
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    predictor.setAntiPingPlayers(true);
    for (let i = 0; i < 8; i++) predictor.predict(moveRight());
    predictor.setAntiPingPlayers(false);

    const remote = structuredClone(snapshot);
    remote.players[0]!.physics.position.x = 10;
    remote.players[1]!.physics.position.x = 999;

    const composed = predictor.composeRenderSnapshot(remote, undefined, 1)!;
    const local = composed.players.find((player) => player.id === playerId)!;
    const other = composed.players.find((player) => player.id !== playerId)!;
    const predicted = predictor.simulation!.players.find((player) => player.id === playerId)!;

    expect(local.physics.position.x).toBeCloseTo(predicted.position.x, 4);
    expect(other.physics.position.x).toBe(999);
  });

  it('smooths remote presentation after AntiPing correction and decays the offset', () => {
    const { snapshot, playerId } = bootMatch();
    const otherId = snapshot.players.find((player) => player.id !== playerId)!.id;
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    predictor.setAntiPingPlayers(true);

    for (let i = 0; i < 8; i++) predictor.predict(moveRight());
    const before = predictor.composeRenderSnapshot(snapshot, undefined, 1)!
      .players.find((player) => player.id === otherId)!;
    const beforeX = before.physics.position.x;

    const corrected = structuredClone(predictor.simulation!.createSnapshot());
    const correctedOther = corrected.players.find((player) => player.id === otherId)!;
    correctedOther.physics.position.x -= 24;
    correctedOther.physics.velocity = { x: 0, y: 0 };
    corrected.players.find((player) => player.id === playerId)!.input.lastSequence = predictor.lastSequence;
    predictor.reconcile(corrected);

    const after = predictor.composeRenderSnapshot(corrected, undefined, 1)!
      .players.find((player) => player.id === otherId)!;
    expect(after.physics.position.x).toBeCloseTo(beforeX, 4);

    const tipOther = predictor.simulation!.players.find((player) => player.id === otherId)!;
    const positions = [after.physics.position.x];
    for (let frame = 0; frame < 40; frame++) {
      predictor.tickVisual(1 / 60);
      positions.push(predictor.composeRenderSnapshot(corrected, undefined, 1)!
        .players.find((player) => player.id === otherId)!.physics.position.x);
    }
    expect(positions.at(-1)!).toBeLessThan(beforeX);
    expect(Math.abs(positions.at(-1)! - tipOther.position.x)).toBeLessThan(
      Math.abs(beforeX - tipOther.position.x),
    );
  });

  it('advances remote grenades visually by the prediction lead', () => {
    const { snapshot, playerId } = bootMatch();
    const remoteOwnerId = snapshot.players.find((player) => player.id !== playerId)!.id;
    snapshot.grenades.push({
      id: 42,
      ownerId: remoteOwnerId,
      spawnSequence: 7,
      position: { x: 500, y: 400 },
      velocity: { x: 120, y: -80 },
      age: 0.2,
      lifetime: 2,
    });

    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    for (let i = 0; i < 6; i++) predictor.predict(moveRight());

    const remoteSnap = structuredClone(snapshot);
    remoteSnap.tick = snapshot.tick;
    const composed = predictor.composeRenderSnapshot(remoteSnap)!;
    const grenade = composed.grenades.find((candidate) => candidate.id === 42)!;
    const timeAdvance = Math.max(0, (predictor.currentPredTick - remoteSnap.tick) * DT);
    expect(timeAdvance).toBeGreaterThan(0);
    expect(grenade.age).toBeCloseTo(0.2 + timeAdvance, 8);
    expect(grenade.position.x).toBeCloseTo(500 + 120 * timeAdvance, 6);
    expect(grenade.position.y).toBeCloseTo(
      400 + (-80) * timeAdvance + 0.5 * TUNING.grenade.gravity * timeAdvance * timeAdvance,
      6,
    );
    expect(grenade.velocity.y).toBeCloseTo(-80 + TUNING.grenade.gravity * timeAdvance, 6);
  });

  it('lerps remote bodies between previous tip and tip with predIntra', () => {
    const { snapshot, playerId } = bootMatch();
    const otherId = snapshot.players.find((player) => player.id !== playerId)!.id;
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    predictor.setAntiPingPlayers(true);

    for (let i = 0; i < 4; i++) predictor.predict(moveRight());

    const moving = structuredClone(predictor.simulation!.createSnapshot());
    const other = moving.players.find((player) => player.id === otherId)!;
    other.input.moveX = 1;
    other.physics.velocity = { x: 400, y: 0 };
    moving.players.find((player) => player.id === playerId)!.input.lastSequence = predictor.lastSequence;
    predictor.reconcile(moving);
    for (let i = 0; i < 3; i++) predictor.predict(moveRight());

    const prevX = predictor.composeRenderSnapshot(snapshot, undefined, 0)!
      .players.find((player) => player.id === otherId)!.physics.position.x;
    const tipX = predictor.composeRenderSnapshot(snapshot, undefined, 1)!
      .players.find((player) => player.id === otherId)!.physics.position.x;
    const midX = predictor.composeRenderSnapshot(snapshot, undefined, 0.5)!
      .players.find((player) => player.id === otherId)!.physics.position.x;

    expect(Math.abs(tipX - prevX)).toBeGreaterThan(1);
    expect(midX).toBeGreaterThan(Math.min(prevX, tipX));
    expect(midX).toBeLessThan(Math.max(prevX, tipX));
    expect(midX).not.toBeCloseTo(tipX, 4);
  });

  it('keeps remote presentation continuous for moderate tip corrections while ahead', () => {
    const { snapshot, playerId } = bootMatch();
    const otherId = snapshot.players.find((player) => player.id !== playerId)!.id;
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    predictor.setAntiPingPlayers(true);
    for (let i = 0; i < 10; i++) predictor.predict(moveRight());

    const before = predictor.composeRenderSnapshot(snapshot, undefined, 0.4)!
      .players.find((player) => player.id === otherId)!;
    const beforePos = { ...before.physics.position };

    const corrected = structuredClone(predictor.simulation!.createSnapshot());
    corrected.tick = Math.max(0, corrected.tick - 4);
    const correctedOther = corrected.players.find((player) => player.id === otherId)!;
    // Larger than the old soft clamp (128) — must still glide, not teleport.
    correctedOther.physics.position.x -= 200;
    correctedOther.physics.velocity = { x: 0, y: 0 };
    corrected.players.find((player) => player.id === playerId)!.input.lastSequence = predictor.lastSequence;
    predictor.reconcile(corrected);

    const after = predictor.composeRenderSnapshot(corrected, undefined, 0.4)!
      .players.find((player) => player.id === otherId)!;
    expect(after.physics.position.x).toBeCloseTo(beforePos.x, 2);
    expect(after.physics.position.y).toBeCloseTo(beforePos.y, 2);
  });

  it('hard-resets remote smooth offset on huge tip corrections', () => {
    const { snapshot, playerId } = bootMatch();
    const otherId = snapshot.players.find((player) => player.id !== playerId)!.id;
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    predictor.setAntiPingPlayers(true);
    for (let i = 0; i < 6; i++) predictor.predict(moveRight());
    predictor.composeRenderSnapshot(snapshot, undefined, 1);

    const corrected = structuredClone(predictor.simulation!.createSnapshot());
    const correctedOther = corrected.players.find((player) => player.id === otherId)!;
    // Must exceed REMOTE_HARD_DISCONTINUITY (800) to force an instant snap.
    correctedOther.physics.position.x += 900;
    correctedOther.physics.velocity = { x: 0, y: 0 };
    corrected.players.find((player) => player.id === playerId)!.input.lastSequence = predictor.lastSequence;
    predictor.reconcile(corrected);

    const tipOther = predictor.simulation!.players.find((player) => player.id === otherId)!;
    const rendered = predictor.composeRenderSnapshot(corrected, undefined, 1)!
      .players.find((player) => player.id === otherId)!;
    expect(rendered.physics.position.x).toBeCloseTo(tipOther.position.x, 4);
    expect(rendered.physics.position.y).toBeCloseTo(tipOther.position.y, 4);
  });

  it('holds confirmed death pose until authoritative respawn without blending positions', () => {
    const { snapshot, playerId } = bootMatch();
    const dead = structuredClone(snapshot);
    const deadLocal = dead.players.find((player) => player.id === playerId)!;
    deadLocal.alive = false;
    deadLocal.health = 0;
    deadLocal.respawnTimer = 1 / 120;
    deadLocal.physics.position = { x: 1400, y: 1700 };
    deadLocal.physics.velocity = { x: 0, y: 0 };

    const predictor = new LocalPredictor();
    predictor.start(dead, playerId);
    predictor.predict({ ...moveRight(), moveX: 0 });
    expect(predictor.simulation!.players.find((player) => player.id === playerId)!.alive).toBe(true);

    const beforeConfirmation = predictor.composeRenderSnapshot(dead, undefined, 0.5)!
      .players.find((player) => player.id === playerId)!;
    expect(beforeConfirmation.alive).toBe(false);
    expect(beforeConfirmation.physics.position).toEqual({ x: 1400, y: 1700 });

    const confirmedRespawn = predictor.simulation!.createSnapshot();
    confirmedRespawn.players.find((player) => player.id === playerId)!.input.lastSequence = predictor.lastSequence;
    predictor.reconcile(confirmedRespawn);
    const afterConfirmation = predictor.composeRenderSnapshot(confirmedRespawn, undefined, 0.25)!
      .players.find((player) => player.id === playerId)!;
    const authoritativePosition = confirmedRespawn.players.find((player) => player.id === playerId)!.physics.position;
    expect(afterConfirmation.alive).toBe(true);
    expect(afterConfirmation.physics.position).toEqual(authoritativePosition);
  });

  it('soft visual offset accumulates on reconcile error and decays', () => {
    const { snapshot, playerId } = bootMatch();
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    for (let i = 0; i < 12; i++) predictor.predict(moveRight());

    const corrected = predictor.simulation!.createSnapshot();
    const spawn = snapshot.players[0]!.physics.position;
    corrected.players[0]!.physics.position = { x: spawn.x, y: spawn.y };
    corrected.players[0]!.input.lastSequence = predictor.lastSequence;
    predictor.reconcile(corrected);
    const offset = predictor.getVisualOffset();
    expect(Math.hypot(offset.x, offset.y)).toBeGreaterThan(1);

    for (let i = 0; i < 40; i++) predictor.tickVisual(1 / 60);
    const decayed = predictor.getVisualOffset();
    expect(Math.hypot(decayed.x, decayed.y)).toBeLessThan(Math.hypot(offset.x, offset.y));
  });

  it('keeps partial-tick presentation continuous while replaying unacknowledged input', () => {
    const { snapshot, playerId } = bootMatch();
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);

    let authoritative = snapshot;
    for (let tick = 1; tick <= 12; tick++) {
      predictor.predict(moveRight());
      if (tick === 8) authoritative = structuredClone(predictor.simulation!.createSnapshot());
    }

    const remote = structuredClone(authoritative);
    const beforePlayer = predictor.composeRenderSnapshot(remote, undefined, 0.25)!
      .players.find((player) => player.id === playerId)!;
    const before = { ...beforePlayer.physics.position };

    const corrected = structuredClone(authoritative);
    corrected.players.find((player) => player.id === playerId)!.physics.position.x -= 4;
    predictor.reconcile(corrected);

    const afterPlayer = predictor.composeRenderSnapshot(remote, undefined, 0.25)!
      .players.find((player) => player.id === playerId)!;
    expect(afterPlayer.physics.position.x).toBeCloseTo(before.x, 8);
    expect(afterPlayer.physics.position.y).toBeCloseTo(before.y, 8);
    expect(predictor.getReconciliationTelemetry()).toMatchObject({
      correctionDistance: 4,
      renderedDiscontinuity: 0,
    });
  });

  it('repeated soft corrections settle toward corrected pose without oscillating', () => {
    const { snapshot, playerId } = bootMatch();
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    for (let tick = 0; tick < 12; tick++) predictor.predict(moveRight());

    const corrected = predictor.simulation!.createSnapshot();
    corrected.players.find((player) => player.id === playerId)!.physics.position.x -= 12;
    corrected.players.find((player) => player.id === playerId)!.input.lastSequence = predictor.lastSequence;
    predictor.composeRenderSnapshot(corrected, undefined, 1);
    predictor.reconcile(corrected);

    const offsets: number[] = [];
    for (let frame = 0; frame < 20; frame++) {
      predictor.tickVisual(1 / 60);
      offsets.push(predictor.getVisualOffset().x);
    }
    expect(offsets.every((value) => value >= 0)).toBe(true);
    expect(offsets.at(-1)!).toBeLessThan(Math.max(...offsets));
  });

  it('applies corrected physical velocity immediately without position snapping', () => {
    const { snapshot, playerId } = bootMatch();
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    for (let tick = 0; tick < 12; tick++) predictor.predict(moveRight());

    const authoritative = structuredClone(predictor.simulation!.createSnapshot());
    const before = predictor.composeRenderSnapshot(authoritative, undefined, 0.4)!
      .players.find((player) => player.id === playerId)!;
    const authoritativeLocal = authoritative.players.find((player) => player.id === playerId)!;
    authoritativeLocal.physics.position.x -= 8;
    authoritativeLocal.physics.velocity = { x: 0, y: 0 };
    predictor.reconcile(authoritative);
    const after = predictor.composeRenderSnapshot(authoritative, undefined, 0.4)!
      .players.find((player) => player.id === playerId)!;

    expect(Math.abs(after.physics.position.x - before.physics.position.x)).toBeLessThan(4);
    expect(after.physics.velocity).toEqual({ x: 0, y: 0 });

    const positions = [after.physics.position.x];
    for (let frame = 0; frame < 30; frame++) {
      predictor.tickVisual(1 / 60);
      positions.push(predictor.composeRenderSnapshot(authoritative, undefined, 0.4)!
        .players.find((player) => player.id === playerId)!.physics.position.x);
    }
    expect(positions.every((value, index) => index === 0 || value <= positions[index - 1]!)).toBe(true);
    expect(Math.min(...positions)).toBeGreaterThanOrEqual(authoritativeLocal.physics.position.x);
  });

  it('predicts local contacts against remote character proxies', () => {
    const { snapshot, playerId } = bootMatch();
    const local = snapshot.players.find((player) => player.id === playerId)!;
    const remote = snapshot.players.find((player) => player.id !== playerId)!;
    local.physics.position = { x: 1_000, y: 700 };
    local.physics.velocity = { x: 1_000, y: 0 };
    remote.physics.position = { x: 1_030, y: 700 };
    remote.physics.velocity = { x: 0, y: 0 };

    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    predictor.predict({ ...moveRight(), moveX: 0 });

    const predictedLocal = predictor.simulation!.players.find((player) => player.id === playerId)!;
    const predictedRemote = predictor.simulation!.players.find((player) => player.id !== playerId)!;
    expect(predictor.simulation!.players).toHaveLength(2);
    expect(predictedLocal.position.x).toBeLessThan(predictedRemote.position.x);
    expect(Math.hypot(
      predictedLocal.position.x - predictedRemote.position.x,
      predictedLocal.position.y - predictedRemote.position.y,
    )).toBeGreaterThanOrEqual(27.99);
  });

  it('hard corrections reset presentation smoothing', () => {
    const { snapshot, playerId } = bootMatch();
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    for (let tick = 0; tick < 4; tick++) predictor.predict(moveRight());
    predictor.composeRenderSnapshot(snapshot, undefined, 0.5);

    const teleported = predictor.simulation!.createSnapshot();
    teleported.players.find((player) => player.id === playerId)!.physics.position.x += 200;
    teleported.players.find((player) => player.id === playerId)!.input.lastSequence = predictor.lastSequence;
    predictor.reconcile(teleported);

    expect(predictor.getVisualOffset()).toEqual({ x: 0, y: 0 });
    expect(predictor.getReconciliationTelemetry()!.correctionDistance).toBeGreaterThan(160);
  });

  it('clamps soft presentation correction to its visual bound', () => {
    const { snapshot, playerId } = bootMatch();
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    for (let tick = 0; tick < 4; tick++) predictor.predict(moveRight());
    predictor.composeRenderSnapshot(snapshot, undefined, 0.5);

    const corrected = predictor.simulation!.createSnapshot();
    corrected.players.find((player) => player.id === playerId)!.physics.position.x -= 100;
    corrected.players.find((player) => player.id === playerId)!.input.lastSequence = predictor.lastSequence;
    predictor.reconcile(corrected);

    expect(Math.hypot(predictor.getVisualOffset().x, predictor.getVisualOffset().y)).toBeCloseTo(48, 8);
    expect(predictor.getReconciliationTelemetry()!.renderedDiscontinuity).toBeGreaterThan(0);
  });

  it('keeps reconciliation presentation outside terrain while correction decays', () => {
    const { snapshot, playerId } = bootMatch();
    const local = snapshot.players.find((player) => player.id === playerId)!;
    local.physics.position = { x: 1_000, y: 836 };
    local.physics.velocity = { x: 0, y: 0 };

    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    predictor.composeRenderSnapshot(snapshot, undefined, 1);

    const corrected = structuredClone(snapshot);
    corrected.players.find((player) => player.id === playerId)!.physics.position.y = 816;
    predictor.reconcile(corrected);

    const positions: number[] = [];
    for (let frame = 0; frame < 30; frame++) {
      positions.push(predictor.composeRenderSnapshot(corrected, undefined, 1)!
        .players.find((player) => player.id === playerId)!.physics.position.y);
      predictor.tickVisual(1 / 60);
    }
    expect(Math.max(...positions)).toBeLessThanOrEqual(836.001);
    expect(positions.every((value, index) => index === 0 || value <= positions[index - 1]!)).toBe(true);
    expect(positions.at(-1)!).toBeGreaterThanOrEqual(816);
  });

  it('does not blend an old hook pose across an authoritative phase change', () => {
    const { snapshot, playerId } = bootMatch();
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    for (let tick = 0; tick < 4; tick++) predictor.predict(moveRight());

    const changed = structuredClone(snapshot);
    const local = changed.players.find((player) => player.id === playerId)!;
    local.physics.hook.phase = 'flying';
    local.physics.hook.position = { x: local.physics.position.x + 120, y: local.physics.position.y - 40 };
    local.physics.hook.direction = { x: 1, y: 0 };
    local.physics.hook.travelled = 120;
    predictor.reconcile(changed);

    const rendered = predictor.composeRenderSnapshot(changed, undefined, 0.25)!
      .players.find((player) => player.id === playerId)!;
    const predicted = predictor.simulation!.players.find((player) => player.id === playerId)!;
    expect(rendered.physics.hook.position.x).toBeCloseTo(predicted.physics.hook.position.x, 8);
    expect(rendered.physics.hook.position.y).toBeCloseTo(predicted.physics.hook.position.y, 8);
  });

  it('keeps remote attached hook tip pinned while body smooth offset moves', () => {
    const { snapshot, playerId } = bootMatch();
    const otherId = snapshot.players.find((player) => player.id !== playerId)!.id;
    const attach = { x: 1400, y: 600 };
    const other = snapshot.players.find((player) => player.id === otherId)!;
    other.physics.hook.phase = 'attached';
    other.physics.hook.position = { ...attach };
    other.physics.hook.direction = { x: 1, y: 0 };
    other.input.hook = true;

    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    predictor.setAntiPingPlayers(true);
    for (let i = 0; i < 6; i++) predictor.predict(moveRight());
    predictor.composeRenderSnapshot(snapshot, undefined, 1);

    const corrected = structuredClone(predictor.simulation!.createSnapshot());
    const correctedOther = corrected.players.find((player) => player.id === otherId)!;
    correctedOther.physics.position.x -= 40;
    correctedOther.physics.velocity = { x: 0, y: 0 };
    correctedOther.physics.hook.phase = 'attached';
    correctedOther.physics.hook.position = { ...attach };
    correctedOther.input.hook = true;
    corrected.players.find((player) => player.id === playerId)!.input.lastSequence = predictor.lastSequence;
    predictor.reconcile(corrected);

    const tipOther = predictor.simulation!.players.find((player) => player.id === otherId)!;
    const rendered = predictor.composeRenderSnapshot(corrected, undefined, 1)!
      .players.find((player) => player.id === otherId)!;
    expect(Math.hypot(
      rendered.physics.position.x - tipOther.position.x,
      rendered.physics.position.y - tipOther.position.y,
    )).toBeGreaterThan(1);
    expect(rendered.physics.hook.phase).toBe('attached');
    expect(rendered.physics.hook.position.x).toBeCloseTo(tipOther.physics.hook.position.x, 8);
    expect(rendered.physics.hook.position.y).toBeCloseTo(tipOther.physics.hook.position.y, 8);
    expect(rendered.physics.hook.position.x).toBeCloseTo(attach.x, 8);
    expect(rendered.physics.hook.position.y).toBeCloseTo(attach.y, 8);
  });

  it('keeps local attached hook tip pinned while body soft-corrects', () => {
    const { snapshot, playerId } = bootMatch();
    const attach = { x: 1300, y: 620 };
    const local = snapshot.players.find((player) => player.id === playerId)!;
    local.physics.hook.phase = 'attached';
    local.physics.hook.position = { ...attach };
    local.physics.hook.direction = { x: 0, y: -1 };
    local.input.hook = true;

    const holdHook = { ...moveRight(), hook: true };
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    for (let i = 0; i < 8; i++) predictor.predict(holdHook);
    predictor.composeRenderSnapshot(snapshot, undefined, 1);

    const corrected = structuredClone(predictor.simulation!.createSnapshot());
    const correctedLocal = corrected.players.find((player) => player.id === playerId)!;
    correctedLocal.physics.position.x -= 30;
    correctedLocal.physics.hook.phase = 'attached';
    correctedLocal.physics.hook.position = { ...attach };
    correctedLocal.input.hook = true;
    correctedLocal.input.lastSequence = predictor.lastSequence;
    predictor.reconcile(corrected);

    const offset = predictor.getVisualOffset();
    expect(Math.hypot(offset.x, offset.y)).toBeGreaterThan(1);
    const tipLocal = predictor.simulation!.players.find((player) => player.id === playerId)!;
    expect(tipLocal.physics.hook.phase).toBe('attached');
    const rendered = predictor.composeRenderSnapshot(corrected, undefined, 1)!
      .players.find((player) => player.id === playerId)!;
    expect(rendered.physics.hook.position.x).toBeCloseTo(tipLocal.physics.hook.position.x, 8);
    expect(rendered.physics.hook.position.y).toBeCloseTo(tipLocal.physics.hook.position.y, 8);
    expect(rendered.physics.hook.position.x).toBeCloseTo(attach.x, 8);
    expect(rendered.physics.hook.position.y).toBeCloseTo(attach.y, 8);
  });

  it('keeps predicted local grenades in compose over remote locals', () => {
    const { snapshot, playerId } = bootMatch();
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    predictor.predict(fireUp());
    for (let i = 0; i < 5; i++) predictor.predict({ ...fireUp(), fire: false });

    const predicted = predictor.createRenderSnapshot()!;
    const remote = structuredClone(snapshot);
    remote.grenades = predicted.grenades.map((grenade) => ({
      ...grenade,
      position: { x: grenade.position.x + 20, y: grenade.position.y },
    }));

    const composed = predictor.composeRenderSnapshot(remote)!;
    const localGrenade = composed.grenades.find((grenade) => grenade.ownerId === playerId)!;
    const predictedGrenade = predicted.grenades.find((grenade) => grenade.ownerId === playerId)!;
    expect(localGrenade.position.x).toBeCloseTo(predictedGrenade.position.x, 5);
  });

  it('interpolates local grenades between prediction ticks for high-refresh rendering', () => {
    const { snapshot, playerId } = bootMatch();
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    predictor.predict(fireUp());
    const previous = predictor.createRenderSnapshot()!.grenades.find((grenade) => grenade.ownerId === playerId)!;
    predictor.predict({ ...fireUp(), fire: false });
    const current = predictor.createRenderSnapshot()!.grenades.find((grenade) => grenade.ownerId === playerId)!;

    const rendered = predictor.composeRenderSnapshot(snapshot, undefined, 0.5)!
      .grenades.find((grenade) => grenade.ownerId === playerId)!;
    expect(rendered.position.x).toBeCloseTo((previous.position.x + current.position.x) / 2, 5);
    expect(rendered.position.y).toBeCloseTo((previous.position.y + current.position.y) / 2, 5);
  });

  it('clear resets predictor state', () => {
    const { snapshot, playerId } = bootMatch();
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    predictor.predict(moveRight());
    predictor.clear();
    expect(predictor.active).toBe(false);
    expect(predictor.simulation).toBeNull();
    expect(predictor.composeRenderSnapshot(snapshot)).toBeNull();
    expect(predictor.getVisualOffset()).toEqual({ x: 0, y: 0 });
  });

  it('resumeSession drops unacked frames and continues from the server sequence', () => {
    const { snapshot, playerId, sim } = bootMatch();
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    for (let i = 0; i < 4; i++) predictor.predict(moveRight());
    expect(predictor.lastSequence).toBeGreaterThan(0);

    sim.step([]);
    sim.step([]);
    const authSnapshot = sim.createSnapshot();
    const local = authSnapshot.players.find((player) => player.id === playerId)!;
    local.input.lastSequence = 25;
    local.input.session = 2;

    predictor.resumeSession(authSnapshot);
    expect(predictor.lastSequence).toBe(25);
    expect(predictor.currentPredTick).toBeGreaterThanOrEqual(authSnapshot.tick);
    const resumed = predictor.predict(moveRight());
    expect(resumed.sequence).toBe(26);
    expect(predictor.simulation!.createSnapshot().players.find((player) => player.id === playerId)!.input.lastSequence).toBe(26);
  });

  it('drains local explosion cosmetics once per predicted grenade', () => {
    const { snapshot, playerId } = bootMatch();
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    const boom = predictUntilLocalBoom(predictor, fireUp());
    expect(boom.length).toBe(1);
    expect(boom[0]).toMatchObject({ type: 'explosion', ownerId: playerId });
    expect(predictor.drainPredictedCosmetics()).toEqual([]);

    // Repredict while auth still behind must not emit a second tip boom for the same grenade.
    for (let i = 0; i < 10; i++) predictor.predict({ ...fireUp(), fire: false });
    expect(predictor.drainPredictedCosmetics()).toEqual([]);
  });

  it('keeps an unacknowledged local fire when auth advances past its intended tick', () => {
    const { snapshot, playerId } = bootMatch();
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    predictor.predict(fireUp());
    expect(predictor.simulation!.grenades.some((grenade) => grenade.ownerId === playerId)).toBe(true);

    const authority = Simulation.fromSnapshot(snapshot);
    authority.step([]);
    authority.step([]);
    predictor.reconcile(authority.createSnapshot());

    expect(predictor.simulation!.grenades.some((grenade) => grenade.ownerId === playerId)).toBe(true);
    expect(predictor.currentPredTick).toBeGreaterThan(authority.currentTick);
  });

  it('emits local action feedback immediately and suppresses its auth duplicate once', () => {
    const { snapshot, playerId } = bootMatch();
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    predictor.predict(fireUp());

    const fire = predictor.drainPredictedCosmetics().find((event) => event.type === 'fire');
    expect(fire).toMatchObject({ type: 'fire', playerId });
    expect(fire && predictor.wasPredictedLocalAction(fire)).toBe(true);
    expect(fire && predictor.wasPredictedLocalAction(fire)).toBe(false);
  });

  it('does not resurrect stale authoritative grenade after predicted collision', () => {
    const { snapshot, playerId } = bootMatch();
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);

    predictor.predict(fireUp());
    predictor.drainPredictedCosmetics();
    const delayedAuth = predictor.createRenderSnapshot()!;
    const staleGrenade = delayedAuth.grenades.find((grenade) => grenade.ownerId === playerId);
    expect(staleGrenade).toBeDefined();

    for (let i = 0; i < 180; i++) {
      predictor.predict({ ...fireUp(), fire: false });
      if (predictor.drainPredictedCosmetics().some((event) => event.type === 'explosion')) break;
    }
    expect(predictor.simulation!.grenades.some((grenade) => grenade.ownerId === playerId)).toBe(false);

    const composed = predictor.composeRenderSnapshot(delayedAuth)!;
    expect(composed.grenades.some((grenade) => grenade.ownerId === playerId)).toBe(false);
  });

  it('does not mark auth-suppress until cosmetics are drained', () => {
    const { snapshot, playerId } = bootMatch();
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);
    predictor.predict(fireUp());
    let pending: ReturnType<LocalPredictor['drainPredictedCosmetics']> | null = null;
    for (let i = 0; i < 180 && !pending; i++) {
      predictor.predict({ ...fireUp(), fire: false });
      // Peek by checking tip grenade gone + explosion present, then wasPredicted before drain.
      const tip = predictor.simulation!;
      const hasLocalGrenade = tip.grenades.some((g) => g.ownerId === playerId);
      if (hasLocalGrenade || tip.explosions.length === 0) continue;
      const boomPos = tip.explosions[0]!.position;
      const spawnSequence = tip.explosions[0]!.spawnSequence;
      expect(predictor.wasPredictedLocalExplosion(boomPos, spawnSequence)).toBe(false);
      pending = predictor.drainPredictedCosmetics();
    }
    expect(pending).not.toBeNull();
    expect(pending!.length).toBeGreaterThanOrEqual(1);
    // After drain, one auth suppress slot exists and is consumed by the first call.
    const boom = pending!.find((event) => event.type === 'explosion');
    expect(boom).toBeDefined();
    if (!boom || boom.type !== 'explosion') throw new Error('expected explosion');
    expect(predictor.wasPredictedLocalExplosion(boom.position, boom.spawnSequence)).toBe(true);
    expect(predictor.wasPredictedLocalExplosion(boom.position, boom.spawnSequence)).toBe(false);
  });

  it('emits separate tip cosmetics for two local nades', () => {
    const { snapshot, playerId } = bootMatch();
    const predictor = new LocalPredictor();
    predictor.start(snapshot, playerId);

    const first = predictUntilLocalBoom(predictor, fireUp());
    expect(first).toHaveLength(1);

    // Advance auth so the next fuse detonation stays inside the pred-ahead window.
    predictor.reconcile(predictor.simulation!.createSnapshot());

    const second = predictUntilLocalBoom(predictor, fireUp());
    expect(second).toHaveLength(1);
    expect(second[0]).toMatchObject({ type: 'explosion', ownerId: playerId });
  });

  it('PreInput moves remote tip vs sticky snap hold', () => {
    const { snapshot, playerId } = bootMatch();
    const remoteId = snapshot.players.find((player) => player.id !== playerId)!.id;
    const remoteSnap = snapshot.players.find((player) => player.id === remoteId)!;
    const idle: PlayerInput = {
      moveX: 0,
      aimDirection: { x: 1, y: 0 },
      aimDistance: 400,
      jump: false,
      fire: false,
      hook: false,
    };

    const sticky = new LocalPredictor();
    sticky.start(snapshot, playerId);
    sticky.setAntiPingPlayers(true);
    for (let i = 0; i < 12; i++) sticky.predict(idle);

    const withPreInput = new LocalPredictor();
    withPreInput.start(snapshot, playerId);
    withPreInput.setAntiPingPlayers(true);
    withPreInput.ingestRemoteInput(remoteId, [{
      intendedTick: snapshot.tick + 1,
      sequence: remoteSnap.input.lastSequence + 1,
      input: {
        moveX: 1,
        aimDirection: { x: 1, y: 0 },
        aimDistance: 400,
        jump: false,
        fire: false,
        hook: false,
      },
    }]);
    for (let i = 0; i < 12; i++) withPreInput.predict(idle);

    const stickyRemote = sticky.simulation!.players.find((player) => player.id === remoteId)!;
    const preInputRemote = withPreInput.simulation!.players.find((player) => player.id === remoteId)!;
    expect(preInputRemote.position.x).toBeGreaterThan(stickyRemote.position.x + 1);

    const composed = withPreInput.composeRenderSnapshot(snapshot, idle, 1)!;
    const renderedRemote = composed.players.find((player) => player.id === remoteId)!;
    expect(renderedRemote.physics.position.x).toBeCloseTo(preInputRemote.position.x, 1);
  });
});

