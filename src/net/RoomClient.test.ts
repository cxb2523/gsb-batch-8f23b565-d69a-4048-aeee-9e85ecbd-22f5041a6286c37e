import { describe, expect, it, vi } from 'vitest';
import type { GameEvent, PlayerInput, ServerMessage } from '@hookblast/game-core';
import { RoomClient } from './RoomClient';

type RoomClientInternals = {
  epoch: number;
  lastEventId: number;
  pendingEvents: GameEvent[];
  pendingActions: unknown[];
  previousWireButtons: { jump: boolean; fire: boolean; hook: boolean };
  resetMatchCursor(eventEpoch: number, nextEventId: number): void;
  acceptEvents(
    batch: { epoch: number; fromEventId: number; toEventId: number; events: GameEvent[] },
    handlers: { onMessage: (message: ServerMessage) => void },
  ): void;
  room: {
    connection: { isOpen: boolean };
    send: ReturnType<typeof vi.fn>;
    state?: { stateRevision: number; matchEpoch: number };
  } | null;
};

function internals(client: RoomClient): RoomClientInternals {
  return client as unknown as RoomClientInternals;
}

function fireEvent(id: number, tick = id): GameEvent {
  return {
    id,
    tick,
    type: 'fire',
    playerId: 2,
    position: { x: 0, y: 0 },
    sourceActionSequence: id,
  };
}

describe('RoomClient input transport', () => {
  it('sends gameplay input over the reliable WebSocket path', () => {
    const send = vi.fn();
    const client = new RoomClient();
    internals(client).room = {
      connection: { isOpen: true },
      send,
    };
    internals(client).epoch = 7;

    const input: PlayerInput = {
      moveX: 1,
      aimDirection: { x: 1, y: 0 },
      aimDistance: 500,
      jump: false,
      fire: true,
      hook: false,
    };

    expect(client.sendInputBatch(12, [{ intendedTick: 15, sequence: 3, input }])).toBe(true);
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith('input', expect.objectContaining({
      epoch: 7,
      ackTick: 12,
      sample: { sequence: 3, targetTick: 15, input },
    }));
  });
});

describe('RoomClient rematch event cursor', () => {
  it('resets event cursor and wire buttons on match.start cursor reset', () => {
    const client = new RoomClient();
    const state = internals(client);
    state.epoch = 1;
    state.lastEventId = 847;
    state.pendingEvents = [fireEvent(847)];
    state.pendingActions = [{ actionId: 1 }];
    state.previousWireButtons = { jump: true, fire: true, hook: true };

    state.resetMatchCursor(2, 1);

    expect(state.epoch).toBe(2);
    expect(state.lastEventId).toBe(0);
    expect(state.pendingEvents).toEqual([]);
    expect(state.pendingActions).toEqual([]);
    expect(state.previousWireButtons).toEqual({ jump: false, fire: false, hook: false });
  });

  it('accepts low event ids after rematch instead of treating them as stale', () => {
    const client = new RoomClient();
    const state = internals(client);
    state.lastEventId = 847;
    state.pendingEvents = [];
    state.room = null;

    state.resetMatchCursor(2, 1);

    const handlers = { onMessage: vi.fn() };
    state.acceptEvents({
      epoch: 2,
      fromEventId: 1,
      toEventId: 2,
      events: [fireEvent(1), fireEvent(2)],
    }, handlers);

    expect(state.lastEventId).toBe(2);
    expect(state.pendingEvents.map((event) => event.id)).toEqual([1, 2]);
  });

  it('ignores stale-epoch batches and adopts a newer epoch cursor', () => {
    const client = new RoomClient();
    const state = internals(client);
    state.epoch = 2;
    state.lastEventId = 5;
    state.pendingEvents = [fireEvent(5)];
    state.room = null;
    const handlers = { onMessage: vi.fn() };

    state.acceptEvents({
      epoch: 1,
      fromEventId: 900,
      toEventId: 901,
      events: [fireEvent(900), fireEvent(901)],
    }, handlers);
    expect(state.lastEventId).toBe(5);
    expect(state.pendingEvents.map((event) => event.id)).toEqual([5]);

    state.acceptEvents({
      epoch: 3,
      fromEventId: 1,
      toEventId: 1,
      events: [fireEvent(1)],
    }, handlers);
    expect(state.epoch).toBe(3);
    expect(state.lastEventId).toBe(1);
    expect(state.pendingEvents.map((event) => event.id)).toEqual([1]);
  });
});
