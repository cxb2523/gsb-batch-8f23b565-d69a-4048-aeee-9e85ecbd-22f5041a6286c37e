import type { GameEvent } from '@hookblast/game-core';
import { randomPlayerEmote, type PlayerEmoteId } from './PlayerEmote';

export interface PlayerEmoteTrigger {
  readonly playerId: number;
  readonly emoteId: PlayerEmoteId;
}

/** Gameplay policy only. Emote catalog and view remain event-agnostic. */
export function automaticPlayerEmoteFor(event: GameEvent, random: () => number = Math.random): PlayerEmoteTrigger | undefined {
  if (event.type !== 'kill' || event.killerId === event.victimId) return undefined;
  return { playerId: event.killerId, emoteId: randomPlayerEmote(random) };
}
