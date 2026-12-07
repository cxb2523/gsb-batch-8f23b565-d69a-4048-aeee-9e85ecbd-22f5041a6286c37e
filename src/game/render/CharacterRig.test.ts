/** @vitest-environment happy-dom */
import { describe, expect, it, vi } from 'vitest';
import { Container, Sprite, Texture } from 'pixi.js';
import { PHYSICS_TUNING, playerAppearance, Simulation } from '@hookblast/game-core';
import type { AvatarTextureProvider } from '../avatar';
import type { LimbArtTextures } from '../../assets/limbs/limb-assets';
import { jumpFeetColorFor } from './equipmentColors';
import { CharacterRig } from './CharacterRig';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

const limbTextures: LimbArtTextures = {
  handOutline: Texture.WHITE,
  handFill: Texture.WHITE,
  handDetail: Texture.WHITE,
  bootOutline: Texture.WHITE,
  bootFill: Texture.WHITE,
  bootDetail: Texture.WHITE,
};

describe('CharacterRig', () => {
  it('keeps hands and feet separate and darkens both shoes when jump is spent', () => {
    const textures: AvatarTextureProvider = {
      acquire: () => ({ key: 'face', texture: Promise.resolve(Texture.WHITE) }),
      release: () => undefined,
    };
    const rig = new CharacterRig(textures, limbTextures);
    const simulation = new Simulation({ arenaId: 'skyline', seed: 1 });
    const player = simulation.addPlayer({ x: 0, y: 0 }, 'Ace', 0x2fd1ff, 1, playerAppearance('ace-face'));
    player.velocity.x = 300;
    player.physics.airJumpsUsed = PHYSICS_TUNING.allowedAirJumps;
    rig.update(player, 1 / 30, 100, player.color, 0xffffff);
    rig.update(player, 1 / 30, 133, player.color, 0xffffff);

    const left = rig.getChildByLabel('left-foot', true) as Container;
    const right = rig.getChildByLabel('right-foot', true) as Container;
    expect(left).toBeTruthy();
    expect(right).toBeTruthy();
    expect(left.y).not.toBe(right.y);
    const expected = jumpFeetColorFor(player.color, player.airJumpsUsed, PHYSICS_TUNING.allowedAirJumps);
    expect(left.getChildByLabel('shoe-fill')?.tint).toBe(expected);
    expect(right.getChildByLabel('shoe-fill')?.tint).toBe(expected);
    expect(rig.getChildByLabel('hook-hand', true)).toBeTruthy();
    const hookHand = rig.getChildByLabel('hook-hand', true) as Container;
    expect(hookHand.getChildByLabel('hand-outline')).toBeInstanceOf(Sprite);
    expect(hookHand.getChildByLabel('hand-fill')).toBeInstanceOf(Sprite);
    expect(hookHand.rotation).toBeCloseTo(Math.atan2(hookHand.y + 2, hookHand.x));
    const anchor = { x: 0, y: 0 };
    expect(rig.getHookHandAnchor(anchor)).toBe(anchor);
    const cosine = Math.cos(rig.rotation);
    const sine = Math.sin(rig.rotation);
    const scaledX = hookHand.x * rig.scale.x;
    const scaledY = hookHand.y * rig.scale.y;
    expect(anchor.x).toBeCloseTo(rig.x + scaledX * cosine - scaledY * sine);
    expect(anchor.y).toBeCloseTo(rig.y + scaledX * sine + scaledY * cosine);
    expect(rig.getChildByLabel('launcher', true)).toBeTruthy();
    expect(rig.getChildByLabel('launcher-hand', true)).toBeTruthy();
    const avatarHead = rig.getChildByLabel('avatar-head');
    const launcher = rig.getChildByLabel('launcher');
    const launcherHand = rig.getChildByLabel('launcher-hand') as Container;
    expect(launcherHand.rotation).toBeCloseTo(launcher!.rotation);
    expect(rig.getChildIndex(left)).toBeGreaterThan(rig.getChildIndex(avatarHead!));
    expect(rig.getChildIndex(right)).toBeGreaterThan(rig.getChildIndex(avatarHead!));
    expect(rig.getChildIndex(left)).toBeLessThan(rig.getChildIndex(launcher!));
    expect(left.getChildByLabel('shoe-outline')).toBeInstanceOf(Sprite);
    expect(left.getChildByLabel('shoe-fill')).toBeInstanceOf(Sprite);
    expect(left.scale.x).toBeLessThan(0);
    expect(right.scale.x).toBeGreaterThan(0);
    rig.dispose();
  });

  it('preserves shared limb textures when one rig is destroyed', () => {
    const shared = new Texture({ source: Texture.WHITE.source });
    const destroy = vi.spyOn(shared, 'destroy');
    const textures: AvatarTextureProvider = {
      acquire: () => ({ key: 'unused', texture: Promise.resolve(Texture.WHITE) }),
      release: () => undefined,
    };
    const sharedLimbs: LimbArtTextures = {
      handOutline: shared,
      handFill: shared,
      handDetail: shared,
      bootOutline: shared,
      bootFill: shared,
      bootDetail: shared,
    };

    const rig = new CharacterRig(textures, sharedLimbs);
    rig.destroy({ children: true });
    expect(destroy).not.toHaveBeenCalled();

    destroy.mockRestore();
    shared.destroy(false);
  });

  it('loads only on appearance changes and rejects stale async textures', async () => {
    const first = deferred<Texture>();
    const second = deferred<Texture>();
    let calls = 0;
    const released: string[] = [];
    const textures: AvatarTextureProvider = {
      acquire: () => {
        calls += 1;
        return { key: `face-${calls}`, texture: calls === 1 ? first.promise : second.promise };
      },
      release: (key) => { released.push(key); },
    };
    const rig = new CharacterRig(textures, limbTextures);
    const simulation = new Simulation({ arenaId: 'skyline', seed: 1 });
    const player = simulation.addPlayer({ x: 0, y: 0 }, 'Ace', 0x2fd1ff, 1, playerAppearance('first'));
    rig.update(player, 1 / 60, 0, player.color, 0xffffff);
    rig.update(player, 1 / 60, 16, player.color, 0xffffff);
    expect(calls).toBe(1);
    player.appearance = playerAppearance('second');
    rig.update(player, 1 / 60, 32, player.color, 0xffffff);
    expect(calls).toBe(2);
    second.resolve(Texture.WHITE);
    await Promise.resolve();
    const avatar = rig.getChildByLabel('avatar-face', true) as Sprite;
    expect(avatar.texture).toBe(Texture.WHITE);
    first.resolve(Texture.EMPTY);
    await Promise.resolve();
    expect(avatar.texture).toBe(Texture.WHITE);
    expect(released).toContain('face-1');
    rig.dispose();
    expect(released).toContain('face-2');
  });
});
