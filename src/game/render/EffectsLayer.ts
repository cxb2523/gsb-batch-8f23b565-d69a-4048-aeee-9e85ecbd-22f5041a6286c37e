import { Container, Graphics, GraphicsContext, type Renderer as PixiRenderer } from 'pixi.js';
import { PHYSICS_TUNING, TUNING, type Vec2 } from '@hookblast/game-core';
import type { RenderEvent } from '../presentation';
import { themeEffectPaletteFor } from './equipmentColors';
import { PALETTE } from './palette';
import { ParticleSystem } from './ParticleSystem';
import { streakColorForTier, streakTierFor } from './StreakView';

interface TimedGraphic {
  graphics: Graphics;
  kind: 'disc' | 'ring';
  active: boolean;
  age: number;
  duration: number;
  startScale: number;
  endScale: number;
  startAlpha: number;
}

type CartoonKind = 'burst' | 'pop' | 'shockwave' | 'smoke' | 'debris';

interface CartoonEffect {
  container: Container;
  kind: CartoonKind;
  active: boolean;
  age: number;
  duration: number;
  startScale: number;
  endScale: number;
  startAlpha: number;
  endAlpha: number;
  aspectX: number;
  aspectY: number;
  vx: number;
  vy: number;
  gravity: number;
  rotationSpeed: number;
}

interface DeathCloudEffect {
  container: Container;
  cloud: Container;
  wisps: readonly [Container, Container];
  active: boolean;
  age: number;
}

const TIMED_PER_KIND = 12;
const DISC_CONTEXT = new GraphicsContext().circle(0, 0, 1).fill(0xffffff);
const RING_CONTEXT = new GraphicsContext().circle(0, 0, 1).stroke({ color: 0xffffff, width: 0.12 });
const BURST_CONTEXT = new GraphicsContext().star(0, 0, 10, 1, 0.62).fill(0xffffff);
const POP_CONTEXT = new GraphicsContext().circle(0, 0, 1).fill(0xffffff);
const SHOCKWAVE_OUTER_CONTEXT = new GraphicsContext().circle(0, 0, 1).stroke({ color: 0xffffff, width: 0.16 });
const SHOCKWAVE_INNER_CONTEXT = new GraphicsContext().circle(0, 0, 1).stroke({ color: 0xffffff, width: 0.065 });
const DEBRIS_CONTEXT = new GraphicsContext().roundRect(-0.8, -0.45, 1.6, 0.9, 0.3).fill(0xffffff);
const DEATH_CLOUD_CONTEXT = new GraphicsContext()
  .moveTo(-1, 0.16)
  .bezierCurveTo(-1.15, -0.08, -1.02, -0.44, -0.7, -0.48)
  .bezierCurveTo(-0.62, -0.78, -0.2, -0.9, 0.06, -0.62)
  .bezierCurveTo(0.32, -0.88, 0.76, -0.7, 0.78, -0.4)
  .bezierCurveTo(1.1, -0.34, 1.16, 0.08, 0.92, 0.3)
  .bezierCurveTo(0.96, 0.62, 0.52, 0.8, 0.2, 0.6)
  .bezierCurveTo(-0.08, 0.82, -0.48, 0.72, -0.58, 0.5)
  .bezierCurveTo(-0.9, 0.6, -1.14, 0.42, -1, 0.16)
  .closePath()
  .fill(0xffffff);
const DEATH_X_CONTEXT = new GraphicsContext()
  .moveTo(-0.18, -0.18).lineTo(0.18, 0.18)
  .moveTo(0.18, -0.18).lineTo(-0.18, 0.18)
  .stroke({ color: 0xffffff, width: 0.13, cap: 'round', join: 'round' });
const DEATH_FACE_CONTEXT = new GraphicsContext().ellipse(0, 0.02, 0.58, 0.36).fill(0xffffff);

const CARTOON_POOL_SIZES: Readonly<Record<CartoonKind, number>> = {
  burst: 12,
  pop: 12,
  shockwave: 12,
  smoke: 72,
  debris: 96,
};
const DEATH_CLOUD_POOL_SIZE = 8;
const DEATH_CLOUD_DURATION = 0.48;
const DEATH_CLOUD_POP_DURATION = 0.08;
const DEATH_CLOUD_FADE_START = 0.3;
const DEATH_WISP_X = [-16, 16] as const;

export class EffectsLayer extends Container {
  readonly particles = new ParticleSystem();
  readonly cartoonLayer = new Container();
  readonly deathOverlayLayer = new Container();
  private readonly timedGraphics: TimedGraphic[] = [];
  private readonly freeDiscs: number[] = [];
  private readonly freeRings: number[] = [];
  private readonly cartoonEffects: CartoonEffect[] = [];
  private readonly freeCartoon: Record<CartoonKind, number[]> = {
    burst: [], pop: [], shockwave: [], smoke: [], debris: [],
  };
  private readonly deathClouds: DeathCloudEffect[] = [];
  private readonly freeDeathClouds: number[] = [];
  private ambientAccumulator = 0;

  constructor() {
    super();
    this.addChild(this.particles);
    for (const kind of ['disc', 'ring'] as const) {
      for (let i = 0; i < TIMED_PER_KIND; i += 1) {
        const graphics = new Graphics(kind === 'disc' ? DISC_CONTEXT : RING_CONTEXT);
        graphics.visible = false;
        const index = this.timedGraphics.length;
        this.timedGraphics.push({ graphics, kind, active: false, age: 0, duration: 1, startScale: 1, endScale: 1, startAlpha: 1 });
        (kind === 'disc' ? this.freeDiscs : this.freeRings).push(index);
        this.addChild(graphics);
      }
    }
    for (const kind of ['burst', 'pop', 'shockwave', 'smoke', 'debris'] as const) {
      for (let i = 0; i < CARTOON_POOL_SIZES[kind]; i += 1) this.createCartoonEffect(kind);
    }
    for (let i = 0; i < DEATH_CLOUD_POOL_SIZE; i += 1) this.createDeathCloudEffect();
  }

  init(renderer: PixiRenderer): void {
    this.particles.init(renderer);
  }

  setParticleLimit(limit: number): void { this.particles.setLimit(limit); }

  emitAmbientDust(center: Vec2, dt: number): void {
    this.ambientAccumulator += Math.max(0, dt);
    while (this.ambientAccumulator >= 0.14) {
      this.ambientAccumulator -= 0.14;
      this.particles.spawnBurst({
        position: {
          x: center.x + (Math.random() - 0.5) * 1_350,
          y: center.y + (Math.random() - 0.5) * 820,
        },
        count: 1,
        colors: [0x6f8fd0, 0xcdf6ff, 0x8e9ab8],
        speed: [5, 24],
        life: [2.5, 5],
        scale: [1.8, 0.4],
        alpha: [0.13, 0],
        gravity: -5,
        direction: { x: 0.35, y: -1 },
        spread: 1.2,
      });
    }
  }

  handleEvent(resolved: RenderEvent): void {
    const event = resolved.event;
    switch (event.type) {
      case 'explosion':
        this.spawnExplosion(event.position, resolved.playerColor);
        break;
      case 'death': {
        this.spawnDeath(event.position);
        break;
      }
      case 'hit': {
        if (resolved.playerId !== undefined) {
          this.particles.spawnBurst({
            position: event.position,
            count: 5,
            colors: [PALETTE.flash, PALETTE.explosionRing],
            speed: [150, 420],
            life: [0.12, 0.3],
            scale: [4, 0.5],
            alpha: [0.9, 0],
            gravity: 500,
            additive: true,
          });
        }
        break;
      }
      case 'shieldHit':
        this.spawnShieldHit(event.position);
        break;
      case 'hookAttach':
        this.spawnHookAttach(event.position, resolved.playerColor ?? PALETTE.cartoonOrange);
        break;
      case 'fire': {
        if (resolved.playerPosition && resolved.playerAimDirection) {
          const muzzleDistance = PHYSICS_TUNING.characterCollisionSize * 0.75;
          this.particles.spawnBurst({
            position: {
              x: resolved.playerPosition.x + resolved.playerAimDirection.x * muzzleDistance,
              y: resolved.playerPosition.y + resolved.playerAimDirection.y * muzzleDistance,
            },
            count: 4,
            colors: [PALETTE.sparkHot, PALETTE.explosionFill],
            speed: [180, 380],
            life: [0.08, 0.18],
            scale: [3.5, 0.5],
            alpha: [0.85, 0],
            direction: resolved.playerAimDirection,
            spread: 0.9,
            additive: true,
          });
        }
        break;
      }
      case 'streak': {
        if (resolved.playerPosition) this.spawnStreakMilestone(resolved.playerPosition, resolved.playerStreak ?? 2);
        break;
      }
      case 'respawn': {
        if (resolved.playerPosition && resolved.playerColor !== undefined) {
          this.spawnRing(resolved.playerPosition, 8, 60, 0.35, resolved.playerColor, 5);
        }
        break;
      }
      default:
        break;
    }
  }

  update(dt: number): void {
    for (let i = 0; i < this.timedGraphics.length; i += 1) {
      const effect = this.timedGraphics[i]!;
      if (!effect.active) continue;
      effect.age += dt;
      const t = effect.age / effect.duration;
      if (t >= 1) {
        effect.active = false;
        effect.graphics.visible = false;
        (effect.kind === 'disc' ? this.freeDiscs : this.freeRings).push(i);
        continue;
      }
      effect.graphics.scale.set(effect.startScale + (effect.endScale - effect.startScale) * t);
      effect.graphics.alpha = effect.startAlpha * (1 - t);
    }
    for (let i = 0; i < this.cartoonEffects.length; i += 1) {
      const effect = this.cartoonEffects[i]!;
      if (!effect.active) continue;
      effect.age += dt;
      const t = effect.age / effect.duration;
      if (t >= 1) {
        effect.active = false;
        effect.container.visible = false;
        this.freeCartoon[effect.kind].push(i);
        continue;
      }
      const eased = 1 - Math.pow(1 - t, 3);
      const scale = effect.startScale + (effect.endScale - effect.startScale) * eased;
      effect.container.scale.set(scale * effect.aspectX, scale * effect.aspectY);
      effect.container.alpha = effect.startAlpha + (effect.endAlpha - effect.startAlpha) * t;
      effect.vy += effect.gravity * dt;
      effect.container.position.x += effect.vx * dt;
      effect.container.position.y += effect.vy * dt;
      effect.container.rotation += effect.rotationSpeed * dt;
    }
    this.updateDeathClouds(dt);
    this.particles.update(dt);
  }

  clear(): void {
    this.freeDiscs.length = 0;
    this.freeRings.length = 0;
    for (let i = 0; i < this.timedGraphics.length; i += 1) {
      const effect = this.timedGraphics[i]!;
      effect.active = false;
      effect.graphics.visible = false;
      (effect.kind === 'disc' ? this.freeDiscs : this.freeRings).push(i);
    }
    for (const kind of ['burst', 'pop', 'shockwave', 'smoke', 'debris'] as const) this.freeCartoon[kind].length = 0;
    for (let i = 0; i < this.cartoonEffects.length; i += 1) {
      const effect = this.cartoonEffects[i]!;
      effect.active = false;
      effect.container.visible = false;
      this.freeCartoon[effect.kind].push(i);
    }
    this.freeDeathClouds.length = 0;
    for (let i = 0; i < this.deathClouds.length; i += 1) {
      const effect = this.deathClouds[i]!;
      effect.active = false;
      effect.container.visible = false;
      this.freeDeathClouds.push(i);
    }
    this.particles.clear();
    this.ambientAccumulator = 0;
  }

  private spawnExplosion(position: Vec2, ownerColor: number | undefined): void {
    const radius = TUNING.grenade.explosionRadius;
    const theme = themeEffectPaletteFor(ownerColor);
    this.spawnCartoon('burst', position, {
      duration: 0.28, scale: [18, radius * 0.78], colors: [PALETTE.cartoonInk, theme.primary],
      alpha: [1, 0], rotation: Math.PI / 20,
    });
    this.spawnCartoon('pop', position, {
      duration: 0.2, scale: [12, radius * 0.45], colors: [PALETTE.cartoonInk, PALETTE.cartoonCream],
      alpha: [1, 0],
    });
    this.spawnCartoon('shockwave', position, {
      duration: 0.38, scale: [radius * 0.2, radius], colors: [PALETTE.cartoonInk, theme.highlight],
      alpha: [0.95, 0],
    });
    for (let i = 0; i < 6; i += 1) {
      const angle = i / 6 * Math.PI * 2 + Math.PI / 12;
      const speed = 42 + i % 3 * 18;
      this.spawnCartoon('smoke', {
        x: position.x + Math.cos(angle) * 24,
        y: position.y + Math.sin(angle) * 18,
      }, {
        duration: 0.58 + i % 2 * 0.12,
        scale: [9 + i % 3 * 1.5, 24 + i % 3 * 3],
        colors: [PALETTE.cartoonInk, i % 2 === 0 ? PALETTE.cartoonSmokeLight : PALETTE.cartoonSmoke],
        alpha: [0.95, 0], velocity: [Math.cos(angle) * speed, Math.sin(angle) * speed - 35],
        gravity: -25, aspect: [0.88 + i % 2 * 0.18, 1], rotation: angle * 0.18,
      });
    }
    for (let i = 0; i < 10; i += 1) {
      const angle = i / 10 * Math.PI * 2 + Math.PI / 10;
      const speed = 210 + i % 4 * 55;
      this.spawnCartoon('debris', position, {
        duration: 0.38 + i % 3 * 0.06,
        scale: [4 + i % 2, 2.2],
        colors: [PALETTE.cartoonInk, i % 2 === 0 ? theme.primary : theme.shade],
        alpha: [1, 0], velocity: [Math.cos(angle) * speed, Math.sin(angle) * speed],
        gravity: 520, aspect: [1.3, 0.8], rotation: angle, rotationSpeed: i % 2 === 0 ? 7 : -7,
      });
    }
    // Keep one short hot flash and a few additive sparks for impact; outlined forms carry the effect.
    this.spawnTimed('disc', position, 0.1, radius * 0.22, radius * 0.62, PALETTE.flash, 0.45);
    this.particles.spawnBurst({
      position,
      count: 5,
      colors: [theme.highlight, PALETTE.flash],
      speed: [280, 620],
      life: [0.16, 0.32],
      scale: [3.8, 0.5],
      alpha: [1, 0],
      gravity: 620,
      drag: 0.985,
      additive: true,
    });
  }

  private spawnHookAttach(position: Vec2, ownerColor: number): void {
    const theme = themeEffectPaletteFor(ownerColor);
    this.spawnCartoon('shockwave', position, {
      duration: 0.18,
      scale: [6, 23],
      colors: [PALETTE.cartoonInk, theme.highlight],
      alpha: [0.78, 0],
    });
    for (let i = 0; i < 3; i += 1) {
      const angle = -Math.PI * 0.75 + i * Math.PI * 0.75;
      const speed = 62 + i * 12;
      this.spawnCartoon('debris', position, {
        duration: 0.24 + i * 0.035,
        scale: [2.8 + i * 0.35, 1.4],
        colors: [PALETTE.cartoonInk, i === 1 ? theme.shade : PALETTE.cartoonSmokeLight],
        alpha: [0.9, 0],
        velocity: [Math.cos(angle) * speed, Math.sin(angle) * speed - 28],
        gravity: 260,
        aspect: [1.15, 0.82],
        rotation: angle,
        rotationSpeed: i % 2 === 0 ? 5 : -5,
      });
    }
  }

  private spawnShieldHit(position: Vec2): void {
    this.spawnCartoon('burst', position, {
      duration: 0.2,
      scale: [12, 42],
      colors: [PALETTE.cartoonInk, PALETTE.shieldMain],
      alpha: [0.95, 0],
      rotation: Math.PI / 8,
    });
    this.spawnCartoon('pop', position, {
      duration: 0.14,
      scale: [8, 25],
      colors: [PALETTE.cartoonInk, PALETTE.shieldHighlight],
      alpha: [0.85, 0],
    });
    for (let index = 0; index < 3; index += 1) {
      const angle = -Math.PI * 0.8 + index * Math.PI * 0.8;
      const speed = 105 + index * 24;
      this.spawnCartoon('debris', position, {
        duration: 0.24 + index * 0.035,
        scale: [3.4, 1.2],
        colors: [PALETTE.cartoonInk, index === 1 ? PALETTE.cartoonCream : PALETTE.shieldHighlight],
        alpha: [1, 0],
        velocity: [Math.cos(angle) * speed, Math.sin(angle) * speed - 35],
        gravity: 260,
        aspect: [1.2, 0.8],
        rotation: angle,
        rotationSpeed: index % 2 === 0 ? 6 : -6,
      });
    }
  }

  private spawnStreakMilestone(position: Vec2, streak: number): void {
    const tier = streakTierFor(streak);
    const color = streakColorForTier(tier);
    const count = tier === 1 ? 4 : tier === 2 ? 6 : 8;
    this.spawnCartoon('burst', position, {
      duration: 0.28,
      scale: [10, 38 + tier * 6],
      colors: [PALETTE.cartoonInk, color],
      alpha: [0.92, 0],
      rotation: Math.PI / 10,
    });
    this.spawnCartoon('pop', position, {
      duration: 0.18,
      scale: [7, 23],
      colors: [PALETTE.cartoonInk, PALETTE.cartoonCream],
      alpha: [0.85, 0],
    });
    for (let index = 0; index < count; index += 1) {
      const angle = -Math.PI * 0.9 + index / Math.max(1, count - 1) * Math.PI * 0.8;
      const speed = 80 + index % 3 * 24;
      this.spawnCartoon('debris', position, {
        duration: 0.3 + index % 2 * 0.08,
        scale: [2.8 + index % 2 * 0.5, 1],
        colors: [PALETTE.cartoonInk, index % 3 === 0 ? PALETTE.cartoonCream : color],
        alpha: [0.95, 0],
        velocity: [Math.cos(angle) * speed, Math.sin(angle) * speed - 55],
        gravity: -45,
        aspect: [0.82, 1.25],
        rotation: angle,
        rotationSpeed: index % 2 === 0 ? 4 : -4,
      });
    }
  }

  private createCartoonEffect(kind: CartoonKind): void {
    const container = new Container({ label: `cartoon-${kind}` });
    const context = kind === 'burst' ? BURST_CONTEXT
      : kind === 'pop' || kind === 'smoke' ? POP_CONTEXT
        : kind === 'debris' ? DEBRIS_CONTEXT
          : SHOCKWAVE_OUTER_CONTEXT;
    const outer = new Graphics(context);
    const inner = new Graphics(kind === 'shockwave' ? SHOCKWAVE_INNER_CONTEXT : context);
    if (kind !== 'shockwave') inner.scale.set(kind === 'debris' ? 0.7 : 0.78);
    if (kind === 'smoke') inner.position.set(-0.1, -0.1);
    container.addChild(outer, inner);
    container.visible = false;
    const index = this.cartoonEffects.length;
    this.cartoonEffects.push({
      container, kind, active: false, age: 0, duration: 1,
      startScale: 1, endScale: 1, startAlpha: 1, endAlpha: 0,
      aspectX: 1, aspectY: 1, vx: 0, vy: 0, gravity: 0, rotationSpeed: 0,
    });
    this.freeCartoon[kind].push(index);
    this.cartoonLayer.addChild(container);
  }

  private spawnCartoon(kind: CartoonKind, position: Vec2, options: {
    duration: number;
    scale: readonly [number, number];
    colors: readonly [number, number];
    alpha: readonly [number, number];
    velocity?: readonly [number, number];
    gravity?: number;
    aspect?: readonly [number, number];
    rotation?: number;
    rotationSpeed?: number;
  }): void {
    const index = this.freeCartoon[kind].pop();
    if (index === undefined) return;
    const effect = this.cartoonEffects[index]!;
    const [outer, inner] = effect.container.children as Graphics[];
    outer!.tint = options.colors[0];
    inner!.tint = options.colors[1];
    effect.active = true;
    effect.age = 0;
    effect.duration = options.duration;
    effect.startScale = options.scale[0];
    effect.endScale = options.scale[1];
    effect.startAlpha = options.alpha[0];
    effect.endAlpha = options.alpha[1];
    effect.vx = options.velocity?.[0] ?? 0;
    effect.vy = options.velocity?.[1] ?? 0;
    effect.gravity = options.gravity ?? 0;
    effect.aspectX = options.aspect?.[0] ?? 1;
    effect.aspectY = options.aspect?.[1] ?? 1;
    effect.rotationSpeed = options.rotationSpeed ?? 0;
    effect.container.position.set(position.x, position.y);
    effect.container.rotation = options.rotation ?? 0;
    effect.container.scale.set(effect.startScale * effect.aspectX, effect.startScale * effect.aspectY);
    effect.container.alpha = effect.startAlpha;
    effect.container.visible = true;
  }

  private createDeathCloudEffect(): void {
    const container = new Container({ label: 'death-ko-cloud' });
    const cloud = new Container({ label: 'death-ko-body' });
    const outline = new Graphics({ context: DEATH_CLOUD_CONTEXT, label: 'death-ko-outline' });
    outline.tint = PALETTE.cartoonInk;
    const fill = new Graphics({ context: DEATH_CLOUD_CONTEXT, label: 'death-ko-fill' });
    fill.tint = PALETTE.cartoonSmokeLight;
    fill.scale.set(0.79, 0.76);
    fill.position.set(0, 0.02);
    const face = new Graphics({ context: DEATH_FACE_CONTEXT, label: 'death-ko-face' });
    face.tint = PALETTE.cartoonCream;
    const leftEye = new Graphics({ context: DEATH_X_CONTEXT, label: 'death-ko-eye' });
    const rightEye = new Graphics({ context: DEATH_X_CONTEXT, label: 'death-ko-eye' });
    leftEye.tint = PALETTE.cartoonInk;
    rightEye.tint = PALETTE.cartoonInk;
    leftEye.position.set(-0.34, -0.02);
    rightEye.position.set(0.34, -0.02);
    cloud.addChild(outline, fill, face, leftEye, rightEye);

    const wisps: [Container, Container] = [0, 1].map((index) => {
      const wisp = new Container({ label: 'death-ko-wisp' });
      const wispOutline = new Graphics(POP_CONTEXT);
      const wispFill = new Graphics(POP_CONTEXT);
      wispOutline.tint = PALETTE.cartoonInk;
      wispFill.tint = PALETTE.cartoonSmokeLight;
      wispFill.scale.set(0.68);
      wisp.addChild(wispOutline, wispFill);
      wisp.position.set(DEATH_WISP_X[index]!, -9 - index * 3);
      return wisp;
    }) as [Container, Container];

    container.addChild(cloud, ...wisps);
    container.visible = false;
    const index = this.deathClouds.length;
    this.deathClouds.push({ container, cloud, wisps, active: false, age: 0 });
    this.freeDeathClouds.push(index);
    this.deathOverlayLayer.addChild(container);
  }

  private spawnDeath(position: Vec2): void {
    const index = this.freeDeathClouds.pop();
    if (index === undefined) return;
    const effect = this.deathClouds[index]!;
    effect.active = true;
    effect.age = 0;
    effect.container.position.set(position.x, position.y - 22);
    effect.container.alpha = 1;
    effect.cloud.scale.set(15, 8);
    for (let wispIndex = 0; wispIndex < effect.wisps.length; wispIndex += 1) {
      const wisp = effect.wisps[wispIndex]!;
      wisp.position.set(DEATH_WISP_X[wispIndex]!, -9 - wispIndex * 3);
      wisp.scale.set(3);
      wisp.alpha = 0;
    }
    effect.container.visible = true;
  }

  private updateDeathClouds(dt: number): void {
    for (let index = 0; index < this.deathClouds.length; index += 1) {
      const effect = this.deathClouds[index]!;
      if (!effect.active) continue;
      effect.age += dt;
      if (effect.age >= DEATH_CLOUD_DURATION) {
        effect.active = false;
        effect.container.visible = false;
        this.freeDeathClouds.push(index);
        continue;
      }

      const popT = Math.min(1, effect.age / DEATH_CLOUD_POP_DURATION);
      const popEase = 1 - Math.pow(1 - popT, 3);
      const fadeT = effect.age <= DEATH_CLOUD_FADE_START
        ? 0
        : (effect.age - DEATH_CLOUD_FADE_START) / (DEATH_CLOUD_DURATION - DEATH_CLOUD_FADE_START);
      const shrink = 1 - fadeT * 0.12;
      effect.cloud.scale.set(
        (15 + (27 - 15) * popEase) * shrink,
        (8 + (21 - 8) * popEase) * shrink,
      );
      effect.container.y -= 29 * dt;
      effect.container.alpha = 1 - fadeT;

      for (let wispIndex = 0; wispIndex < effect.wisps.length; wispIndex += 1) {
        const wisp = effect.wisps[wispIndex]!;
        const delay = 0.035 + wispIndex * 0.035;
        const wispT = Math.max(0, Math.min(1, (effect.age - delay) / 0.3));
        const wispScale = 3 + wispT * 5;
        wisp.position.x = DEATH_WISP_X[wispIndex]! + (wispIndex === 0 ? -1 : 1) * wispT * 3;
        wisp.position.y = -9 - wispIndex * 3 - wispT * 18;
        wisp.scale.set(wispScale, wispScale * 0.82);
        wisp.alpha = Math.sin(wispT * Math.PI) * 0.72;
      }
    }
  }

  private spawnRing(position: Vec2, startRadius: number, endRadius: number, duration: number, color: number, width: number): void {
    this.spawnTimed('ring', position, duration, startRadius, endRadius, color, Math.min(1, 0.5 + width * 0.04));
  }

  private spawnTimed(kind: 'disc' | 'ring', position: Vec2, duration: number, startScale: number, endScale: number, color: number, alpha: number): void {
    const pool = kind === 'disc' ? this.freeDiscs : this.freeRings;
    const index = pool.pop();
    if (index === undefined) return;
    const effect = this.timedGraphics[index]!;
    effect.active = true;
    effect.age = 0;
    effect.duration = duration;
    effect.startScale = startScale;
    effect.endScale = endScale;
    effect.startAlpha = alpha;
    effect.graphics.position.set(position.x, position.y);
    effect.graphics.scale.set(startScale);
    effect.graphics.tint = color;
    effect.graphics.alpha = alpha;
    effect.graphics.visible = true;
  }
}
