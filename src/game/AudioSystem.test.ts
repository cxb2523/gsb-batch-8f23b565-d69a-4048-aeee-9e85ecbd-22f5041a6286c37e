import type { GameEvent } from '@hookblast/game-core';
import { describe, expect, it, vi } from 'vitest';
import { AudioSystem, AUDIO_CUES, calculateSpatialMix, resolveAudioCue } from './AudioSystem';
import { GameEventBus } from './events/GameEventBus';

describe('audio routing', () => {
  it('keeps high-frequency grenade and hook cues short and unlayered', () => {
    expect(AUDIO_CUES.explosion.samples).toHaveLength(1);
    expect(AUDIO_CUES.explosion.synth).toBeUndefined();
    expect(AUDIO_CUES.launcherFire.synth).toBeUndefined();
    expect(AUDIO_CUES.hookRelease.samples).toHaveLength(0);
    expect(resolveAudioCue({ id: 1, tick: 1, type: 'hookLaunch', playerId: 1, position: { x: 0, y: 0 } }, 1)).toBeUndefined();
    expect(AUDIO_CUES.death.samples[0].files).toHaveLength(4);
    expect(AUDIO_CUES.playerDeath.samples[0].files).toHaveLength(4);
    expect(resolveAudioCue({ id: 2, tick: 1, type: 'shieldHit', playerId: 1, attackerId: 2, position: { x: 0, y: 0 } }, 1)).toBeUndefined();
  });

  it('uses normal hit sounds for local damage and hit confirmation', () => {
    const localHit: GameEvent = { id: 1, tick: 1, type: 'hit', playerId: 1, attackerId: 2, damage: 20, position: { x: 0, y: 0 } };
    const confirmedHit: GameEvent = { id: 2, tick: 1, type: 'hit', playerId: 2, attackerId: 1, damage: 20, position: { x: 0, y: 0 } };
    expect(resolveAudioCue(localHit, 1)).toBe('hit');
    expect(resolveAudioCue(confirmedHit, 1)).toBe('hitConfirm');
    expect(AUDIO_CUES.hit.samples[0].files).toEqual(AUDIO_CUES.hitConfirm.samples[0].files);
  });

  it('uses foot foley for ground jumps and double-jump foley only in air', () => {
    const groundJump: GameEvent = { id: 1, tick: 1, type: 'jump', jumpKind: 'ground', playerId: 1, position: { x: 0, y: 0 } };
    const airJump: GameEvent = { id: 2, tick: 1, type: 'jump', jumpKind: 'air', playerId: 1, position: { x: 0, y: 0 } };
    expect(resolveAudioCue(groundJump, 1)).toBe('groundJump');
    expect(resolveAudioCue(airJump, 1)).toBe('airJump');
    expect(AUDIO_CUES.groundJump.samples[0].files).toHaveLength(4);
    expect(AUDIO_CUES.airJump.samples[0].files).toHaveLength(3);
  });

  it('gives kill confirmation only to its owner and keeps streak events silent', () => {
    const kill: GameEvent = { id: 1, tick: 1, type: 'kill', victimId: 2, killerId: 1, position: { x: 0, y: 0 } };
    const streak: GameEvent = { id: 2, tick: 1, type: 'streak', playerId: 1, position: { x: 0, y: 0 } };
    expect(resolveAudioCue(kill, 1, true)).toBe('kill');
    expect(resolveAudioCue(kill, 1)).toBeUndefined();
    expect(resolveAudioCue(kill, 2)).toBeUndefined();
    expect(resolveAudioCue(streak, 1)).toBeUndefined();
    expect(resolveAudioCue(streak, 2)).toBeUndefined();
  });

  it('plays death sound only for falling, not player or bot combat deaths', () => {
    const combatDeath: GameEvent = {
      id: 1, tick: 1, type: 'death', victimId: 2, killerId: 1, position: { x: 0, y: 0 },
    };
    const fallDeath: GameEvent = {
      id: 2, tick: 1, type: 'death', victimId: 2, killerId: undefined, position: { x: 0, y: 2_000 },
    };
    expect(resolveAudioCue(combatDeath, 2)).toBeUndefined();
    expect(resolveAudioCue(combatDeath, 3)).toBeUndefined();
    expect(resolveAudioCue(fallDeath, 2)).toBe('playerDeath');
    expect(resolveAudioCue(fallDeath, 3)).toBe('death');
  });
});

describe('AudioSystem.bindEvents', () => {
  it('plays published game events through the bus', () => {
    const audio = new AudioSystem();
    const play = vi.spyOn(audio, 'play').mockImplementation(() => undefined);
    const bus = new GameEventBus();
    audio.bindEvents(bus);
    const event: GameEvent = {
      id: 1,
      tick: 1,
      type: 'fire',
      playerId: 1,
      position: { x: 0, y: 0 },
    };
    bus.publish([event]);
    expect(play).toHaveBeenCalledWith(event);
  });
});

describe('spatial audio', () => {
  it('centers nearby sounds at full gain', () => {
    expect(calculateSpatialMix({ x: 20, y: 0 }, { x: 0, y: 0 })).toEqual({ pan: 20 / 650, gain: 1 });
  });

  it('pans and attenuates distant sounds with hard bounds', () => {
    const right = calculateSpatialMix({ x: 2_000, y: 0 }, { x: 0, y: 0 });
    expect(right.pan).toBe(1);
    expect(right.gain).toBe(0);
    expect(calculateSpatialMix({ x: -2_000, y: 0 }, { x: 0, y: 0 }).pan).toBe(-1);
  });
});
