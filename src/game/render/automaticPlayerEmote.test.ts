import type { GameEvent } from '@hookblast/game-core';
import { describe, expect, it } from 'vitest';
import { automaticPlayerEmoteFor } from './automaticPlayerEmote';

const kill: GameEvent = {
  id: 1,
  tick: 10,
  type: 'kill',
  killerId: 7,
  victimId: 9,
  position: { x: 100, y: 200 },
};

describe('automatic player emotes', () => {
  it('maps kill confirmation to a random emote for killer', () => {
    expect(automaticPlayerEmoteFor(kill, () => 0)).toEqual({ playerId: 7, emoteId: 'happy' });
    expect(automaticPlayerEmoteFor(kill, () => 0.99)).toEqual({ playerId: 7, emoteId: 'laugh' });
  });

  it('does not celebrate a self-kill', () => {
    expect(automaticPlayerEmoteFor({ ...kill, victimId: 7 })).toBeUndefined();
  });
});
