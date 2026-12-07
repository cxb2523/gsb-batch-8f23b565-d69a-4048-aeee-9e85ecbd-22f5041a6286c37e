import {
  Container,
  FillGradient,
  Graphics,
  GraphicsContext,
  Sprite,
  Texture,
  type Renderer as PixiRenderer,
} from 'pixi.js';
import type { Vec2 } from '@hookblast/game-core';
import { PALETTE } from './palette';

const MAX_SPARKS = 8;
const GOLD_STARS = 3;
const TAU = Math.PI * 2;
const SPARK_PHASE = [0, 0.54, 0.18, 0.76, 0.35, 0.9, 0.46, 0.66] as const;
const SPARK_X = [-24, 20, -10, 28, -29, 10, -18, 24] as const;

const SPARK_OUTER = new GraphicsContext()
  .roundRect(-0.72, -1.3, 1.44, 2.6, 0.62)
  .fill(0xffffff);
const SPARK_INNER = new GraphicsContext()
  .roundRect(-0.43, -0.92, 0.86, 1.84, 0.4)
  .fill(0xffffff);
const SPARK_HIGHLIGHT = new GraphicsContext().circle(-0.16, -0.42, 0.17).fill(0xffffff);
const STAR_OUTER = new GraphicsContext().star(0, 0, 5, 1, 0.5).fill(0xffffff);
const STAR_INNER = new GraphicsContext().star(0, 0, 5, 0.72, 0.34).fill(0xffffff);

export type StreakTier = 0 | 1 | 2 | 3;

export interface StreakArtTextures {
  glow: Texture;
}

export function createStreakGlowTexture(renderer: Pick<PixiRenderer, 'generateTexture'>): Texture {
  const gradient = new FillGradient({
    type: 'radial',
    center: { x: 0.5, y: 0.5 },
    innerRadius: 0,
    outerCenter: { x: 0.5, y: 0.5 },
    outerRadius: 0.5,
    colorStops: [
      { offset: 0, color: 'rgba(255,255,255,0.94)' },
      { offset: 0.34, color: 'rgba(255,255,255,0.58)' },
      { offset: 0.72, color: 'rgba(255,255,255,0.2)' },
      { offset: 1, color: 'rgba(255,255,255,0)' },
    ],
  });
  const source = new Graphics().circle(64, 64, 64).fill(gradient);
  const texture = renderer.generateTexture(source);
  texture.source.scaleMode = 'linear';
  source.destroy();
  return texture;
}

export function streakTierFor(streak: number): StreakTier {
  if (streak < 2) return 0;
  if (streak < 4) return 1;
  if (streak < 8) return 2;
  return 3;
}

export function streakColorForTier(tier: StreakTier): number {
  if (tier === 1) return PALETTE.streakRising;
  if (tier === 2) return PALETTE.streakHot;
  if (tier === 3) return PALETTE.streakExtreme;
  return PALETTE.cartoonSmokeLight;
}

interface StreakSpark {
  container: Container;
  inner: Graphics;
  highlight: Graphics;
}

interface StreakStar {
  container: Container;
  inner: Graphics;
}

export interface StreakViewState {
  streak: number;
  alive: boolean;
  velocity: Vec2;
  now: number;
}

export class StreakView {
  readonly rear = new Container({ label: 'player-streak-rear' });
  readonly front = new Container({ label: 'player-streak-front' });
  readonly sparks: StreakSpark[] = [];
  readonly stars: StreakStar[] = [];
  readonly glow: Sprite;
  readonly coreGlow: Sprite;
  private tier: StreakTier = 0;
  private entryStartedAt = 0;

  constructor(textures: StreakArtTextures) {
    this.glow = new Sprite({ texture: textures.glow, label: 'streak-glow' });
    this.coreGlow = new Sprite({ texture: textures.glow, label: 'streak-core-glow' });
    for (const sprite of [this.glow, this.coreGlow]) {
      sprite.anchor.set(0.5);
      sprite.blendMode = 'add';
    }
    this.rear.addChild(this.glow, this.coreGlow);

    for (let index = 0; index < MAX_SPARKS; index += 1) {
      const container = new Container({ label: `streak-spark-${index}` });
      const outer = new Graphics(SPARK_OUTER);
      const inner = new Graphics(SPARK_INNER);
      const highlight = new Graphics(SPARK_HIGHLIGHT);
      outer.tint = PALETTE.cartoonInk;
      highlight.tint = PALETTE.cartoonCream;
      container.addChild(outer, inner, highlight);
      this.sparks.push({ container, inner, highlight });
      this.front.addChild(container);
    }

    for (let index = 0; index < GOLD_STARS; index += 1) {
      const container = new Container({ label: `streak-star-${index}` });
      const outer = new Graphics(STAR_OUTER);
      const inner = new Graphics(STAR_INNER);
      outer.tint = PALETTE.cartoonInk;
      inner.tint = PALETTE.streakExtreme;
      container.addChild(outer, inner);
      container.visible = false;
      this.stars.push({ container, inner });
      this.front.addChild(container);
    }
    this.setVisible(false);
  }

  reset(): void {
    this.tier = 0;
    this.entryStartedAt = 0;
    this.setVisible(false);
  }

  update(state: StreakViewState): void {
    const nextTier = streakTierFor(state.streak);
    const visible = state.alive && nextTier > 0;
    this.setVisible(visible);
    if (!visible) {
      this.tier = 0;
      return;
    }
    if (nextTier !== this.tier) {
      this.tier = nextTier;
      this.entryStartedAt = state.now;
    }

    const seconds = state.now / 1000;
    const color = streakColorForTier(this.tier);
    const baseSize = this.tier === 1 ? 112 : this.tier === 2 ? 136 : 158;
    const baseAlpha = this.tier === 1 ? 0.3 : this.tier === 2 ? 0.38 : 0.48;
    const entryProgress = Math.min(1, Math.max(0, state.now - this.entryStartedAt) / 320);
    const entryPop = 1 + (1 - entryProgress) * 0.3;
    const breath = 1 + Math.sin(seconds * 3.7) * 0.045;
    const glowSize = baseSize * breath * entryPop;
    this.glow.tint = color;
    this.glow.alpha = baseAlpha;
    this.glow.width = glowSize;
    this.glow.height = glowSize * 0.9;
    this.coreGlow.visible = this.tier === 3;
    this.coreGlow.tint = PALETTE.cartoonCream;
    this.coreGlow.alpha = 0.26;
    this.coreGlow.width = glowSize * 0.58;
    this.coreGlow.height = glowSize * 0.52;

    const sparkCount = this.tier === 1 ? 4 : this.tier === 2 ? 6 : 8;
    const velocityLean = Math.max(-13, Math.min(13, -state.velocity.x * 0.018));
    const verticalLean = Math.max(-7, Math.min(7, -state.velocity.y * 0.009));
    for (let index = 0; index < this.sparks.length; index += 1) {
      const spark = this.sparks[index]!;
      const active = index < sparkCount;
      spark.container.visible = active;
      if (!active) continue;
      const phase = (seconds * (0.72 + index % 3 * 0.08) + SPARK_PHASE[index]!) % 1;
      const fade = Math.sin(phase * Math.PI);
      const sideWobble = Math.sin(seconds * 2.4 + index * 1.7) * 5;
      spark.container.position.set(
        SPARK_X[index]! + sideWobble + velocityLean * phase,
        25 - phase * (72 + (this.tier - 1) * 8) + verticalLean * phase,
      );
      const scale = (4.8 + this.tier * 0.45 + index % 2 * 0.35) * (0.82 + fade * 0.26);
      spark.container.scale.set(scale, scale * (1 + phase * 0.18));
      spark.container.rotation = (index % 2 === 0 ? -0.28 : 0.28) + Math.sin(seconds * 2 + index) * 0.18;
      spark.container.alpha = 0.3 + fade * 0.7;
      spark.inner.tint = color;
      spark.highlight.visible = this.tier > 1 || index % 2 === 0;
    }

    for (let index = 0; index < this.stars.length; index += 1) {
      const star = this.stars[index]!;
      star.container.visible = this.tier === 3;
      if (this.tier !== 3) continue;
      const angle = seconds * 1.35 + index / GOLD_STARS * TAU;
      star.container.position.set(Math.cos(angle) * 48, -10 + Math.sin(angle) * 38);
      const scale = 8.5 + Math.sin(seconds * 3 + index) * 0.7;
      star.container.scale.set(scale);
      star.container.rotation = -angle * 0.38;
      star.inner.tint = index === 1 ? PALETTE.cartoonCream : PALETTE.streakExtreme;
    }
  }

  destroy(): void {
    this.rear.destroy({ children: true });
    this.front.destroy({ children: true });
  }

  private setVisible(visible: boolean): void {
    this.rear.visible = visible;
    this.front.visible = visible;
  }
}
