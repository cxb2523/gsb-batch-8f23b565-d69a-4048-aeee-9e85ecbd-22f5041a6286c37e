import type { GameEvent } from '@hookblast/game-core';

export type GameEventListener = (events: readonly GameEvent[]) => void;

export class GameEventBus {
  private readonly listeners = new Set<GameEventListener>();

  subscribe(listener: GameEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  publish(events: readonly GameEvent[]): void {
    if (events.length === 0) return;
    for (const listener of this.listeners) {
      listener(events);
    }
  }
}
