import { EMPTY_INPUT, HookblastRoomState, RoomAuthority, type PlayerInput } from '@hookblast/game-core';
import { Server } from 'colyseus';
import { boot, type ColyseusTestServer } from '@colyseus/testing';
import { WebSocketTransport } from '@colyseus/ws-transport';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MatchRoom } from './MatchRoom';

describe('Colyseus MatchRoom', () => {
  let testServer: ColyseusTestServer;

  beforeAll(async () => {
    const server = new Server({ transport: new WebSocketTransport() });
    server.define('hookblast', MatchRoom).filterBy(['kind']).sortBy({ clients: -1 });
    testServer = await boot(server, 2577);
  });

  afterAll(async () => {
    await testServer.shutdown();
  });

  it('creates server-owned four-character room and syncs lobby Schema', async () => {
    const first = await testServer.sdk.create<HookblastRoomState>('hookblast', { name: 'ONE' }, HookblastRoomState);
    expect(first.roomId).toMatch(/^[A-Z0-9]{4}$/);
    const serverRoom = testServer.getRoomById<MatchRoom>(first.roomId);
    expect(serverRoom.state.phase).toBe('lobby');
    expect([...serverRoom.state.players.values()].map((player) => player.name)).toContain('ONE');

    const second = await testServer.sdk.joinById<HookblastRoomState>(first.roomId, { name: 'TWO' }, HookblastRoomState);
    expect(serverRoom.state.players.size).toBe(2);
    expect(second.roomId).toBe(first.roomId);
    await first.leave(true);
    await second.leave(true);
  });

  it('rejects malformed start payload through Zod validation', async () => {
    const room = await testServer.sdk.create<HookblastRoomState>('hookblast', { name: 'ONE' }, HookblastRoomState);
    room.reconnection.enabled = false;
    room.send('start', { arenaId: 'bad-map', killTarget: 999 });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(testServer.getRoomById<MatchRoom>(room.roomId).state.phase).toBe('lobby');
  });

  it('keeps private rooms out of Quick Play and prefers fuller public rooms', async () => {
    const privateRoom = await testServer.sdk.create<HookblastRoomState>('hookblast', { kind: 'private', name: 'PRIVATE' }, HookblastRoomState);
    const publicA = await testServer.sdk.create<HookblastRoomState>('hookblast', { kind: 'public', name: 'A1' }, HookblastRoomState);
    const publicB = await testServer.sdk.create<HookblastRoomState>('hookblast', { kind: 'public', name: 'B1' }, HookblastRoomState);
    const publicA2 = await testServer.sdk.joinById<HookblastRoomState>(publicA.roomId, { name: 'A2' }, HookblastRoomState);
    const matched = await testServer.sdk.joinOrCreate<HookblastRoomState>('hookblast', { kind: 'public', name: 'MATCHED' }, HookblastRoomState);

    expect(matched.roomId).toBe(publicA.roomId);
    expect(matched.roomId).not.toBe(privateRoom.roomId);
    expect(matched.roomId).not.toBe(publicB.roomId);

    await Promise.all([privateRoom.leave(true), publicA.leave(true), publicA2.leave(true), publicB.leave(true), matched.leave(true)]);
  });

  it('starts full public rooms immediately and overflows into another room', async () => {
    const players = [];
    for (let index = 0; index < 4; index += 1) {
      players.push(await testServer.sdk.joinOrCreate<HookblastRoomState>('hookblast', { kind: 'public', name: `P${index}` }, HookblastRoomState));
    }
    const firstRoomId = players[0]!.roomId;
    expect(players.every((player) => player.roomId === firstRoomId)).toBe(true);
    expect(testServer.getRoomById<MatchRoom>(firstRoomId).state.phase).toBe('countdown');

    const overflow = await testServer.sdk.joinOrCreate<HookblastRoomState>('hookblast', { kind: 'public', name: 'P4' }, HookblastRoomState);
    expect(overflow.roomId).not.toBe(firstRoomId);
    await Promise.all([...players.map((player) => player.leave(true)), overflow.leave(true)]);
  });

  it('fills a timed-out public room with bots', async () => {
    const client = await testServer.sdk.joinOrCreate<HookblastRoomState>('hookblast', { kind: 'public', name: 'SOLO' }, HookblastRoomState);
    const room = testServer.getRoomById<MatchRoom>(client.roomId);
    const internals = room as unknown as {
      publicStartsAtMs: number;
      tickPublicLifecycle(now: number): void;
      authority: RoomAuthority;
    };
    internals.publicStartsAtMs = 1;
    internals.tickPublicLifecycle(performance.now());

    expect(internals.authority.phase).toBe('countdown');
    expect(internals.authority.humanCount).toBe(1);
    expect(internals.authority.botCount).toBe(3);
    expect([...room.state.players.values()].filter((player) => player.isBot)).toHaveLength(3);
    await client.leave(true);
  });

  it('keeps active public room matchable and replaces bots with concurrent Quick Play joins', async () => {
    const host = await testServer.sdk.create<HookblastRoomState>('hookblast', { kind: 'public', name: 'HOST' }, HookblastRoomState);
    const room = testServer.getRoomById<MatchRoom>(host.roomId);
    const internals = room as unknown as {
      publicStartsAtMs: number;
      tickPublicLifecycle(now: number): void;
      authority: RoomAuthority;
    };
    internals.publicStartsAtMs = 1;
    internals.tickPublicLifecycle(performance.now());
    expect(internals.authority.botCount).toBe(3);
    expect(room.locked).toBe(false);

    const late = await Promise.all(['LATE1', 'LATE2', 'LATE3'].map((name) => (
      testServer.sdk.joinOrCreate<HookblastRoomState>('hookblast', { kind: 'public', name }, HookblastRoomState)
    )));
    expect(late.every((client) => client.roomId === host.roomId)).toBe(true);
    expect(internals.authority.humanCount).toBe(4);
    expect(internals.authority.botCount).toBe(0);
    const latePlayers = internals.authority.simulation!.players.filter((player) => player.id !== host.state.players.get('1')?.id);
    expect(latePlayers).toHaveLength(3);
    expect(latePlayers.every((player) => player.kills === 0 && player.deaths === 0 && player.invulnerability > 0)).toBe(true);

    const overflow = await testServer.sdk.joinOrCreate<HookblastRoomState>('hookblast', { kind: 'public', name: 'OVERFLOW' }, HookblastRoomState);
    expect(overflow.roomId).not.toBe(host.roomId);
    await late[2]!.leave(true);
    const vacantReplacement = await testServer.sdk.joinOrCreate<HookblastRoomState>('hookblast', { kind: 'public', name: 'VACANT' }, HookblastRoomState);
    expect(vacantReplacement.roomId).toBe(host.roomId);
    expect(internals.authority.humanCount).toBe(4);
    expect(internals.authority.botCount).toBe(0);
    await Promise.all([
      host.leave(true),
      late[0]!.leave(true),
      late[1]!.leave(true),
      vacantReplacement.leave(true),
      overflow.leave(true),
    ]);
  });

  it('keeps active private rooms closed to late joins', async () => {
    const host = await testServer.sdk.create<HookblastRoomState>('hookblast', { kind: 'private', name: 'HOST' }, HookblastRoomState);
    const peer = await testServer.sdk.joinById<HookblastRoomState>(host.roomId, { name: 'PEER' }, HookblastRoomState);
    host.send('start', { arenaId: 'hookcrypt', killTarget: 15 });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(testServer.getRoomById<MatchRoom>(host.roomId).state.phase).toBe('countdown');
    await expect(testServer.sdk.joinById<HookblastRoomState>(host.roomId, { name: 'LATE' }, HookblastRoomState)).rejects.toThrow();
    await Promise.all([host.leave(true), peer.leave(true)]);
  });

  it('clears action cursors when a new match epoch starts', async () => {
    const host = await testServer.sdk.create<HookblastRoomState>('hookblast', { kind: 'private', name: 'HOST' }, HookblastRoomState);
    const peer = await testServer.sdk.joinById<HookblastRoomState>(host.roomId, { name: 'PEER' }, HookblastRoomState);
    host.send('start', { arenaId: 'hookcrypt', killTarget: 15 });
    await new Promise((resolve) => setTimeout(resolve, 30));

    const room = testServer.getRoomById<MatchRoom>(host.roomId);
    const internals = room as unknown as {
      lastActionId: Map<number, number>;
      wireInput: Map<number, PlayerInput>;
      authority: RoomAuthority;
    };
    const hostId = internals.authority.players.find((player) => !player.isBot)!.id;
    internals.lastActionId.set(hostId, 999);
    internals.wireInput.set(hostId, { ...EMPTY_INPUT, fire: true, aimDirection: { x: 1, y: 0 } });

    internals.authority.cancelMatch('rematch-test');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(internals.authority.phase).toBe('lobby');

    host.send('start', { arenaId: 'hookcrypt', killTarget: 15 });
    await new Promise((resolve) => setTimeout(resolve, 30));

    expect(internals.authority.phase).toBe('countdown');
    expect(internals.lastActionId.size).toBe(0);
    expect(internals.wireInput.get(hostId)).toEqual({
      ...EMPTY_INPUT,
      aimDirection: { ...EMPTY_INPUT.aimDirection },
    });
    await Promise.all([host.leave(true), peer.leave(true)]);
  });

  it('releases held input on drop and reconnects with a fresh session', async () => {
    const host = await testServer.sdk.create<HookblastRoomState>('hookblast', { kind: 'private', name: 'HOST' }, HookblastRoomState);
    const peer = await testServer.sdk.joinById<HookblastRoomState>(host.roomId, { name: 'PEER' }, HookblastRoomState);
    host.send('start', { arenaId: 'skyline', killTarget: 15 });
    await new Promise((resolve) => setTimeout(resolve, 30));

    const room = testServer.getRoomById<MatchRoom>(host.roomId);
    const internals = room as unknown as {
      authority: RoomAuthority;
      onDrop(client: unknown): void;
      onReconnect(client: unknown): void;
      onLeave(client: unknown): void;
      clients: unknown[];
    };
    internals.authority.phase = 'playing';
    internals.authority.tickOriginMs = 1_000_000;
    const peerId = internals.authority.players.find((player) => player.name === 'PEER')!.id;
    const simulation = internals.authority.simulation!;
    expect(simulation.inputSessionFor(peerId)).toBeGreaterThan(0);

    const client = { userData: { playerId: peerId }, allowReconnection: () => Promise.resolve(), send: () => {} };
    internals.onDrop(client);
    const dropped = simulation.inputStateFor(peerId)!;
    expect(dropped.hook).toBe(false);
    expect(dropped.moveX).toBe(0);
    expect(dropped.jump).toBe(false);
    expect(internals.authority.inputs.get(peerId)?.size ?? 0).toBe(0);
    const sessionBefore = simulation.inputSessionFor(peerId);

    internals.onReconnect(client);
    expect(simulation.inputSessionFor(peerId)).toBeGreaterThan(sessionBefore);
    expect(simulation.inputStateFor(peerId)!.hook).toBe(false);
    expect(internals.authority.inputs.get(peerId)?.size ?? 0).toBe(0);

    // A late frame from before the reconnect is dropped even though its
    // sequence is ahead of anything the new session has seen.
    const tick = simulation.currentTick;
    internals.authority.handleInput(peerId, 0, [{
      intendedTick: tick + 2,
      sequence: dropped.lastSequence + 10,
      session: sessionBefore,
      input: { moveX: 1, aimDirection: { x: 1, y: 0 }, jump: false, fire: true, hook: true },
    }]);
    expect(internals.authority.inputs.get(peerId)?.size ?? 0).toBe(0);
    expect(simulation.inputStateFor(peerId)!.lastSequence).toBe(dropped.lastSequence);

    await Promise.all([host.leave(true), peer.leave(true)]);
  });

  it('preselects the next public arena during intermission', async () => {
    const client = await testServer.sdk.joinOrCreate<HookblastRoomState>('hookblast', { kind: 'public', name: 'SOLO' }, HookblastRoomState);
    const room = testServer.getRoomById<MatchRoom>(client.roomId);
    const internals = room as unknown as {
      publicStartsAtMs: number;
      nextPublicArena: string | null;
      lastPublicArena: string | null;
      beginPublicIntermission(): void;
      tickPublicLifecycle(now: number): void;
      authority: RoomAuthority;
    };
    internals.publicStartsAtMs = 1;
    internals.tickPublicLifecycle(performance.now());
    expect(internals.authority.phase).toBe('countdown');
    const finishedArena = internals.authority.settings.arenaId;
    internals.lastPublicArena = finishedArena;

    internals.beginPublicIntermission();
    expect(internals.nextPublicArena).toBeTruthy();
    expect(internals.nextPublicArena).not.toBe(finishedArena);
    expect(internals.authority.settings.arenaId).toBe(internals.nextPublicArena);
    expect(internals.lastPublicArena).toBe(internals.nextPublicArena);
    await client.leave(true);
  });
});
