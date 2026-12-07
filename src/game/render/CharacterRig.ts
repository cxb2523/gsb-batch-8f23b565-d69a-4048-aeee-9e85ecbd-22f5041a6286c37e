import { Container, Graphics, Sprite, Texture } from 'pixi.js';
import { PHYSICS_TUNING, type Vec2 } from '@hookblast/game-core';
import { loadLauncherTexture } from '../../assets/launcher/launcher-assets';
import type { RenderPlayer } from '../presentation';
import type { AvatarTextureProvider } from '../avatar';
import type { LimbArtTextures } from '../../assets/limbs/limb-assets';
import { jumpFeetColorFor } from './equipmentColors';

function decay(value: number, rate: number, dt: number): number {
  return value * Math.exp(-rate * dt);
}

function unitOr(direction: Vec2, fallback: Vec2): Vec2 {
  const magnitude = Math.hypot(direction.x, direction.y);
  return magnitude > 0.0001 ? { x: direction.x / magnitude, y: direction.y / magnitude } : fallback;
}

// Guardrail: avatar textures are supersampled (512px) and mipmapped for
// roughly this display size — see avatar.ts AvatarTextureCache. If the rig
// gets much bigger, raise the raster resolution there; never "fix" softness
// by dropping the mipmaps, that reintroduces the jagged rim.
const AVATAR_BODY_SIZE = 64;
const LAUNCHER_DISPLAY_WIDTH = 48;
const HAND_SIZE = 17;
const BOOT_WIDTH = 22;
const BOOT_HEIGHT = 16;
/** Grip pivot in the tightened blaster viewBox (handle under the body). */
const LAUNCHER_GRIP_ANCHOR = { x: 0.2, y: 0.65 };

/** Stable-geometry render rig. Display frames mutate transforms/tints only. */
export class CharacterRig extends Container {
  private readonly hookHand: Container;
  private readonly leftFoot: Container;
  private readonly rightFoot: Container;
  private readonly head = new Container({ label: 'avatar-head' });
  private readonly avatar = new Sprite({ texture: Texture.EMPTY, label: 'avatar-face' });
  private readonly hitFlash = new Graphics({ label: 'hit-flash' }).circle(0, 0, 27).fill(0xffffff);
  private readonly launcherHand: Container;
  private readonly launcher = new Sprite({ texture: Texture.EMPTY, label: 'launcher' });
  private avatarKey = '';
  private avatarStyle = '';
  private avatarSeed = '';
  private avatarTheme = '';
  private avatarRequest = 0;
  private runPhase = 0;
  private recoil = 0;
  private hit = 0;
  private jumpKick = 0;
  private blast = 0;
  private spawn = 0;
  private landing = 0;
  private wasGrounded = true;
  private fallSpeed = 0;

  constructor(
    private readonly avatarTextures: AvatarTextureProvider,
    limbTextures: LimbArtTextures,
  ) {
    super();
    this.hookHand = CharacterRig.createHand('hook-hand', limbTextures);
    this.leftFoot = CharacterRig.createFoot('left-foot', limbTextures);
    this.rightFoot = CharacterRig.createFoot('right-foot', limbTextures);
    this.launcherHand = CharacterRig.createHand('launcher-hand', limbTextures);
    this.avatar.anchor.set(0.5);
    this.avatar.width = AVATAR_BODY_SIZE;
    this.avatar.height = AVATAR_BODY_SIZE;
    this.launcher.anchor.set(LAUNCHER_GRIP_ANCHOR.x, LAUNCHER_GRIP_ANCHOR.y);
    this.hitFlash.alpha = 0;
    this.head.addChild(this.avatar, this.hitFlash);
    // Floating-limb depth: hook hand behind body, boots in front, weapon on top.
    this.addChild(this.hookHand, this.head, this.leftFoot, this.rightFoot, this.launcher, this.launcherHand);
    void loadLauncherTexture().then((texture) => {
      this.launcher.texture = texture;
      this.launcher.width = LAUNCHER_DISPLAY_WIDTH;
      this.launcher.height = LAUNCHER_DISPLAY_WIDTH * (texture.height / Math.max(1, texture.width));
    }).catch(() => {
      // Hands remain visible when the launcher asset cannot be decoded.
    });
  }

  onFire(): void { this.recoil = 1; }
  onHit(): void { this.hit = 1; }
  onJump(): void { this.jumpKick = 1; }
  onBlast(): void { this.blast = 1; }
  onRespawn(): void { this.spawn = 1; }

  update(player: RenderPlayer, dt: number, now: number, fillColor: number, _outlineColor: number): void {
    const aim = unitOr(player.aimDirection, { x: 1, y: 0 });
    const facing = aim.x < -0.08 ? -1 : 1;
    const speed = Math.hypot(player.velocity.x, player.velocity.y);
    if (player.grounded) this.runPhase += Math.abs(player.velocity.x) * dt * 0.075;
    if (!player.grounded) this.fallSpeed = Math.max(this.fallSpeed, player.velocity.y);
    if (player.grounded && !this.wasGrounded && this.fallSpeed > 420) this.landing = Math.min(1, this.fallSpeed / 1000);
    if (player.grounded) this.fallSpeed = 0;
    this.wasGrounded = player.grounded;

    this.recoil = decay(this.recoil, 12, dt);
    this.hit = decay(this.hit, 18, dt);
    this.jumpKick = decay(this.jumpKick, 8, dt);
    this.blast = decay(this.blast, 9, dt);
    this.spawn = decay(this.spawn, 5, dt);
    this.landing = decay(this.landing, 10, dt);

    const lean = Math.max(-0.22, Math.min(0.22, player.velocity.x / 1500));
    const airStretch = player.grounded ? 0 : Math.min(0.14, Math.abs(player.velocity.y) / 2200);
    const speedStretch = Math.min(0.12, speed / 4200);
    this.rotation = lean;
    this.scale.set(
      (1 + this.landing * 0.24 + speedStretch) * (1 - this.blast * 0.08),
      (1 - this.landing * 0.28 + airStretch) * (1 + this.blast * 0.16),
    );
    this.alpha = 0.78 + 0.22 * (1 - this.spawn);

    this.updateAvatar(player);
    this.hitFlash.alpha = Math.min(0.72, this.hit * 0.9);
    this.head.position.set(aim.x * 0.9, -6 + aim.y * 0.9 + (player.grounded ? Math.sin(now / 250) * 0.6 : 0));
    this.head.scale.y = this.recoil > 0.2 || this.hit > 0.15 ? 0.92 : 1;

    const shoeColor = jumpFeetColorFor(fillColor, player.airJumpsUsed, PHYSICS_TUNING.allowedAirJumps);
    this.tintFoot(this.leftFoot, shoeColor);
    this.tintFoot(this.rightFoot, shoeColor);
    this.placeFeet(player, facing);

    const hookTarget = player.hook
      ? unitOr({ x: player.hook.position.x - player.position.x, y: player.hook.position.y - player.position.y }, aim)
      : { x: -facing * 0.8, y: 0.6 };
    const hookDistance = player.hook?.phase === 'attached' ? 30 : 24;
    this.hookHand.position.set(hookTarget.x * hookDistance, -2 + hookTarget.y * hookDistance);
    this.hookHand.rotation = Math.atan2(hookTarget.y, hookTarget.x);
    this.tintHand(this.hookHand, fillColor);

    const gripNormal = { x: -aim.y * facing * 0.35, y: aim.x * facing * 0.35 };
    const handDirection = unitOr({ x: aim.x + gripNormal.x, y: aim.y + gripNormal.y }, aim);
    const handDistance = 14 - this.recoil * 6;
    const shoulder = { x: 9 * facing, y: 0 };
    const hand = { x: shoulder.x + handDirection.x * handDistance, y: shoulder.y + handDirection.y * handDistance };
    this.launcher.position.set(hand.x, hand.y);
    this.launcher.rotation = Math.atan2(aim.y, aim.x);
    this.launcher.scale.y = Math.abs(this.launcher.scale.y) * facing;
    this.launcherHand.position.set(hand.x, hand.y);
    this.launcherHand.rotation = this.launcher.rotation;
    this.launcherHand.scale.set(1 + this.recoil * 0.08, 1 - this.recoil * 0.12);
    this.tintHand(this.launcherHand, fillColor);
  }

  /** Writes hook-hand position in PlayerView-local coordinates without allocating. */
  getHookHandAnchor(out: Vec2): Vec2 {
    const x = this.hookHand.position.x * this.scale.x;
    const y = this.hookHand.position.y * this.scale.y;
    const cosine = Math.cos(this.rotation);
    const sine = Math.sin(this.rotation);
    out.x = this.position.x + x * cosine - y * sine;
    out.y = this.position.y + x * sine + y * cosine;
    return out;
  }

  dispose(): void {
    this.avatarRequest += 1;
    if (this.avatarKey) this.avatarTextures.release(this.avatarKey);
    this.avatarKey = '';
  }

  private updateAvatar(player: RenderPlayer): void {
    const appearance = player.appearance;
    if (this.avatarStyle === appearance.avatarStyle
      && this.avatarSeed === appearance.avatarSeed
      && this.avatarTheme === appearance.themeId) return;
    this.avatarStyle = appearance.avatarStyle;
    this.avatarSeed = appearance.avatarSeed;
    this.avatarTheme = appearance.themeId;
    const request = ++this.avatarRequest;
    if (this.avatarKey) this.avatarTextures.release(this.avatarKey);
    this.avatarKey = '';
    this.avatar.texture = Texture.EMPTY;
    const acquired = this.avatarTextures.acquire(appearance);
    this.avatarKey = acquired.key;
    void acquired.texture.then((texture) => {
      if (request !== this.avatarRequest || acquired.key !== this.avatarKey) return;
      this.avatar.texture = texture;
      this.avatar.width = AVATAR_BODY_SIZE;
      this.avatar.height = AVATAR_BODY_SIZE;
    }).catch(() => {
      // Hands and feet remain visible when an avatar cannot be decoded.
    });
  }

  private placeFeet(player: RenderPlayer, facing: number): void {
    const landingWide = 1 + this.landing * 0.08;
    const landingShort = 1 - this.landing * 0.12;
    this.leftFoot.scale.set(-landingWide, landingShort);
    this.rightFoot.scale.set(landingWide, landingShort);
    if (player.grounded) {
      const strideAmount = Math.min(6, Math.abs(player.velocity.x) / 90);
      const wave = Math.sin(this.runPhase);
      this.leftFoot.position.set(-10 + wave * strideAmount, 19 - Math.max(0, wave) * 2);
      this.rightFoot.position.set(10 - wave * strideAmount, 19 - Math.max(0, -wave) * 2);
      this.leftFoot.rotation = wave * 0.12;
      this.rightFoot.rotation = -wave * 0.12;
      return;
    }
    const kick = this.jumpKick * 4;
    this.leftFoot.position.set(-13 - facing * 2, 18 + kick);
    this.rightFoot.position.set(13 + facing * 4, 13 - kick * 0.5);
    this.leftFoot.rotation = -0.22 * facing;
    this.rightFoot.rotation = 0.32 * facing;
  }

  private tintFoot(foot: Container, color: number): void {
    const fill = foot.getChildByLabel('shoe-fill');
    if (fill) fill.tint = color;
  }

  private tintHand(hand: Container, color: number): void {
    const fill = hand.getChildByLabel('hand-fill');
    if (fill) fill.tint = color;
  }

  private static createHand(label: string, textures: LimbArtTextures): Container {
    const hand = new Container({ label });
    const outline = CharacterRig.createLimbSprite(textures.handOutline, 'hand-outline', HAND_SIZE, HAND_SIZE);
    const fill = CharacterRig.createLimbSprite(textures.handFill, 'hand-fill', HAND_SIZE, HAND_SIZE);
    const detail = CharacterRig.createLimbSprite(textures.handDetail, 'hand-detail', HAND_SIZE, HAND_SIZE);
    hand.addChild(outline, fill, detail);
    return hand;
  }

  private static createFoot(label: string, textures: LimbArtTextures): Container {
    const foot = new Container({ label });
    const outline = CharacterRig.createLimbSprite(textures.bootOutline, 'shoe-outline', BOOT_WIDTH, BOOT_HEIGHT);
    const fill = CharacterRig.createLimbSprite(textures.bootFill, 'shoe-fill', BOOT_WIDTH, BOOT_HEIGHT);
    const detail = CharacterRig.createLimbSprite(textures.bootDetail, 'shoe-detail', BOOT_WIDTH, BOOT_HEIGHT);
    foot.addChild(outline, fill, detail);
    return foot;
  }

  private static createLimbSprite(texture: Texture, label: string, width: number, height: number): Sprite {
    const sprite = new Sprite({ texture, label });
    sprite.anchor.set(0.5);
    sprite.width = width;
    sprite.height = height;
    return sprite;
  }
}
