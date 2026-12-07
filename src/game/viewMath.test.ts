import { describe, expect, it } from 'vitest';
import {
  addCameraShakeTrauma,
  calculateCrosshairPosition,
  calculateSpeedZoom,
  calculateViewTransform,
  createCameraShake,
  resolvePointerAim,
  sampleCameraShake,
  screenDeltaToWorld,
  screenToWorld,
  smoothCameraZoom,
  updateCameraShake,
  updateRelativeAim,
  worldToScreen,
  updateVisibleWorldBounds,
} from './viewMath';

describe('view transform', () => {
  it('centers exactly on focus position at responsive zoom', () => {
    const transform = calculateViewTransform({ x: 1_200, y: 800 }, { x: 400, y: 250 }, 1.5);
    expect(transform).toMatchObject({ centerX: 600, centerY: 400, pivotX: 400, pivotY: 250, scale: 1.5, rotation: 0 });
    expect(screenToWorld(transform, { x: 600, y: 400 })).toEqual({ x: 400, y: 250 });
    const screen = worldToScreen(transform, { x: 430, y: 270 });
    const roundTrip = screenToWorld(transform, screen);
    expect(roundTrip.x).toBeCloseTo(430, 8);
    expect(roundTrip.y).toBeCloseTo(270, 8);
  });

  it('zooms out only at high speed and eases toward target', () => {
    expect(calculateSpeedZoom(1, 649)).toBe(1);
    expect(calculateSpeedZoom(1, 1_700)).toBeCloseTo(0.84, 5);
    expect(calculateSpeedZoom(2, 1_700)).toBeCloseTo(1.68, 5);
    const eased = smoothCameraZoom(1, 0.84, 1 / 60);
    expect(eased).toBeLessThan(1);
    expect(eased).toBeGreaterThan(0.84);
  });

  it('applies only explicit shake offset', () => {
    const transform = calculateViewTransform({ x: 1_000, y: 600 }, { x: 100, y: 200 }, 2, { x: 7, y: -4, rotation: 0 });
    expect(screenToWorld(transform, { x: 507, y: 296 })).toEqual({ x: 100, y: 200 });
  });

  it('round-trips points through rotation', () => {
    const transform = calculateViewTransform({ x: 1_000, y: 600 }, { x: 320, y: -140 }, 1.25, { x: 3, y: -2, rotation: 0.02 });
    expect(screenToWorld(transform, { x: 503, y: 298 })).toEqual({ x: 320, y: -140 });
    const world = screenToWorld(transform, { x: 740, y: 180 });
    expect(world.x).toBeCloseTo(507.67, 1);
    expect(world.y).toBeCloseTo(-238.17, 1);
    const delta = screenDeltaToWorld(transform, { x: 50, y: 0 });
    expect(Math.hypot(delta.x, delta.y)).toBeCloseTo(40, 5);
  });

  it('builds nested filter bounds in world-local coordinates', () => {
    const viewport = { x: 1_920, y: 1_080 };
    const transform = calculateViewTransform(viewport, { x: 2_400, y: 900 }, 1.35, { x: 12, y: -8, rotation: 0.025 });
    const bounds = { x: 0, y: 0, width: 0, height: 0 };
    updateVisibleWorldBounds(transform, viewport, bounds, 64);
    for (const screenPoint of [{ x: 0, y: 0 }, { x: viewport.x, y: 0 }, { x: 0, y: viewport.y }, viewport]) {
      const world = screenToWorld(transform, screenPoint);
      expect(world.x).toBeGreaterThanOrEqual(bounds.x);
      expect(world.x).toBeLessThanOrEqual(bounds.x + bounds.width);
      expect(world.y).toBeGreaterThanOrEqual(bounds.y);
      expect(world.y).toBeLessThanOrEqual(bounds.y + bounds.height);
    }
  });
});

describe('crosshair aim', () => {
  it('preserves pointer distance inside hook range', () => {
    const aim = resolvePointerAim({ x: 100, y: 100 }, { x: 220, y: 100 }, 520);
    expect(aim).toEqual({ direction: { x: 1, y: 0 }, distance: 120 });
  });

  it('caps pointer distance at hook range', () => {
    const aim = resolvePointerAim({ x: 100, y: 100 }, { x: 1_000, y: 100 }, 520);
    expect(aim.distance).toBe(520);
    expect(calculateCrosshairPosition({ x: 100, y: 100 }, aim.direction, aim.distance)).toEqual({ x: 620, y: 100 });
  });

  it('integrates relative mouse movement using sensitivity and zoom', () => {
    const current = { direction: { x: 1, y: 0 }, distance: 100 };
    expect(updateRelativeAim(current, { x: 20, y: 0 }, 0.5, 2, 520).distance).toBe(105);
    expect(updateRelativeAim(current, { x: 20, y: 0 }, 2, 2, 520).distance).toBe(120);
  });

  it('clamps relative aim and preserves direction at zero distance', () => {
    const current = { direction: { x: 1, y: 0 }, distance: 10 };
    expect(updateRelativeAim(current, { x: 1_000, y: 0 }, 1, 1, 520).distance).toBe(520);
    expect(updateRelativeAim(current, { x: -10, y: 0 }, 1, 1, 520)).toEqual({ direction: { x: 1, y: 0 }, distance: 0 });
  });
});

describe('trauma camera shake', () => {
  it('clears disabled shake immediately', () => {
    const shaken = addCameraShakeTrauma(createCameraShake(), 0.5);
    const cleared = updateCameraShake(shaken, 1 / 60, false);
    expect(cleared.trauma).toBe(0);
    expect(sampleCameraShake(cleared)).toEqual({ x: 0, y: 0, rotation: 0 });
  });

  it('caps trauma at 1 and settles quickly', () => {
    const shaken = addCameraShakeTrauma(addCameraShakeTrauma(createCameraShake(), 0.8), 0.8);
    expect(shaken.trauma).toBe(1);
    const decayed = updateCameraShake(shaken, 0.1, true);
    expect(decayed.trauma).toBeCloseTo(0.83, 5);
    expect(decayed.time).toBeCloseTo(0.1, 5);
  });

  it('samples offsets within the tasteful impact cap', () => {
    const shaken = updateCameraShake(addCameraShakeTrauma(createCameraShake(), 0.5), 0.1, true);
    const sample = sampleCameraShake(shaken);
    const power = shaken.trauma ** 1.7;
    expect(Math.abs(sample.x)).toBeLessThanOrEqual(8 * power + 1e-9);
    expect(Math.abs(sample.y)).toBeLessThanOrEqual(8 * power + 1e-9);
    expect(Math.abs(sample.rotation)).toBeLessThanOrEqual(0.005 * power + 1e-9);
    expect(power).toBeGreaterThan(0);
  });
});
