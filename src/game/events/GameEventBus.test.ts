import type { GameEvent } from '@hookblast/game-core';
import { describe, expect, it, vi } from 'vitest';
import { GameEventBus } from './GameEventBus';

const sample: GameEvent = {
  id: 1,
  tick: 1,
  type: 'jump',
  jumpKind: 'ground',
  playerId: 1,
  position: { x: 0, y: 0 },
};

describe('GameEventBus', () => {
  it('delivers published batches to subscribers', () => {
    const bus = new GameEventBus();
    const listener = vi.fn();
    bus.subscribe(listener);
    bus.publish([sample]);
    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith([sample]);
  });

  it('ignores empty publishes', () => {
    const bus = new GameEventBus();
    const listener = vi.fn();
    bus.subscribe(listener);
    bus.publish([]);
    expect(listener).not.toHaveBeenCalled();
  });

  it('stops delivering after unsubscribe', () => {
    const bus = new GameEventBus();
    const listener = vi.fn();
    const unsubscribe = bus.subscribe(listener);
    unsubscribe();
    bus.publish([sample]);
    expect(listener).not.toHaveBeenCalled();
  });
});
