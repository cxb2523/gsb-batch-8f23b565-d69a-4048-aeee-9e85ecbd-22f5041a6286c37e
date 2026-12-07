import { describe, expect, it, vi } from 'vitest';
import { DeathmatchMode, Simulation, type PlayerInput, type ServerMessage } from '@hookblast/game-core';
import { NetworkSession, type NetworkSessionHandlers } from './NetworkSession';
import type { RoomClient, RoomClientHandlers } from './RoomClient';

const moveRight = (): PlayerInput => ({
  moveX: 1,
  aimDirection: { x: 1, y: 0 },
  aimDistance: 400,
  jump: false,
  fire: false,
  hook: false,
});

function bootSnapshot() {
  const sim = new Simulation({ arenaId: 'skyline', seed: 42, killTarget: 15 });
  const player = sim.addPlayer(sim.arena.spawnPoints[0]!, 'P1', 0xffffff, 1);
  sim.addPlayer(sim.arena.spawnPoints[1]!, 'P2', 0xff0000, 2);
  sim.start(new DeathmatchMode(15));
  return { snapshot: sim.createSnapshot(), playerId: player.id, sim };
}

class FakeRoomClient {
  code = '';
  connected = false;
  handlers: RoomClientHandlers | null = null;
  sentBatches: Array<{ ackTick: number; frames: unknown[] }> = [];
  resyncRequests = 0;
  acceptBatches = true;

  connect(roomCode: string, handlers: RoomClientHandlers): Promise<void> {
    this.code = roomCode.toUpperCase();
    this.handlers = handlers;
    this.connected = true;
    return Promise.resolve();
  }

  quickPlay(handlers: RoomClientHandlers): Promise<void> {
    this.code = 'PUB1';
    this.handlers = handlers;
    this.connected = true;
    return Promise.resolve();
  }

  join(_name: string): void {}
  start(_arenaId: 'foundry' | 'skyline' | 'hookcrypt', _killTarget: number): void {}
  sendInputBatch(ackTick: number, frames: unknown[]): boolean {
    this.sentBatches.push({ ackTick, frames });
    return this.acceptBatches;
  }
  requestResync(): boolean { this.resyncRequests += 1; return true; }

  disconnect(): void {
    this.connected = false;
  }
}

function createSession() {
  const fake = new FakeRoomClient();
  const session = new NetworkSession(() => fake as unknown as RoomClient);
  const handlers: NetworkSessionHandlers = {
    onLobby: vi.fn(),
    onMatchStart: vi.fn(),
    onAuthSnapshot: vi.fn(),
    onMatchEnd: vi.fn(),
    onError: vi.fn(),
    onDisconnect: vi.fn(),
  };
  session.setHandlers(handlers);
  return { session, fake, handlers };
}

describe('NetworkSession', () => {
  it('reports real RTT from first pong and clears it on disconnect', async () => {
    const { session, fake } = createSession();
    await session.connect('ROOM', 'YOU');
    expect(session.roundTripTimeMs).toBeNull();

    fake.handlers?.onPong?.(80);
    expect(session.roundTripTimeMs).toBe(80);
    fake.handlers?.onPong?.(100);
    expect(session.roundTripTimeMs).toBe(82);

    session.disconnect();
    expect(session.roundTripTimeMs).toBeNull();
  });

  it('connects and surfaces lobby updates', async () => {
    const { session, handlers } = createSession();
    await session.connect('abcd', 'YOU');
    expect(session.roomCode).toBe('ABCD');

    session.handleMessageForTest({
      type: 'welcome',
      playerId: 1,
      hostId: 1,
    } as ServerMessage);
    session.handleMessageForTest({
      type: 'lobby',
      players: [{ id: 1, name: 'YOU', color: 0xffffff }],
      hostId: 1,
      settings: { arenaId: 'skyline', killTarget: 10 },
    } as ServerMessage);

    expect(session.localId).toBe(1);
    expect(session.isHost).toBe(true);
    expect(handlers.onLobby).toHaveBeenCalledWith(expect.objectContaining({
      localPlayerId: 1,
      hostId: 1,
      settings: { arenaId: 'skyline', killTarget: 10 },
    }));
  });

  it('quick-plays and exposes public countdown state', async () => {
    const { session, handlers } = createSession();
    await session.quickPlay('YOU');
    session.handleMessageForTest({ type: 'welcome', roomCode: 'PUB1', playerId: 1, hostId: 1 });
    session.handleMessageForTest({
      type: 'lobby',
      players: [],
      hostId: 1,
      roomKind: 'public',
      startsInMs: 9_500,
    });
    expect(session.roomKind).toBe('public');
    expect(session.lobbyStartsInMs).toBe(9_500);
    expect(handlers.onLobby).toHaveBeenCalledWith(expect.objectContaining({ roomKind: 'public', startsInMs: 9_500 }));
  });

  it('starts late joins immediately in play or at remaining server countdown', async () => {
    const playing = createSession();
    await playing.session.quickPlay('LATE');
    const playingBoot = bootSnapshot();
    playingBoot.sim.step([]);
    const playingSnapshot = playingBoot.sim.createSnapshot();
    playing.session.handleMessageForTest({
      type: 'match.start',
      snapshot: playingSnapshot,
      localPlayerId: playingBoot.playerId,
      eventEpoch: 4,
      serverNowMs: 5_000,
      tickOriginMs: 4_000,
    });
    expect(playing.handlers.onMatchStart).toHaveBeenCalledWith(playingSnapshot, playingBoot.playerId);
    expect(playing.session.matchStartsInMs).toBe(0);
    expect(playing.session.matchActive).toBe(true);
    expect(playing.session.clocksAreReady).toBe(true);

    const countdown = createSession();
    await countdown.session.quickPlay('LATE');
    const countdownBoot = bootSnapshot();
    countdown.session.handleMessageForTest({
      type: 'match.start',
      snapshot: countdownBoot.snapshot,
      localPlayerId: countdownBoot.playerId,
      eventEpoch: 5,
      serverNowMs: 10_000,
      tickOriginMs: 11_250,
    });
    expect(countdown.handlers.onMatchStart).toHaveBeenCalledWith(countdownBoot.snapshot, countdownBoot.playerId);
    expect(countdown.session.matchStartsInMs).toBe(1_250);
    expect(countdown.session.clocksAreReady).toBe(false);
  });

  it('starts match, advances prediction, and composes render', async () => {
    const { session, handlers } = createSession();
    await session.connect('ROOM', 'YOU');
    const { snapshot, playerId } = bootSnapshot();

    session.handleMessageForTest({ type: 'welcome', playerId, hostId: playerId } as ServerMessage);
    session.handleMessageForTest({
      type: 'match.start',
      snapshot,
      localPlayerId: playerId,
      serverNowMs: 0,
      tickOriginMs: 0,
    } as ServerMessage);

    expect(handlers.onMatchStart).toHaveBeenCalled();
    expect(session.active).toBe(true);

    session.ensureClocks(snapshot.tick);
    const start = session.predictedLocalPosition()!;
    for (let i = 0; i < 8; i++) {
      session.advance(moveRight(), performance.now() + i * 16);
    }
    const after = session.predictedLocalPosition()!;
    expect(after.x).toBeGreaterThan(start.x);

    const auth = Simulation.fromSnapshot(snapshot);
    const authX = snapshot.players.find((player) => player.id === playerId)!.physics.position.x;
    const { snapshot: renderSnapshot } = session.composeRender(auth, moveRight(), performance.now());
    const local = renderSnapshot.players.find((player) => player.id === playerId)!;
    // Compose applies visual offset / intra-tick blend; still ahead of auth.
    expect(local.physics.position.x).toBeGreaterThan(authX);
    expect(Math.abs(local.physics.position.x - after.x)).toBeLessThan(10);
  });

  it('resyncAfterPause restores clocks without emitting disconnect on leave', async () => {
    const { session, handlers } = createSession();
    await session.connect('ROOM', 'YOU');
    const { snapshot, playerId } = bootSnapshot();
    session.handleMessageForTest({ type: 'welcome', playerId, hostId: playerId } as ServerMessage);
    session.handleMessageForTest({
      type: 'match.start',
      snapshot,
      localPlayerId: playerId,
      serverNowMs: 0,
      tickOriginMs: 0,
    } as ServerMessage);

    session.ensureClocks(snapshot.tick);
    session.advance(moveRight(), performance.now());
    session.resyncAfterPause(snapshot);
    expect(session.clocksAreReady).toBe(true);

    session.leave();
    expect(handlers.onDisconnect).not.toHaveBeenCalled();
    expect(session.active).toBe(false);
  });

  it('freezes during suspension and resumes only from a full resync', async () => {
    const { session, fake, handlers } = createSession();
    await session.connect('ROOM', 'YOU');
    const { snapshot, playerId, sim } = bootSnapshot();
    session.handleMessageForTest({ type: 'welcome', playerId, hostId: playerId } as ServerMessage);
    session.handleMessageForTest({
      type: 'match.start', snapshot, localPlayerId: playerId, serverNowMs: 0, tickOriginMs: 0,
    } as ServerMessage);
    session.ensureClocks(snapshot.tick);

    session.suspend();
    sim.step([]);
    const newer = sim.createSnapshot();
    session.handleMessageForTest({
      type: 'state', snapshot: newer, events: [], serverNowMs: 16, tickOriginMs: 0,
      eventEpoch: 1, lastProcessedInputByPlayer: {},
    } as ServerMessage);
    expect(handlers.onAuthSnapshot).not.toHaveBeenCalled();

    session.resumeFromSuspension();
    expect(fake.resyncRequests).toBe(1);
    const batchesBefore = fake.sentBatches.length;
    session.advance(moveRight(), performance.now());
    expect(fake.sentBatches).toHaveLength(batchesBefore);

    session.handleMessageForTest({
      type: 'resync.full', snapshot: newer, eventEpoch: 1, lastEventId: 0,
    } as ServerMessage);
    expect(session.clocksAreReady).toBe(true);
    expect(handlers.onAuthSnapshot).toHaveBeenCalledWith(newer);
  });

  it('re-bases the local input sequence onto the server session after a full resync', async () => {
    const { session, handlers } = createSession();
    await session.connect('ROOM', 'YOU');
    const { snapshot, playerId, sim } = bootSnapshot();
    session.handleMessageForTest({ type: 'welcome', playerId, hostId: playerId } as ServerMessage);
    session.handleMessageForTest({
      type: 'match.start', snapshot, localPlayerId: playerId, serverNowMs: 0, tickOriginMs: 0,
    } as ServerMessage);
    session.ensureClocks(snapshot.tick);

    for (let i = 0; i < 3; i++) session.advance(moveRight(), performance.now() + i * 16);
    expect(session.localInputSequence).toBeGreaterThan(0);

    session.suspend();
    sim.step([]);
    sim.step([]);
    const newer = sim.createSnapshot();
    // Simulate authority advancing that player's input sequence/session after reseat.
    const local = newer.players.find((player) => player.id === playerId)!;
    local.input.lastSequence = 40;
    local.input.session = 3;

    session.resumeFromSuspension();
    session.handleMessageForTest({
      type: 'resync.full', snapshot: newer, eventEpoch: 1, lastEventId: 0,
    } as ServerMessage);

    expect(handlers.onAuthSnapshot).toHaveBeenCalledWith(newer);
    expect(session.localInputSequence).toBe(40);
    expect(session.active).toBe(true);

    // The next predicted frame continues from the server sequence, not the old one.
    session.advance(moveRight(), performance.now() + 100);
    expect(session.localInputSequence).toBeGreaterThan(40);
  });

  it('retains unsent inputs until transport accepts the batch', async () => {    const { session, fake } = createSession();
    await session.connect('ROOM', 'YOU');
    const { snapshot, playerId } = bootSnapshot();
    session.handleMessageForTest({ type: 'welcome', playerId, hostId: playerId } as ServerMessage);
    session.handleMessageForTest({
      type: 'match.start', snapshot, localPlayerId: playerId, serverNowMs: 0, tickOriginMs: 0,
    } as ServerMessage);
    session.ensureClocks(snapshot.tick);

    fake.acceptBatches = false;
    session.advance(moveRight(), performance.now() + 100);
    expect(fake.sentBatches.at(-1)?.frames.length).toBeGreaterThan(0);
    fake.acceptBatches = true;
    session.advance(moveRight(), performance.now() + 116);
    expect(fake.sentBatches.at(-1)?.frames.length).toBeGreaterThan(0);
  });

  it('holds a sub-tick action edge until prediction consumes a tick', async () => {
    const { session, fake } = createSession();
    await session.connect('ROOM', 'YOU');
    const { snapshot, playerId } = bootSnapshot();
    session.handleMessageForTest({ type: 'welcome', playerId, hostId: playerId } as ServerMessage);
    session.handleMessageForTest({
      type: 'match.start', snapshot, localPlayerId: playerId, serverNowMs: 0, tickOriginMs: 0,
    } as ServerMessage);
    session.ensureClocks(snapshot.tick);

    const now = performance.now();
    session.advance({ ...moveRight(), jump: true, fire: true }, now - 100);
    session.advance(moveRight(), now + 20);

    const frames = fake.sentBatches.flatMap((batch) => batch.frames) as Array<{ input: PlayerInput }>;
    expect(frames.some((frame) => frame.input.jump && frame.input.fire)).toBe(true);
  });

  it('does not ratchet prediction clock forward on rapid action transitions', async () => {
    const { session } = createSession();
    await session.connect('ROOM', 'YOU');
    const { snapshot, playerId } = bootSnapshot();
    session.handleMessageForTest({ type: 'welcome', playerId, hostId: playerId } as ServerMessage);
    session.handleMessageForTest({
      type: 'match.start', snapshot, localPlayerId: playerId, serverNowMs: 0, tickOriginMs: 0,
    } as ServerMessage);
    session.ensureClocks(snapshot.tick);

    const now = performance.now();
    session.advance(moveRight(), now);
    const clockTick = session.localPredictionTick;
    for (let transition = 0; transition < 20; transition += 1) {
      session.advance({ ...moveRight(), fire: transition % 2 === 0 }, now);
    }

    expect(session.localPredictionTick).toBeLessThanOrEqual(clockTick + 1);
  });

  it('does not let timing feedback wind up prediction lead', async () => {
    const { session } = createSession();
    await session.connect('ROOM', 'YOU');
    const before = session.inputPredictionMarginMs;
    session.handleMessageForTest({ type: 'inputTiming', intendedTick: 10, timeLeftMs: -40 } as ServerMessage);
    expect(session.inputPredictionMarginMs).toBe(before);
  });

  it('bounds prediction-margin windup during repeated late timing feedback', async () => {
    const { session, fake } = createSession();
    await session.connect('ROOM', 'YOU');
    fake.handlers?.onPong?.(90);

    for (let tick = 1; tick <= 20; tick += 1) {
      session.handleMessageForTest({ type: 'inputTiming', intendedTick: tick, timeLeftMs: -200 } as ServerMessage);
    }

    expect(session.inputPredictionMarginMs).toBeLessThan(90);
  });

  it('ignores stale timing replies after client catches up from a hitch', async () => {
    const { session, fake } = createSession();
    await session.connect('ROOM', 'YOU');
    fake.handlers?.onPong?.(90);
    const { snapshot, playerId } = bootSnapshot();
    session.handleMessageForTest({
      type: 'match.start', snapshot, localPlayerId: playerId, serverNowMs: 0, tickOriginMs: 0,
    } as ServerMessage);
    session.ensureClocks(snapshot.tick);

    const afterHitch = performance.now() + 500;
    for (let frame = 0; frame < 4; frame += 1) session.advance(moveRight(), afterHitch);
    expect(session.localPredictionTick).toBeGreaterThan(10);
    const before = session.inputPredictionMarginMs;
    session.handleMessageForTest({ type: 'inputTiming', intendedTick: 1, timeLeftMs: -200 } as ServerMessage);
    expect(session.inputPredictionMarginMs).toBe(before);
  });

  it('emits match end and auth snapshot', async () => {
    const { session, handlers } = createSession();
    await session.connect('ROOM', 'YOU');
    const { snapshot, playerId } = bootSnapshot();
    session.handleMessageForTest({ type: 'welcome', playerId, hostId: playerId } as ServerMessage);
    session.handleMessageForTest({
      type: 'match.start',
      snapshot,
      localPlayerId: playerId,
      serverNowMs: 0,
      tickOriginMs: 0,
    } as ServerMessage);

    const results = {
      winnerId: playerId,
      durationMs: 12_000,
      standings: [{ id: playerId, name: 'P1', kills: 1, deaths: 0, bestStreak: 1 }],
    };
    session.handleMessageForTest({
      type: 'match.end',
      snapshot,
      results,
    } as ServerMessage);

    expect(handlers.onAuthSnapshot).toHaveBeenCalled();
    expect(handlers.onMatchEnd).toHaveBeenCalledWith(results);
    expect(session.results).toEqual(results);
  });
});
