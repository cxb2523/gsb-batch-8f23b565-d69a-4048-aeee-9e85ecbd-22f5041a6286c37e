import { Container, FillGradient, Graphics, Sprite, Texture, type Renderer as PixiRenderer } from 'pixi.js';
import type { Vec2 } from '@hookblast/game-core';

/** Radii are world units. `scale: [startRadius, endRadius]`, `alpha: [start, end]`. */
export interface BurstOptions {
  position: Vec2;
  count: number;
  colors: readonly number[];
  speed: readonly [number, number];
  life: readonly [number, number];
  scale: readonly [number, number];
  alpha: readonly [number, number];
  gravity?: number;
  drag?: number;
  direction?: Vec2;
  spread?: number;
  additive?: boolean;
  chunk?: boolean;
}

interface Particle {
  sprite: Sprite;
  vx: number;
  vy: number;
  age: number;
  life: number;
  gravity: number;
  drag: number;
  startScale: number;
  endScale: number;
  startAlpha: number;
  endAlpha: number;
  active: boolean;
}

const MAX_PARTICLES = 600;
const TWO_PI = Math.PI * 2;

function randomBetween(range: readonly [number, number]): number {
  return range[0] + Math.random() * (range[1] - range[0]);
}

export class ParticleSystem extends Container {
  private readonly particles: Particle[] = [];
  private readonly freeIndices: number[] = [];
  private softTexture: Texture = Texture.WHITE;
  private initialized = false;
  private particleLimit = MAX_PARTICLES;
  private activeCount = 0;

  setLimit(limit: number): void { this.particleLimit = Math.max(0, Math.min(MAX_PARTICLES, Math.floor(limit))); }

  init(renderer: PixiRenderer): void {
    if (this.initialized) return;
    this.initialized = true;
    const gradient = new FillGradient({
      type: 'radial',
      center: { x: 0.5, y: 0.5 },
      innerRadius: 0,
      outerCenter: { x: 0.5, y: 0.5 },
      outerRadius: 0.5,
      colorStops: [
        { offset: 0, color: 'rgba(255,255,255,1)' },
        { offset: 0.45, color: 'rgba(255,255,255,0.55)' },
        { offset: 1, color: 'rgba(255,255,255,0)' },
      ],
    });
    const soft = new Graphics().circle(32, 32, 32).fill(gradient);
    this.softTexture = renderer.generateTexture(soft);
    soft.destroy();
  }

  spawnBurst(options: BurstOptions): void {
    const spread = options.spread ?? TWO_PI;
    const baseAngle = options.direction ? Math.atan2(options.direction.y, options.direction.x) : 0;
    for (let i = 0; i < options.count; i += 1) {
      const particle = this.nextParticle(options.chunk ?? false, options.additive ?? false);
      if (!particle) return;
      const angle = options.direction ? baseAngle + (Math.random() - 0.5) * spread : Math.random() * TWO_PI;
      const speed = randomBetween(options.speed);
      const startRadius = options.scale[0] * (0.7 + Math.random() * 0.6);
      const endRadius = options.scale[0] > 0 ? options.scale[1] * (startRadius / options.scale[0]) : options.scale[1];
      const scaleFactor = options.chunk ? 2 : 1 / 32;
      particle.sprite.position.set(options.position.x, options.position.y);
      particle.sprite.tint = options.colors[Math.floor(Math.random() * options.colors.length)];
      particle.vx = Math.cos(angle) * speed;
      particle.vy = Math.sin(angle) * speed;
      particle.age = 0;
      particle.life = randomBetween(options.life);
      particle.gravity = options.gravity ?? 0;
      particle.drag = options.drag ?? 1;
      particle.startScale = startRadius * scaleFactor;
      particle.endScale = endRadius * scaleFactor;
      particle.startAlpha = options.alpha[0];
      particle.endAlpha = options.alpha[1];
      particle.active = true;
      this.activeCount += 1;
      particle.sprite.visible = true;
    }
  }

  update(dt: number): void {
    for (let index = 0; index < this.particles.length; index += 1) {
      const particle = this.particles[index]!;
      if (!particle.active) continue;
      particle.age += dt;
      if (particle.age >= particle.life) {
        particle.active = false;
        this.activeCount -= 1;
        particle.sprite.visible = false;
        this.freeIndices.push(index);
        continue;
      }
      const t = particle.age / particle.life;
      particle.vy += particle.gravity * dt;
      particle.vx *= particle.drag;
      particle.vy *= particle.drag;
      particle.sprite.position.x += particle.vx * dt;
      particle.sprite.position.y += particle.vy * dt;
      particle.sprite.scale.set(particle.startScale + (particle.endScale - particle.startScale) * t);
      particle.sprite.alpha = particle.startAlpha + (particle.endAlpha - particle.startAlpha) * t;
    }
  }

  clear(): void {
    this.freeIndices.length = 0;
    this.activeCount = 0;
    for (let index = 0; index < this.particles.length; index += 1) {
      const particle = this.particles[index]!;
      particle.active = false;
      particle.sprite.visible = false;
      this.freeIndices.push(index);
    }
  }

  private nextParticle(chunk: boolean, additive: boolean): Particle | undefined {
    if (this.activeCount >= this.particleLimit) return undefined;
    const freeIndex = this.freeIndices.pop();
    let particle = freeIndex === undefined ? undefined : this.particles[freeIndex];
    if (!particle) {
      if (this.particles.length >= this.particleLimit) return undefined;
      const sprite = new Sprite(this.softTexture);
      sprite.anchor.set(0.5);
      sprite.visible = false;
      this.addChild(sprite);
      particle = {
        sprite,
        vx: 0, vy: 0, age: 0, life: 1,
        gravity: 0, drag: 1,
        startScale: 1, endScale: 1,
        startAlpha: 1, endAlpha: 0,
        active: false,
      };
      this.particles.push(particle);
    }
    particle.sprite.texture = chunk ? Texture.WHITE : this.softTexture;
    particle.sprite.blendMode = additive ? 'add' : 'normal';
    return particle;
  }
}
