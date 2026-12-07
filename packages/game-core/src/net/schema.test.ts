import { describe, expect, it } from 'vitest';
import { Simulation } from '../Simulation';
import { HookblastRoomState, roomStateToSnapshot, writeSnapshotToRoomState } from './schema';

describe('HookblastRoomState', () => {
  it('round-trips every durable simulation field without precision loss', () => {
    const simulation = new Simulation({ arenaId: 'hookcrypt', seed: 0xfedcba98, killTarget: 17 });
    simulation.addPlayer({
      id: 7,
      name: 'PLAYER',
      color: 0xabcdef,
      position: { x: 123.4567890123, y: 987.6543210987 },
      spawnIndex: 0,
    });
    const snapshot = simulation.createSnapshot();
    const state = new HookblastRoomState();
    writeSnapshotToRoomState(state, snapshot, {
      phase: 'playing',
      matchEpoch: 4,
      serverNowMs: 1234.5,
      tickOriginMs: 1000,
    });

    expect(roomStateToSnapshot(state)).toEqual(snapshot);
    expect(state.stateRevision).toBe(1);
    expect(state.matchEpoch).toBe(4);
  });

  it('sorts map entities by numeric ID during conversion', () => {
    const simulation = new Simulation({ arenaId: 'skyline', seed: 1 });
    simulation.addPlayer({ id: 10, name: 'TEN', color: 1, position: { x: 0, y: 0 }, spawnIndex: 0 });
    simulation.addPlayer({ id: 2, name: 'TWO', color: 2, position: { x: 1, y: 1 }, spawnIndex: 1 });
    const state = new HookblastRoomState();
    writeSnapshotToRoomState(state, simulation.createSnapshot(), {
      phase: 'playing', matchEpoch: 1, serverNowMs: 0, tickOriginMs: 0,
    });
    expect(roomStateToSnapshot(state).players.map((player) => player.id)).toEqual([2, 10]);
  });
});
