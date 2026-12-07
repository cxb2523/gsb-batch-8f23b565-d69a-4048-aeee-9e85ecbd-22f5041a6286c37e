import { describe, expect, it } from 'vitest';
import { DEFAULT_AVATAR_STYLE, playerAppearance } from '../appearance';
import { TUNING } from '../config';
import { Grenade } from '../entities';
import type { PlayerInput } from '../input';
import { RoomAuthority, type RoomAuthorityTransport } from './RoomAuthority';
import type { EntityId, ServerPayload } from './protocol';

const baseInput = (overrides: Partial<PlayerInput> = {}): PlayerInput => ({
  moveX: 0,
  aimDirection: { x: 1, y: 0 },
  jump: false,
  fire: false,
  hook: false,
  ...overrides,
});

function mockTransport() {
  const sent: Array<{ playerId: EntityId; message: ServerPayload }> = [];
  const broadcast: ServerPayload[] = [];
  let nowMs = 1_000_000;
  const transport: RoomAuthorityTransport = {
    now: () => nowMs,
    send: (playerId, message) => {
      sent.push({ playerId, message });
    },
    broadcast: (message) => {
      broadcast.push(message);
    },
  };
  return {
    transport,
    sent,
    broadcast,
    setNow: (value: number) => {
      nowMs = value;
    },
  };
}

describe('RoomAuthority', () => {
  it('joins players and finalizes welcome + lobby', () => {
    const { transport, sent, broadcast } = mockTransport();
    const room = new RoomAuthority(transport, 'ABCD');
    const a = room.join('Ace', playerAppearance('ace-face'));
    expect(a.ok).toBe(true);
    if (!a.ok) return;
    room.finalizeJoin(a.player);
    expect(sent.some((entry) => entry.message.type === 'welcome')).toBe(true);
    expect(broadcast.some((message) => message.type === 'lobby')).toBe(true);
    expect(room.hostId).toBe(a.player.id);
    expect(a.player.appearance.avatarSeed).toBe('ace-face');

    const b = room.join('Bob');
    expect(b.ok).toBe(true);
    if (!b.ok) return;
    room.finalizeJoin(b.player);
    expect(room.playerCount).toBe(2);
  });

  it('resolves duplicate preferred themes cyclically and reuses freed themes', () => {
    const { transport } = mockTransport();
    const room = new RoomAuthority(transport, 'ABCD');
    const red = playerAppearance('red-face', DEFAULT_AVATAR_STYLE, 'red');
    const first = room.join('First', red);
    const second = room.join('Second', red);
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.player.appearance.themeId).toBe('red');
    expect(first.player.color).toBe(0xe54341);
    expect(second.player.appearance.themeId).toBe('green');
    expect(second.player.color).toBe(0x2cc987);

    room.disconnect(first.player.id);
    const third = room.join('Third', red);
    expect(third.ok).toBe(true);
    if (!third.ok) return;
    expect(third.player.appearance.themeId).toBe('red');
    expect(second.player.appearance.themeId).toBe('green');
  });

  it('starts match and accepts sticky tick inputs', () => {
    const { transport, sent, setNow } = mockTransport();
    const room = new RoomAuthority(transport, 'ABCD');
    const a = room.join('Ace');
    const b = room.join('Bob');
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    room.finalizeJoin(a.player);
    room.finalizeJoin(b.player);

    const started = room.start(a.player.id, 'skyline', 10);
    expect(started.ok).toBe(true);
    expect(room.phase).toBe('countdown');
    expect(sent.filter((entry) => entry.message.type === 'match.start')).toHaveLength(2);

    setNow(1_000_000 + 3000);
    room.wake();
    expect(room.phase).toBe('playing');

    room.handleInput(a.player.id, 0, [{
      intendedTick: 1,
      sequence: 1,
      input: {
        moveX: 1,
        aimDirection: { x: 1, y: 0 },
        jump: false,
        fire: false,
        hook: false,
      },
    }]);
    expect(sent.some((entry) => entry.message.type === 'inputTiming')).toBe(true);

    setNow(1_000_000 + 3000 + 100);
    room.wake();
    expect(room.simulation?.currentTick).toBeGreaterThan(0);
  });

  it('soft-ends match when players drop below 2', () => {
    const { transport, broadcast, setNow } = mockTransport();
    const room = new RoomAuthority(transport, 'ABCD');
    const a = room.join('Ace');
    const b = room.join('Bob');
    if (!a.ok || !b.ok) return;
    room.finalizeJoin(a.player);
    room.finalizeJoin(b.player);
    room.start(a.player.id, 'skyline', 5);
    setNow(1_000_000 + 3000);
    room.wake();
    expect(room.phase).toBe('playing');

    room.disconnect(b.player.id);
    expect(room.phase).toBe('lobby');
    const ended = broadcast.find((message) => message.type === 'match.end');
    expect(ended?.type === 'match.end' && ended.results.durationMs).toBeGreaterThanOrEqual(0);
    expect(broadcast.some((message) => message.type === 'match.end' || message.type === 'lobby')).toBe(true);
  });

  it('caps catch-up and emits one newest 60 Hz state per wake', () => {
    const { transport, broadcast, setNow } = mockTransport();
    const room = new RoomAuthority(transport, 'ABCD');
    const a = room.join('A');
    const b = room.join('B');
    if (!a.ok || !b.ok) return;
    room.finalizeJoin(a.player); room.finalizeJoin(b.player); room.start(a.player.id, 'skyline', 15);
    setNow(1_003_000); room.wake();
    const before = broadcast.filter((message) => message.type === 'state').length;
    setNow(1_003_100);
    const first = room.wake();
    expect(first.catchUpTicks).toBe(4);
    expect(room.simulation?.currentTick).toBe(4);
    expect(broadcast.filter((message) => message.type === 'state').length - before).toBe(1);
    const secondBefore = broadcast.filter((message) => message.type === 'state').length;
    room.wake();
    expect(room.simulation?.currentTick).toBe(6);
    expect(broadcast.filter((message) => message.type === 'state').length - secondBefore).toBe(1);
  });

  it('rebases overload debt without skipping simulation ticks', () => {
    const { transport, setNow } = mockTransport();
    const room = new RoomAuthority(transport, 'ABCD');
    const a = room.join('A'); const b = room.join('B');
    if (!a.ok || !b.ok) return;
    room.finalizeJoin(a.player); room.finalizeJoin(b.player); room.start(a.player.id, 'skyline', 15);
    setNow(1_003_000); room.wake();
    setNow(1_004_000);
    const result = room.wake();
    expect(result.overloadRebased).toBe(true);
    expect(room.simulation?.currentTick).toBe(0);
  });

  it('keeps late action transitions on separate ticks', () => {
    const { transport, setNow } = mockTransport();
    const room = new RoomAuthority(transport, 'ABCD');
    const a = room.join('A'); const b = room.join('B');
    if (!a.ok || !b.ok) return;
    room.finalizeJoin(a.player); room.finalizeJoin(b.player); room.start(a.player.id, 'skyline', 15);
    setNow(1_003_000); room.wake();
    setNow(1_003_017); room.wake();

    const baseInput = {
      moveX: 0,
      aimDirection: { x: 1, y: 0 },
      jump: false,
      hook: false,
    };
    room.handleInput(a.player.id, 0, [
      { intendedTick: 1, sequence: 1, input: { ...baseInput, fire: true } },
      { intendedTick: 1, sequence: 2, input: { ...baseInput, fire: false } },
    ]);
    setNow(1_003_051); room.wake();

    expect(room.simulation?.grenades.some((grenade) => grenade.ownerId === a.player.id)).toBe(true);
  });

  it('coalesces stale movement history to newest input instead of adding packet-delay backlog', () => {
    const { transport, setNow } = mockTransport();
    const room = new RoomAuthority(transport, 'ABCD');
    const a = room.join('A'); const b = room.join('B');
    if (!a.ok || !b.ok) return;
    room.finalizeJoin(a.player); room.finalizeJoin(b.player); room.start(a.player.id, 'skyline', 15);
    setNow(1_003_000); room.wake();
    setNow(1_003_017); room.wake();

    const frames = Array.from({ length: 12 }, (_, index) => ({
      intendedTick: 1,
      sequence: index + 1,
      input: {
        moveX: index === 11 ? -1 : 1,
        aimDirection: { x: 1, y: 0 },
        jump: false,
        fire: false,
        hook: false,
      },
    }));
    room.handleInput(a.player.id, 0, frames);
    setNow(1_003_051); room.wake();

    const player = room.simulation?.createSnapshot().players.find((candidate) => candidate.id === a.player.id);
    expect(player?.input.lastSequence).toBe(12);
    expect(player?.input.moveX).toBe(-1);
  });

  it('fills empty seats with deterministic authoritative bots', () => {
    const { transport, setNow } = mockTransport();
    const room = new RoomAuthority(transport, 'PUBLIC');
    const human = room.join('Human');
    if (!human.ok) return;
    room.finalizeJoin(human.player);

    expect(room.fillWithBots(4)).toBe(3);
    expect(room.humanCount).toBe(1);
    expect(room.botCount).toBe(3);
    expect(room.players.filter((player) => player.isBot)).toHaveLength(3);
    expect(room.start(human.player.id, 'hookcrypt', 15).ok).toBe(true);

    setNow(1_003_000);
    room.wake();
    setNow(1_003_100);
    room.wake();
    const botSnapshots = room.simulation?.createSnapshot().players.filter((player) => player.id !== human.player.id) ?? [];
    expect(botSnapshots).toHaveLength(3);
    expect(botSnapshots.some((player) => player.input.lastSequence > 0)).toBe(true);
  });

  it('atomically replaces lowest-id bot with fresh protected human during active match', () => {
    const { transport, sent, broadcast } = mockTransport();
    const room = new RoomAuthority(transport, 'PUBLIC');
    const host = room.join('HOST');
    if (!host.ok) return;
    room.finalizeJoin(host.player);
    room.fillWithBots(4);
    room.start(host.player.id, 'hookcrypt', 15);
    const replacedBot = room.players.find((player) => player.isBot)!;
    room.simulation!.players.find((player) => player.id === replacedBot.id)!.kills = 8;
    room.simulation!.grenades.push(new Grenade(999, replacedBot.id, { x: 700, y: 700 }, { x: 0, y: 0 }, 1));
    const sentBefore = sent.length;

    const joined = room.joinActive('LATE');
    expect(joined.ok).toBe(true);
    if (!joined.ok) return;
    expect(joined.outcome).toBe('bot-replaced');
    expect(joined.replacedBotId).toBe(replacedBot.id);
    room.finalizeActiveJoin(joined.player);

    const late = room.simulation!.players.find((player) => player.id === joined.player.id)!;
    expect(room.humanCount).toBe(2);
    expect(room.botCount).toBe(2);
    expect(room.simulation!.players.some((player) => player.id === replacedBot.id)).toBe(false);
    expect(room.simulation!.grenades.some((grenade) => grenade.ownerId === replacedBot.id)).toBe(false);
    expect(late.kills).toBe(0);
    expect(late.deaths).toBe(0);
    expect(late.invulnerability).toBe(TUNING.combat.spawnProtection);
    expect(sent.slice(sentBefore).filter((entry) => entry.message.type === 'match.start')).toEqual([
      expect.objectContaining({ playerId: joined.player.id }),
    ]);
    expect(broadcast.at(-1)?.type).toBe('state');
  });

  it('fills active vacant seats and reports full rooms without mutating match', () => {
    const { transport } = mockTransport();
    const room = new RoomAuthority(transport, 'PUBLIC');
    const players = ['A', 'B', 'C', 'D'].map((name) => room.join(name));
    if (players.some((player) => !player.ok)) return;
    const joined = players.map((player) => player.ok ? player.player : undefined);
    room.start(joined[0]!.id, 'skyline', 15);
    room.disconnect(joined[3]!.id);

    const vacant = room.joinActive('E');
    expect(vacant.ok && vacant.outcome).toBe('vacant-seat-filled');
    expect(room.humanCount).toBe(4);
    const full = room.joinActive('F');
    expect(full).toEqual({ ok: false, outcome: 'full', error: 'Room is full' });
    expect(room.humanCount).toBe(4);
  });

  it('gives a mid-match joiner a fresh input session and rejects superseded frames', () => {
    const { transport, setNow } = mockTransport();
    const room = new RoomAuthority(transport, 'PUBLIC');
    const host = room.join('HOST');
    if (!host.ok) return;
    room.finalizeJoin(host.player);
    room.fillWithBots(4);
    room.start(host.player.id, 'hookcrypt', 15);
    setNow(1_003_000);
    room.wake();
    setNow(1_003_034);
    room.wake();

    // The replaced bot had accumulated input state and a sequence history.
    const bot = room.players.find((player) => player.isBot)!;
    const botSim = room.simulation!.players.find((player) => player.id === bot.id)!;
    room.handleInput(bot.id, 0, [{ intendedTick: 1, sequence: 40, input: baseInput({ moveX: 1, hook: true }) }]);
    setNow(1_003_051);
    room.wake();

    const joined = room.joinActive('LATE');
    expect(joined.ok).toBe(true);
    if (!joined.ok) return;
    const late = room.simulation!.players.find((player) => player.id === joined.player.id)!;
    const state = room.simulation!.createSnapshot().players.find((player) => player.id === joined.player.id)!.input;
    expect(state.lastSequence).toBe(0);
    expect(state.moveX).toBe(0);
    expect(state.hook).toBe(false);
    expect(state.jump).toBe(false);
    expect(late.hook).toBeUndefined();
    expect(room.simulation!.inputSessionFor(joined.player.id)).toBeGreaterThan(0);

    // A frame from the replaced bot's session cannot drive the new player.
    room.handleInput(joined.player.id, 0, [{
      intendedTick: room.simulation!.currentTick + 1,
      sequence: 41,
      session: 1,
      input: baseInput({ moveX: -1, hook: true, fire: true }),
    }]);
    setNow(1_003_068);
    room.wake();
    const after = room.simulation!.createSnapshot().players.find((player) => player.id === joined.player.id)!;
    expect(after.input.lastSequence).toBe(0);
    expect(after.input.hook).toBe(false);
    expect(late.velocity.x).toBe(0);
    expect(late.kills).toBe(0);
    void botSim;
  });

  it('clears pending input when a player is removed and never reuses held state', () => {
    const { transport, setNow } = mockTransport();
    const room = new RoomAuthority(transport, 'PUBLIC');
    const host = room.join('HOST');
    if (!host.ok) return;
    room.finalizeJoin(host.player);
    const peer = room.join('PEER');
    if (!peer.ok) return;
    room.finalizeJoin(peer.player);
    room.start(host.player.id, 'skyline', 15);
    setNow(1_003_000);
    room.wake();
    setNow(1_003_017);
    room.wake();

    room.handleInput(peer.player.id, 0, [
      { intendedTick: room.simulation!.currentTick + 1, sequence: 1, input: baseInput({ moveX: 1, hook: true }) },
      { intendedTick: room.simulation!.currentTick + 2, sequence: 2, input: baseInput({ moveX: 1, hook: true }) },
    ]);
    room.disconnect(peer.player.id);
    // Soft-end resets to lobby under 2 players; restore an active match instead.
    expect(room.phase).toBe('lobby');
    // Any lingering frames for the departed player must not survive into a
    // newly added player with the same id.
    const rejoin = room.join('PEER');
    if (!rejoin.ok) return;
    expect(rejoin.player.id).not.toBe(peer.player.id);
    expect(room.inputs.has(peer.player.id)).toBe(false);
  });

  it('releasePlayerInput clears held controls without consuming a sequence', () => {
    const { transport, setNow } = mockTransport();
    const room = new RoomAuthority(transport, 'ABCD');
    const a = room.join('A');
    const b = room.join('B');
    if (!a.ok || !b.ok) return;
    room.finalizeJoin(a.player);
    room.finalizeJoin(b.player);
    room.start(a.player.id, 'skyline', 15);
    setNow(1_003_000);
    room.wake();
    setNow(1_003_017);
    room.wake();

    room.handleInput(a.player.id, 0, [{ intendedTick: room.simulation!.currentTick + 1, sequence: 1, input: baseInput({ moveX: 1, hook: true }) }]);
    setNow(1_003_034);
    room.wake();
    const player = room.simulation!.players.find((entry) => entry.id === a.player.id)!;
    expect(player.hook).toBeDefined();

    const velocityAfterRelease = player.velocity.x;
    room.releasePlayerInput(a.player.id);
    const released = room.simulation!.createSnapshot().players.find((entry) => entry.id === a.player.id)!;
    expect(released.input.hook).toBe(false);
    expect(released.input.moveX).toBe(0);
    expect(released.input.jump).toBe(false);
    // The sequence high-water mark is preserved for the next session check.
    expect(released.input.lastSequence).toBe(1);
    expect(room.inputs.get(a.player.id)?.size ?? 0).toBe(0);

    setNow(1_003_051);
    room.wake();
    const later = room.simulation!.createSnapshot().players.find((entry) => entry.id === a.player.id)!;
    expect(later.input.hook).toBe(false);
    expect(player.hook).toBeUndefined();
    // Held moveX no longer accelerates the body (no air control applied).
    expect(player.velocity.x).toBeLessThanOrEqual(velocityAfterRelease);
  });

  it('reconnect starts a new session, clears held input, and drops pre-drop frames', () => {
    const { transport, setNow } = mockTransport();
    const room = new RoomAuthority(transport, 'ABCD');
    const a = room.join('A');
    const b = room.join('B');
    if (!a.ok || !b.ok) return;
    room.finalizeJoin(a.player);
    room.finalizeJoin(b.player);
    room.start(a.player.id, 'skyline', 15);
    setNow(1_003_000);
    room.wake();
    setNow(1_003_017);
    room.wake();

    const tick = room.simulation!.currentTick;
    room.handleInput(a.player.id, 0, [{ intendedTick: tick + 1, sequence: 1, input: baseInput({ moveX: 1, hook: true, jump: true }) }]);
    setNow(1_003_034);
    room.wake();
    const player = room.simulation!.players.find((entry) => entry.id === a.player.id)!;
    expect(player.hook).toBeDefined();
    const oldSession = room.simulation!.inputSessionFor(a.player.id);
    const oldSequence = room.simulation!.createSnapshot().players.find((entry) => entry.id === a.player.id)!.input.lastSequence;

    const resumed = room.reconnect(a.player.id);
    expect(resumed.accepted).toBe(true);
    expect(resumed.session).toBeGreaterThan(oldSession);

    // Late frames from before the drop are rejected outright.
    room.handleInput(a.player.id, 0, [{
      intendedTick: room.simulation!.currentTick + 1,
      sequence: oldSequence + 30,
      session: oldSession,
      input: baseInput({ moveX: -1, hook: true, fire: true }),
    }]);
    expect(room.inputs.get(a.player.id)?.size).toBe(0);

    setNow(1_003_051);
    room.wake();
    const snapshot = room.simulation!.createSnapshot().players.find((entry) => entry.id === a.player.id)!;
    expect(snapshot.input.lastSequence).toBe(oldSequence);
    expect(snapshot.input.hook).toBe(false);
    expect(snapshot.input.moveX).toBe(0);

    // Frames from the resumed session are accepted and drive the body.
    room.handleInput(a.player.id, 0, [{
      intendedTick: room.simulation!.currentTick + 1,
      sequence: oldSequence + 31,
      session: resumed.session,
      input: baseInput({ moveX: 1 }),
    }]);
    setNow(1_003_068);
    room.wake();
    const advanced = room.simulation!.createSnapshot().players.find((entry) => entry.id === a.player.id)!;
    expect(advanced.input.lastSequence).toBe(oldSequence + 31);
    expect(advanced.input.moveX).toBe(1);
  });
});
