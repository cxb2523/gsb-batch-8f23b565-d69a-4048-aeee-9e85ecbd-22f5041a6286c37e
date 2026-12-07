import { Container, Graphics, GraphicsContext, Sprite, type Texture } from 'pixi.js';
import { TUNING } from '@hookblast/game-core';
import type { RenderGrenade } from '../presentation';
import {
  grenadeColorsFor,
  rememberOwnerColor,
  themeEffectPaletteFor,
  type ThemeEffectPalette,
} from './equipmentColors';
import { PALETTE } from './palette';

export interface GrenadeArtTextures {
  idle: Texture;
  active: Texture;
}

export const GRENADE_SMOKE_PUFFS = 12;
export const GRENADE_AFTERIMAGES = 2;

const TRAIL_MIN_SPEED = 160;
const AFTERIMAGE_MIN_SPEED = 680;
const SMOKE_SPACING = 13;
const BOMB_SIZE = 30;
const SPIN_PER_WORLD_UNIT = 0.045;
const UNIT_DISC = new GraphicsContext().circle(0, 0, 1).fill(0xffffff);

interface SmokePuff {
  container: Container;
  inner: Graphics;
  age: number;
  life: number;
  startRadius: number;
  endRadius: number;
}

export class GrenadeView {
  readonly trail = new Container();
  readonly core = new Container();
  readonly bomb: Sprite;
  readonly afterimages: readonly Sprite[];
  readonly ownerBadge = new Container();
  private readonly smokePuffs: SmokePuff[] = [];
  private readonly historyX = new Float32Array(GRENADE_AFTERIMAGES);
  private readonly historyY = new Float32Array(GRENADE_AFTERIMAGES);
  private readonly historyRotation = new Float32Array(GRENADE_AFTERIMAGES);
  private historyCount = 0;
  private smokeWrite = 0;
  private distanceSinceSmoke = 0;
  private lastX = Number.NaN;
  private lastY = Number.NaN;
  private lastNow = Number.NaN;
  private spin = 0;
  private spinDirection = 1;
  private ownerColor?: number;
  private readonly badgeFill = new Graphics(UNIT_DISC);
  private readonly selfMarker = new Graphics(UNIT_DISC);

  constructor(private readonly textures: GrenadeArtTextures) {
    const ghosts = Array.from({ length: GRENADE_AFTERIMAGES }, (_, index) => {
      const ghost = new Sprite({ texture: textures.idle, anchor: 0.5 });
      ghost.width = BOMB_SIZE;
      ghost.height = BOMB_SIZE;
      ghost.alpha = index === 0 ? 0.15 : 0.07;
      ghost.visible = false;
      this.trail.addChild(ghost);
      return ghost;
    });
    this.afterimages = ghosts;

    for (let i = 0; i < GRENADE_SMOKE_PUFFS; i += 1) {
      const container = new Container();
      const outer = new Graphics(UNIT_DISC);
      const inner = new Graphics(UNIT_DISC);
      outer.tint = PALETTE.cartoonInk;
      inner.tint = i % 3 === 0 ? PALETTE.cartoonSmokeLight : PALETTE.cartoonSmoke;
      inner.scale.set(0.7);
      inner.position.set(-0.12, -0.12);
      container.addChild(outer, inner);
      container.visible = false;
      this.smokePuffs.push({ container, inner, age: 0, life: 0.42, startRadius: 3, endRadius: 8 });
      this.trail.addChild(container);
    }

    this.bomb = new Sprite({ texture: textures.idle, anchor: 0.5 });
    this.bomb.width = BOMB_SIZE;
    this.bomb.height = BOMB_SIZE;

    const badgeOutline = new Graphics(UNIT_DISC);
    badgeOutline.scale.set(4.5);
    badgeOutline.tint = PALETTE.cartoonInk;
    this.badgeFill.scale.set(3.1);
    this.selfMarker.scale.set(1.25);
    this.selfMarker.tint = PALETTE.selfMarker;
    this.ownerBadge.position.set(-5.5, 5);
    this.ownerBadge.addChild(badgeOutline, this.badgeFill, this.selfMarker);
    this.core.addChild(this.bomb, this.ownerBadge);
  }

  update(grenade: RenderGrenade, now: number, ownerColor: number | undefined, isOwn: boolean): void {
    const dt = Number.isNaN(this.lastNow) ? 0 : Math.min(0.1, Math.max(0, (now - this.lastNow) / 1000));
    this.lastNow = now;
    this.updateSmoke(dt);
    this.ownerColor = rememberOwnerColor(this.ownerColor, ownerColor);
    const colors = grenadeColorsFor(this.ownerColor, isOwn);
    const theme = themeEffectPaletteFor(this.ownerColor);

    const moved = this.lastX !== grenade.position.x || this.lastY !== grenade.position.y;
    const hasPrevious = !Number.isNaN(this.lastX) && !Number.isNaN(this.lastY);
    if (moved && hasPrevious) {
      const dx = grenade.position.x - this.lastX;
      const dy = grenade.position.y - this.lastY;
      const distance = Math.hypot(dx, dy);
      if (Math.abs(grenade.velocity.x) > 1) this.spinDirection = Math.sign(grenade.velocity.x);
      this.spin += distance * SPIN_PER_WORLD_UNIT * this.spinDirection;
      this.pushHistory(this.lastX, this.lastY, this.spin - distance * SPIN_PER_WORLD_UNIT * this.spinDirection);

      const speed = Math.hypot(grenade.velocity.x, grenade.velocity.y);
      if (speed > TRAIL_MIN_SPEED) {
        this.distanceSinceSmoke += distance;
        if (this.distanceSinceSmoke >= SMOKE_SPACING) {
          this.distanceSinceSmoke %= SMOKE_SPACING;
          const inverseSpeed = speed > 0 ? 1 / speed : 0;
          this.spawnSmoke(
            grenade.position.x - grenade.velocity.x * inverseSpeed * 11,
            grenade.position.y - grenade.velocity.y * inverseSpeed * 11,
            theme,
          );
        }
      }
    }
    if (moved) {
      this.lastX = grenade.position.x;
      this.lastY = grenade.position.y;
    }

    const speed = Math.hypot(grenade.velocity.x, grenade.velocity.y);
    this.badgeFill.tint = colors.accent;
    this.selfMarker.visible = isOwn;

    const fuseT = Math.max(0, Math.min(1, grenade.fuse / TUNING.grenade.fuse));
    const flashing = fuseT < 0.38;
    const flashPeriod = 65 + fuseT * 300;
    const active = flashing && Math.floor(now / flashPeriod) % 2 === 0;
    this.bomb.texture = active ? this.textures.active : this.textures.idle;
    for (const ghost of this.afterimages) ghost.texture = this.bomb.texture;

    const pulse = fuseT < 0.2 ? 1 + Math.sin(now / 55) * 0.06 : 1;
    this.core.position.set(grenade.position.x, grenade.position.y);
    this.core.rotation = this.spin;
    this.core.scale.set(pulse);
    this.updateAfterimages(speed);
  }

  destroy(): void {
    this.trail.destroy({ children: true });
    this.core.destroy({ children: true });
  }

  private pushHistory(x: number, y: number, rotation: number): void {
    for (let i = GRENADE_AFTERIMAGES - 1; i > 0; i -= 1) {
      this.historyX[i] = this.historyX[i - 1]!;
      this.historyY[i] = this.historyY[i - 1]!;
      this.historyRotation[i] = this.historyRotation[i - 1]!;
    }
    this.historyX[0] = x;
    this.historyY[0] = y;
    this.historyRotation[0] = rotation;
    this.historyCount = Math.min(GRENADE_AFTERIMAGES, this.historyCount + 1);
  }

  private updateAfterimages(speed: number): void {
    for (let i = 0; i < this.afterimages.length; i += 1) {
      const ghost = this.afterimages[i]!;
      ghost.visible = speed >= AFTERIMAGE_MIN_SPEED && i < this.historyCount;
      if (!ghost.visible) continue;
      ghost.position.set(this.historyX[i]!, this.historyY[i]!);
      ghost.rotation = this.historyRotation[i]!;
    }
  }

  private spawnSmoke(x: number, y: number, theme: ThemeEffectPalette): void {
    const puffIndex = this.smokeWrite;
    const puff = this.smokePuffs[puffIndex]!;
    this.smokeWrite = (this.smokeWrite + 1) % this.smokePuffs.length;
    const themed = puffIndex % 4 === 0;
    puff.inner.tint = themed
      ? (puffIndex % 8 === 0 ? theme.shade : theme.highlight)
      : (puffIndex % 3 === 0 ? PALETTE.cartoonSmokeLight : PALETTE.cartoonSmoke);
    const variation = 0.85 + this.smokeWrite % 4 * 0.08;
    puff.age = 0;
    puff.life = 0.34 + this.smokeWrite % 3 * 0.06;
    puff.startRadius = 2.8 * variation;
    puff.endRadius = 7.2 * variation;
    puff.container.position.set(x, y);
    puff.container.rotation = this.spin * -0.35;
    puff.container.scale.set(puff.startRadius, puff.startRadius * (0.86 + this.smokeWrite % 2 * 0.18));
    puff.container.alpha = 0.88;
    puff.container.visible = true;
  }

  private updateSmoke(dt: number): void {
    for (const puff of this.smokePuffs) {
      if (!puff.container.visible) continue;
      puff.age += dt;
      const t = puff.age / puff.life;
      if (t >= 1) {
        puff.container.visible = false;
        continue;
      }
      const radius = puff.startRadius + (puff.endRadius - puff.startRadius) * t;
      puff.container.scale.set(radius, radius * 0.92);
      puff.container.alpha = 0.88 * (1 - t) * (1 - t);
    }
  }
}
