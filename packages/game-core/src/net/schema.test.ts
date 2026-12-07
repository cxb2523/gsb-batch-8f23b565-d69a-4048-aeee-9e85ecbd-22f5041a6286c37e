import { describe, expect, it } from 'vitest';
import { framesFromInputs } from '../input';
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

  it('round-trips input sessions and retired sequence floors', () => {
    const simulation = new Simulation({ arenaId: 'foundry', seed: 3 });
    simulation.addPlayer({ id: 1, name: 'A', color: 1, position: { x: 700, y: 800 } });
    simulation.addPlayer({ id: 2, name: 'B', color: 2, position: { x: 760, y: 800 } });
    simulation.step(framesFromInputs([[1, { moveX: 1, aimDirection: { x: 1, y: 0 }, jump: false, fire: false, hook: false }]], 1, 12));
    simulation.removePlayer(1);

    const snapshot = simulation.createSnapshot();
    const state = new HookblastRoomState();
    writeSnapshotToRoomState(state, snapshot, {
      phase: 'playing', matchEpoch: 2, serverNowMs: 0, tickOriginMs: 0,
    });

    const roundTripped = roomStateToSnapshot(state);
    expect(roundTripped.players.map((player) => [player.id, player.input.session, player.input.lastSequence])).toEqual(
      snapshot.players.map((player) => [player.id, player.input.session, player.input.lastSequence]),
    );
    expect(roundTripped.inputSequenceFloors).toEqual([{ playerId: 1, sequence: 12 }]);
    expect(roundTripped.nextInputSession).toBe(snapshot.nextInputSession);
    expect(state.inputFloors.get('1')?.sequence).toBe(12);

    const restored = Simulation.fromSnapshot(roundTripped);
    restored.addPlayer({ id: 1, name: 'A', color: 1, position: { x: 800, y: 800 } });
    const reSeat = restored.createSnapshot().players.find((player) => player.id === 1)!;
    expect(reSeat.input.lastSequence).toBe(12);
    const stale = restored.step([{
      playerId: 1,
      sequence: 13,
      targetTick: 1,
      session: 1,
      input: { moveX: 1, aimDirection: { x: 1, y: 0 }, jump: false, fire: true, hook: true },
    }]);
    expect(stale.events.some((event) => event.type === 'fire')).toBe(false);
    expect(restored.players.find((player) => player.id === 1)!.hook).toBeUndefined();
  });
});
