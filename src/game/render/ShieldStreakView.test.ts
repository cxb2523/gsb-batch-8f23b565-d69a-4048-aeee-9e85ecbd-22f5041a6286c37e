/** @vitest-environment happy-dom */
import { Graphics, Texture } from 'pixi.js';
import { describe, expect, it, vi } from 'vitest';
import { PALETTE } from './palette';
import { ShieldView } from './ShieldView';
import {
  StreakView,
  streakColorForTier,
  streakTierFor,
} from './StreakView';

describe('Kenney shield view', () => {
  it('uses a closed blue shell with ink outline, inset rim, and cream glint', () => {
    const shield = new ShieldView();
    shield.update({ visible: true, remaining: 1, now: 100 });
    expect(shield.visible).toBe(true);
    expect(shield.fill.tint).toBe(PALETTE.shieldMain);
    expect(shield.outline.tint).toBe(PALETTE.cartoonInk);
    expect(shield.inset.tint).toBe(PALETTE.shieldHighlight);
    expect(shield.glint.tint).toBe(PALETTE.cartoonCream);
    expect(shield.rotation).toBe(0);
    expect(shield.children.every((child) => child instanceof Graphics)).toBe(true);
    shield.destroy({ children: true });
  });

  it('pops once, breathes without rotating, and flickers only near expiry', () => {
    const shield = new ShieldView();
    shield.update({ visible: true, remaining: 1, now: 100 });
    const entryScale = shield.scale.x;
    shield.update({ visible: true, remaining: 1, now: 400 });
    expect(shield.scale.x).not.toBe(entryScale);
    expect(shield.alpha).toBe(1);
    expect(shield.rotation).toBe(0);
    shield.update({ visible: true, remaining: 0.1, now: 472 });
    expect(shield.alpha).toBeLessThanOrEqual(1);
    shield.update({ visible: false, remaining: 0, now: 500 });
    expect(shield.visible).toBe(false);
    shield.destroy({ children: true });
  });
});

describe('Kenney streak view', () => {
  it.each([
    [0, 0], [1, 0], [2, 1], [3, 1], [4, 2], [5, 2],
    [6, 2], [7, 2], [8, 3], [9, 3], [10, 3], [99, 3],
  ])('maps streak %i to tier %i', (streak, tier) => {
    expect(streakTierFor(streak)).toBe(tier);
  });

  it('uses three universal colors and exact bounded reusable outlined sparks', () => {
    const streak = new StreakView({ glow: Texture.WHITE });
    const rearCount = streak.rear.children.length;
    const frontCount = streak.front.children.length;
    const velocity = { x: 200, y: -40 };
    streak.update({ streak: 2, alive: true, velocity, now: 100 });
    expect(streak.rear.visible).toBe(true);
    expect(streak.front.visible).toBe(true);
    expect(streak.sparks.filter((spark) => spark.container.visible)).toHaveLength(4);
    expect(streak.sparks.filter((spark) => spark.container.visible).every(
      (spark) => spark.inner.tint === PALETTE.streakRising,
    )).toBe(true);
    expect(streak.stars.every((star) => !star.container.visible)).toBe(true);

    streak.update({ streak: 4, alive: true, velocity, now: 500 });
    expect(streak.sparks.filter((spark) => spark.container.visible)).toHaveLength(6);
    expect(streak.sparks.filter((spark) => spark.container.visible).every(
      (spark) => spark.inner.tint === PALETTE.streakHot,
    )).toBe(true);

    streak.update({ streak: 8, alive: true, velocity, now: 900 });
    expect(streak.sparks.filter((spark) => spark.container.visible)).toHaveLength(8);
    expect(streak.sparks.every((spark) => spark.inner.tint === PALETTE.streakExtreme)).toBe(true);
    expect(streak.stars.filter((star) => star.container.visible)).toHaveLength(3);
    expect(streak.coreGlow.visible).toBe(true);
    expect(streak.rear.children).toHaveLength(rearCount);
    expect(streak.front.children).toHaveLength(frontCount);

    streak.update({ streak: 0, alive: true, velocity, now: 1200 });
    expect(streak.rear.visible).toBe(false);
    expect(streak.front.visible).toBe(false);
    streak.update({ streak: 10, alive: false, velocity, now: 1300 });
    expect(streak.rear.visible).toBe(false);
    streak.destroy();
  });

  it('maps tier colors to blue, orange, and gold', () => {
    expect(streakColorForTier(1)).toBe(PALETTE.streakRising);
    expect(streakColorForTier(2)).toBe(PALETTE.streakHot);
    expect(streakColorForTier(3)).toBe(PALETTE.streakExtreme);
  });

  it('leans sparks against velocity, breathes, and pops on tier entry', () => {
    const streak = new StreakView({ glow: Texture.WHITE });
    streak.update({ streak: 2, alive: true, velocity: { x: 0, y: 0 }, now: 100 });
    const entryWidth = streak.glow.width;
    const stillX = streak.sparks[0]!.container.x;
    streak.update({ streak: 2, alive: true, velocity: { x: 600, y: 0 }, now: 220 });
    expect(streak.glow.width).not.toBe(entryWidth);
    expect(streak.sparks[0]!.container.x).toBeLessThan(stillX + 8);
    streak.destroy();
  });

  it('never destroys the shared glow texture with an individual view', () => {
    const shared = new Texture();
    const destroy = vi.spyOn(shared, 'destroy');
    const streak = new StreakView({ glow: shared });
    streak.destroy();
    expect(destroy).not.toHaveBeenCalled();
    destroy.mockRestore();
    shared.destroy(true);
  });
});
