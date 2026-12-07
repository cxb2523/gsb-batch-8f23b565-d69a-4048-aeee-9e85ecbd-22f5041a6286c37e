import type { ViewTransform } from '../viewMath';

export interface ViewportSize {
  readonly x: number;
  readonly y: number;
}

export interface BackdropLayerTransform {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

export interface VisibleWorldBounds {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface DeathBandLayout {
  readonly visible: boolean;
  readonly left: number;
  readonly width: number;
  readonly lineY: number;
  readonly depth: number;
}

export function calculateWorldAnchoredTileOffset(origin: number, tileSize: number): number {
  if (tileSize <= 0) return 0;
  const wrapped = ((origin % tileSize) + tileSize) % tileSize;
  return -wrapped;
}

export function calculateBackdropLayerTransform(
  transform: ViewTransform,
  parallax: number,
  patternScale: number,
  offsetX = 0,
  offsetY = 0,
): BackdropLayerTransform {
  const safeScale = Math.max(0.001, transform.scale);
  const scale = safeScale * patternScale;
  return {
    x: transform.centerX - transform.pivotX * safeScale * parallax + offsetX * scale,
    y: transform.centerY - transform.pivotY * safeScale * parallax + offsetY * scale,
    scale,
  };
}

export function calculateVisibleWorldBounds(
  viewport: ViewportSize,
  transform: ViewTransform,
  overscan = 120,
): VisibleWorldBounds {
  const safeScale = Math.max(0.001, transform.scale);
  const halfWidth = viewport.x / (2 * safeScale);
  const halfHeight = viewport.y / (2 * safeScale);
  const cos = Math.abs(Math.cos(transform.rotation));
  const sin = Math.abs(Math.sin(transform.rotation));
  const extentX = cos * halfWidth + sin * halfHeight + Math.max(0, overscan);
  const extentY = sin * halfWidth + cos * halfHeight + Math.max(0, overscan);
  return {
    left: transform.pivotX - extentX,
    top: transform.pivotY - extentY,
    right: transform.pivotX + extentX,
    bottom: transform.pivotY + extentY,
  };
}

export function calculateDeathBandLayout(
  fallDeathY: number,
  bounds: VisibleWorldBounds,
): DeathBandLayout {
  return {
    visible: bounds.bottom >= fallDeathY,
    left: bounds.left,
    width: Math.max(0, bounds.right - bounds.left),
    lineY: fallDeathY,
    depth: Math.max(0, bounds.bottom - fallDeathY),
  };
}
