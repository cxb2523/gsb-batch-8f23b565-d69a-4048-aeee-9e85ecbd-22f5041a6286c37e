import type { GameEvent } from '@hookblast/game-core';
import { describe, expect, it } from 'vitest';
import { createCameraShake } from '../viewMath';
import { applyCameraImpulse } from './cameraImpulses';

describe('applyCameraImpulse', () => {
  it('scales explosion trauma by distance to focus', () => {
    const near = applyCameraImpulse(
      createCameraShake(),
      { id: 1, tick: 1, type: 'explosion', ownerId: 2, spawnSequence: 1, position: { x: 0, y: 0 } },
      1,
      { x: 0, y: 0 },
    );
    const far = applyCameraImpulse(
      createCameraShake(),
      { id: 2, tick: 1, type: 'explosion', ownerId: 2, spawnSequence: 2, position: { x: 2000, y: 0 } },
      1,
      { x: 0, y: 0 },
    );
    expect(near.shake.trauma).toBeGreaterThan(far.shake.trauma);
    expect(near.hitmark).toBe(false);
  });

  it('uses stronger death trauma when the focus dies', () => {
    const focusDeath: GameEvent = {
      id: 1,
      tick: 1,
      type: 'death',
      victimId: 1,
      killerId: 2,
      position: { x: 0, y: 0 },
    };
    const otherDeath: GameEvent = { ...focusDeath, id: 2, victimId: 3 };
    expect(applyCameraImpulse(createCameraShake(), focusDeath, 1, { x: 0, y: 0 }).shake.trauma).toBe(0.6);
    expect(applyCameraImpulse(createCameraShake(), otherDeath, 1, { x: 0, y: 0 }).shake.trauma).toBe(0.4);
  });

  it('shakes and hitmarks local hits for the focus player', () => {
    const hit: GameEvent = {
      id: 1,
      tick: 1,
      type: 'hit',
      playerId: 2,
      attackerId: 1,
      damage: 20,
      position: { x: 0, y: 0 },
    };
    const asAttacker = applyCameraImpulse(createCameraShake(), hit, 1, { x: 0, y: 0 });
    expect(asAttacker.shake.trauma).toBe(0);
    expect(asAttacker.hitmark).toBe(true);

    const asVictim = applyCameraImpulse(createCameraShake(), { ...hit, playerId: 1, attackerId: 2 }, 1, { x: 0, y: 0 });
    expect(asVictim.shake.trauma).toBe(0.28);
    expect(asVictim.hitmark).toBe(false);
  });
});
