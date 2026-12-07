import { describe, expect, it } from 'vitest';
import type { ViewTransform } from '../viewMath';
import {
  calculateBackdropLayerTransform,
  calculateDeathBandLayout,
  calculateVisibleWorldBounds,
  calculateWorldAnchoredTileOffset,
} from './backdropMath';

const camera: ViewTransform = {
  centerX: 960,
  centerY: 540,
  pivotX: 1400,
  pivotY: 800,
  scale: 0.75,
  rotation: 0,
};

describe('backdrop math', () => {
  it('covers viewport in world space with overscan', () => {
    const bounds = calculateVisibleWorldBounds({ x: 1920, y: 1080 }, camera, 120);
    expect(bounds).toEqual({ left: 0, top: -40, right: 2800, bottom: 1640 });
  });

  it('expands bounds for camera rotation', () => {
    const flat = calculateVisibleWorldBounds({ x: 1250, y: 760 }, camera, 0);
    const rotated = calculateVisibleWorldBounds(
      { x: 1250, y: 760 },
      { ...camera, rotation: Math.PI / 8 },
      0,
    );
    expect(rotated.right - rotated.left).toBeGreaterThan(flat.right - flat.left);
    expect(rotated.bottom - rotated.top).toBeGreaterThan(flat.bottom - flat.top);
  });

  it('keeps pattern anchored while layers move at distinct parallax rates', () => {
    const far = calculateBackdropLayerTransform(camera, 0.12, 1);
    const near = calculateBackdropLayerTransform(camera, 0.28, 1.15);
    expect(far).toEqual({ x: 834, y: 468, scale: 0.75 });
    expect(near).toEqual({ x: 666, y: 372, scale: 0.8624999999999999 });
    expect(near.x).toBeLessThan(far.x);
  });

  it('applies fixed pattern offsets at camera scale', () => {
    const layer = calculateBackdropLayerTransform(camera, 0.18, 0.85, 64, 64);
    expect(layer).toEqual({ x: 811.8, y: 472.8, scale: 0.6375 });
  });

  it('places danger line at exact death Y and spans visible width', () => {
    const bounds = calculateVisibleWorldBounds({ x: 1920, y: 1080 }, camera, 120);
    expect(calculateDeathBandLayout(1600, bounds)).toEqual({
      visible: true,
      left: 0,
      width: 2800,
      lineY: 1600,
      depth: 40,
    });
    expect(calculateDeathBandLayout(1700, bounds).visible).toBe(false);
  });

  it('keeps repeating death-floor tiles anchored to world coordinates', () => {
    expect(calculateWorldAnchoredTileOffset(0, 64)).toBe(-0);
    expect(calculateWorldAnchoredTileOffset(10, 64)).toBe(-10);
    expect(calculateWorldAnchoredTileOffset(-10, 64)).toBe(-54);
    expect(calculateWorldAnchoredTileOffset(128, 64)).toBe(-0);
    expect(calculateWorldAnchoredTileOffset(10, 0)).toBe(0);
  });
});
