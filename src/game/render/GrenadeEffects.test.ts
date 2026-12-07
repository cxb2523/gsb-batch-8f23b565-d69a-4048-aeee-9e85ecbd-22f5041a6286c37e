/** @vitest-environment happy-dom */
import { CHARACTER_THEMES } from '@hookblast/game-core';
import { describe, expect, it } from 'vitest';
import { Graphics, Texture } from 'pixi.js';
import {
  GRENADE_AFTERIMAGES,
  GRENADE_SMOKE_PUFFS,
  GrenadeView,
  type GrenadeArtTextures,
} from './GrenadeView';
import { EffectsLayer } from './EffectsLayer';
import { PALETTE } from './palette';

const textures: GrenadeArtTextures = { idle: Texture.WHITE, active: Texture.EMPTY };
const grenade = {
  id: 1,
  ownerId: 1,
  position: { x: 400, y: 300 },
  velocity: { x: 800, y: -100 },
  fuse: 1,
};

describe('grenade visual lifecycle', () => {
  it('keeps shared bomb textures alive after a previous view is destroyed', () => {
    const first = new GrenadeView(textures);
    first.update(grenade, 0, 0x6cf6ff, true);
    expect(first.bomb.texture).toBe(textures.idle);
    first.destroy();

    const replacement = new GrenadeView(textures);
    replacement.update({ ...grenade, id: 2 }, 16, 0x6cf6ff, true);
    expect(replacement.bomb.texture).toBe(textures.idle);
    expect(replacement.bomb.width).toBeGreaterThan(0);
  });

  it('switches to the active bomb frame as the fuse flashes', () => {
    const view = new GrenadeView(textures);
    view.update({ ...grenade, fuse: 0.1 }, 0, 0x6cf6ff, true);
    expect(view.bomb.texture).toBe(textures.active);
    view.update({ ...grenade, fuse: 0.1 }, 100, 0x6cf6ff, true);
    expect(view.bomb.texture).toBe(textures.idle);
    view.destroy();
  });

  it('keeps owner color on an outlined badge and marks the local grenade', () => {
    const view = new GrenadeView(textures);
    view.update(grenade, 0, 0x6cf6ff, true);
    expect((view.ownerBadge.children[0] as Graphics).tint).toBe(PALETTE.cartoonInk);
    expect((view.ownerBadge.children[1] as Graphics).tint).toBe(0x6cf6ff);
    expect(view.ownerBadge.children[2]!.visible).toBe(true);
    view.update(grenade, 16, undefined, false);
    expect((view.ownerBadge.children[1] as Graphics).tint).toBe(0x6cf6ff);
    expect(view.ownerBadge.children[2]!.visible).toBe(false);
    view.destroy();
  });

  it('spins by distance and reuses capped smoke and afterimage pools', () => {
    const view = new GrenadeView(textures);
    const trailChildCount = view.trail.children.length;
    view.update(grenade, 0, 0x6cf6ff, true);
    view.update({ ...grenade, position: { x: 414, y: 300 } }, 16, 0x6cf6ff, true);
    expect(view.core.rotation).not.toBe(0);
    expect(view.afterimages).toHaveLength(GRENADE_AFTERIMAGES);
    expect(view.afterimages.filter((ghost) => ghost.visible)).toHaveLength(1);
    expect(view.trail.children.slice(GRENADE_AFTERIMAGES).filter((puff) => puff.visible)).toHaveLength(1);
    expect(view.trail.children).toHaveLength(GRENADE_AFTERIMAGES + GRENADE_SMOKE_PUFFS);

    for (let i = 1; i <= 6; i += 1) {
      view.update({ ...grenade, position: { x: 414, y: 300 }, velocity: { x: 0, y: 0 } }, 16 + i * 100, 0x6cf6ff, true);
    }
    expect(view.trail.children.slice(GRENADE_AFTERIMAGES).every((puff) => !puff.visible)).toBe(true);
    expect(view.trail.children).toHaveLength(trailChildCount);
    view.destroy();
  });

  it('adds bounded owner-theme accents while keeping most smoke neutral', () => {
    const theme = CHARACTER_THEMES[1];
    const view = new GrenadeView(textures);
    view.update(grenade, 0, theme.primary, false);
    for (let i = 1; i <= 8; i += 1) {
      view.update({ ...grenade, position: { x: 400 + i * 14, y: 300 } }, i * 16, undefined, false);
    }
    const smoke = view.trail.children.slice(GRENADE_AFTERIMAGES) as import('pixi.js').Container[];
    const innerTints = smoke.filter((puff) => puff.visible).map((puff) => (puff.children[1] as Graphics).tint);
    expect(innerTints).toContain(theme.shade);
    expect(innerTints).toContain(theme.highlight);
    expect(innerTints.some((tint) => tint === PALETTE.cartoonSmoke || tint === PALETTE.cartoonSmokeLight)).toBe(true);
    expect(view.afterimages.every((ghost) => ghost.tint === 0xffffff)).toBe(true);
    view.destroy();
  });

  it('pools outlined explosion, smoke, shockwave, and debris geometry', () => {
    const effects = new EffectsLayer();
    const poolSize = effects.cartoonLayer.children.length;
    effects.handleEvent({
      event: { id: 1, tick: 1, type: 'explosion', position: { x: 400, y: 300 }, ownerId: 1, spawnSequence: 1 },
    });
    expect(effects.cartoonLayer.children.filter((child) => child.visible).length).toBeGreaterThanOrEqual(19);
    expect(effects.children.filter((child) => child.visible).length).toBeGreaterThanOrEqual(2);
    effects.update(0.05);
    expect(effects.cartoonLayer.children.filter((child) => child.visible).length).toBeGreaterThanOrEqual(19);
    effects.update(1);
    expect(effects.cartoonLayer.children.every((child) => !child.visible)).toBe(true);

    effects.handleEvent({
      event: { id: 2, tick: 2, type: 'explosion', position: { x: 420, y: 300 }, ownerId: 1, spawnSequence: 2 },
    });
    expect(effects.cartoonLayer.children).toHaveLength(poolSize);
  });

  it.each(CHARACTER_THEMES)('colors $id explosion accents while keeping neutral forms', (theme) => {
    const effects = new EffectsLayer();
    effects.handleEvent({
      event: { id: 1, tick: 1, type: 'explosion', position: { x: 400, y: 300 }, ownerId: 1, spawnSequence: 1 },
      playerColor: theme.primary,
    });
    const active = (label: string) => effects.cartoonLayer.children.filter(
      (child) => child.visible && child.label === label,
    ) as import('pixi.js').Container[];
    expect((active('cartoon-burst')[0]!.children[1] as Graphics).tint).toBe(theme.primary);
    expect((active('cartoon-shockwave')[0]!.children[1] as Graphics).tint).toBe(theme.highlight);
    expect(active('cartoon-debris').map((piece) => (piece.children[1] as Graphics).tint))
      .toEqual(expect.arrayContaining([theme.primary, theme.shade]));
    expect((active('cartoon-pop')[0]!.children[1] as Graphics).tint).toBe(PALETTE.cartoonCream);
    expect(active('cartoon-smoke').every((puff) => {
      const tint = (puff.children[1] as Graphics).tint;
      return tint === PALETTE.cartoonSmoke || tint === PALETTE.cartoonSmokeLight;
    })).toBe(true);
    expect(effects.particles.children.filter((spark) => spark.visible).every(
      (spark) => spark.tint === theme.highlight || spark.tint === PALETTE.flash,
    )).toBe(true);
  });

  it('uses warm explosion accents when owner color is unavailable', () => {
    const effects = new EffectsLayer();
    effects.handleEvent({
      event: { id: 1, tick: 1, type: 'explosion', position: { x: 400, y: 300 }, ownerId: 99, spawnSequence: 1 },
    });
    const burst = effects.cartoonLayer.children.find((child) => child.visible && child.label === 'cartoon-burst')!;
    const shockwave = effects.cartoonLayer.children.find(
      (child) => child.visible && child.label === 'cartoon-shockwave',
    )!;
    expect((burst.children[1] as Graphics).tint).toBe(PALETTE.cartoonOrange);
    expect((shockwave.children[1] as Graphics).tint).toBe(PALETTE.cartoonYellow);
  });

  it.each(CHARACTER_THEMES)('uses the same neutral KO cloud for $id victims', (theme) => {
    const effects = new EffectsLayer();
    effects.handleEvent({
      event: { id: 5, tick: 5, type: 'death', victimId: 1, position: { x: 120, y: 80 } },
      playerColor: theme.primary,
    });
    const activeClouds = effects.deathOverlayLayer.children.filter((child) => child.visible);
    expect(activeClouds).toHaveLength(1);
    const cloud = activeClouds[0]!;
    expect(cloud.label).toBe('death-ko-cloud');
    expect(cloud.children.filter((child) => child.label === 'death-ko-wisp')).toHaveLength(2);
    const body = cloud.children.find((child) => child.label === 'death-ko-body')!;
    expect(body.children.filter((child) => child.label === 'death-ko-eye')).toHaveLength(2);
    expect((body.children.find((child) => child.label === 'death-ko-outline') as Graphics).tint)
      .toBe(PALETTE.cartoonInk);
    expect((body.children.find((child) => child.label === 'death-ko-fill') as Graphics).tint)
      .toBe(PALETTE.cartoonSmokeLight);
    expect((body.children.find((child) => child.label === 'death-ko-face') as Graphics).tint)
      .toBe(PALETTE.cartoonCream);
    expect(body.children.filter((child) => child.label === 'death-ko-eye').every(
      (eye) => (eye as Graphics).tint === PALETTE.cartoonInk,
    )).toBe(true);
    expect(effects.cartoonLayer.children.every((child) => !child.visible)).toBe(true);
    expect(effects.particles.children.every((particle) => !particle.visible)).toBe(true);
    expect(effects.children.every((child) => child === effects.particles || !child.visible)).toBe(true);
  });

  it('floats, fades late, and reuses the KO-cloud pool without victim data', () => {
    const effects = new EffectsLayer();
    const poolSize = effects.deathOverlayLayer.children.length;
    const death = {
      event: { id: 9, tick: 9, type: 'death' as const, victimId: 99, position: { x: 20, y: 30 } },
    };
    effects.handleEvent(death);
    const cloud = effects.deathOverlayLayer.children.find((child) => child.visible)!;
    const body = cloud.children.find((child) => child.label === 'death-ko-body')!;
    const startY = cloud.y;
    expect(body.scale.x).toBe(15);
    expect(body.scale.y).toBe(8);

    effects.update(0.08);
    expect(body.scale.x).toBeCloseTo(27);
    expect(body.scale.y).toBeCloseTo(21);
    expect(cloud.y).toBeLessThan(startY);
    expect(cloud.alpha).toBe(1);
    effects.update(0.23);
    expect(cloud.alpha).toBeLessThan(1);
    expect(cloud.visible).toBe(true);
    effects.update(0.18);
    expect(effects.deathOverlayLayer.children.every((child) => !child.visible)).toBe(true);

    effects.handleEvent(death);
    const reused = effects.deathOverlayLayer.children.find((child) => child.visible)!;
    expect(reused).toBe(cloud);
    expect(reused.position.x).toBe(20);
    expect(reused.position.y).toBe(8);
    expect(effects.deathOverlayLayer.children).toHaveLength(poolSize);
  });

  it('keeps KO cloud visible above a simultaneous grenade explosion', () => {
    const effects = new EffectsLayer();
    const position = { x: 40, y: 50 };
    effects.handleEvent({
      event: { id: 10, tick: 10, type: 'explosion', position, ownerId: 1, spawnSequence: 1 },
      playerColor: CHARACTER_THEMES[0].primary,
    });
    effects.handleEvent({ event: { id: 11, tick: 10, type: 'death', victimId: 2, position } });
    expect(effects.cartoonLayer.children.some((child) => child.visible)).toBe(true);
    expect(effects.deathOverlayLayer.children.filter((child) => child.visible)).toHaveLength(1);
    expect(effects.particles.children.some((particle) => particle.visible)).toBe(true);
  });

  it('pools distinct normal-rendered shield-hit and streak milestone effects', () => {
    const effects = new EffectsLayer();
    const poolSize = effects.cartoonLayer.children.length;
    effects.handleEvent({
      event: { id: 1, tick: 1, type: 'shieldHit', playerId: 1, attackerId: 2, position: { x: 20, y: 30 } },
    });
    const activeShield = effects.cartoonLayer.children.filter((child) => child.visible);
    expect(activeShield.filter((child) => child.label === 'cartoon-burst')).toHaveLength(1);
    expect(activeShield.filter((child) => child.label === 'cartoon-debris')).toHaveLength(3);
    expect((activeShield.find((child) => child.label === 'cartoon-burst')!.children[1] as Graphics).tint)
      .toBe(PALETTE.shieldMain);
    expect(effects.particles.children.every((child) => !child.visible)).toBe(true);

    effects.update(1);
    expect(effects.cartoonLayer.children.every((child) => !child.visible)).toBe(true);
    effects.handleEvent({
      event: { id: 2, tick: 2, type: 'streak', playerId: 1, position: { x: 20, y: 30 } },
      playerPosition: { x: 20, y: 30 },
      playerStreak: 8,
    });
    const activeStreak = effects.cartoonLayer.children.filter((child) => child.visible);
    expect(activeStreak.filter((child) => child.label === 'cartoon-burst')).toHaveLength(1);
    expect(activeStreak.filter((child) => child.label === 'cartoon-pop')).toHaveLength(1);
    expect(activeStreak.filter((child) => child.label === 'cartoon-debris')).toHaveLength(8);
    expect((activeStreak.find((child) => child.label === 'cartoon-burst')!.children[1] as Graphics).tint)
      .toBe(PALETTE.streakExtreme);
    expect(effects.cartoonLayer.children).toHaveLength(poolSize);
    expect(effects.particles.children.every((child) => !child.visible)).toBe(true);
    effects.update(1);
    expect(effects.cartoonLayer.children.every((child) => !child.visible)).toBe(true);
  });
});
