import { add, length, normalize, scale, sub, type Vec2 } from '@hookblast/game-core';

export interface ViewTransform {
  centerX: number;
  centerY: number;
  pivotX: number;
  pivotY: number;
  scale: number;
  rotation: number;
}

export interface ResolvedAim {
  direction: Vec2;
  distance: number;
}

export interface CameraShake {
  trauma: number;
  time: number;
}

export interface ShakeSample {
  x: number;
  y: number;
  rotation: number;
}

export interface MutableRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

// Punchy at ordinary impact levels, but capped well below the original 18px shake.
const MAX_SHAKE_OFFSET = 8;
const MAX_SHAKE_ROTATION = 0.005;
const TRAUMA_DECAY = 1.7;
const TRAUMA_POWER = 1.7;
const SPEED_ZOOM_START = 650;
const SPEED_ZOOM_FULL = 1_700;
const MAX_SPEED_ZOOM_OUT = 0.16;
const ZOOM_RESPONSE = 5.5;
export function createCameraShake(): CameraShake {
  return { trauma: 0, time: 0 };
}

export function addCameraShakeTrauma(shake: CameraShake, amount: number): CameraShake {
  return { ...shake, trauma: Math.min(1, Math.max(0, shake.trauma + Math.max(0, amount))) };
}

export function updateCameraShake(shake: CameraShake, dt: number, enabled: boolean): CameraShake {
  const time = shake.time + Math.max(0, dt);
  if (!enabled) return { trauma: 0, time };
  return { trauma: Math.max(0, shake.trauma - Math.max(0, dt) * TRAUMA_DECAY), time };
}

export function sampleCameraShake(shake: CameraShake): ShakeSample {
  const power = shake.trauma ** TRAUMA_POWER;
  if (power <= 0) return { x: 0, y: 0, rotation: 0 };
  const t = shake.time;
  return {
    x: power * MAX_SHAKE_OFFSET * (Math.sin(t * 43.7) * 0.6 + Math.sin(t * 27.3) * 0.4),
    y: power * MAX_SHAKE_OFFSET * (Math.cos(t * 37.1) * 0.6 + Math.sin(t * 51.9) * 0.4),
    rotation: power * MAX_SHAKE_ROTATION * Math.sin(t * 31.7),
  };
}

export function calculateViewTransform(
  viewport: Vec2,
  focusPosition: Vec2,
  zoom: number,
  shake: ShakeSample = { x: 0, y: 0, rotation: 0 },
): ViewTransform {
  return {
    centerX: viewport.x / 2 + shake.x,
    centerY: viewport.y / 2 + shake.y,
    pivotX: focusPosition.x,
    pivotY: focusPosition.y,
    scale: zoom,
    rotation: shake.rotation,
  };
}

export function calculateSpeedZoom(baseZoom: number, speed: number): number {
  const range = SPEED_ZOOM_FULL - SPEED_ZOOM_START;
  const t = Math.min(1, Math.max(0, (Math.max(0, speed) - SPEED_ZOOM_START) / range));
  const eased = t * t * (3 - 2 * t);
  return baseZoom * (1 - MAX_SPEED_ZOOM_OUT * eased);
}

export function smoothCameraZoom(current: number, target: number, dt: number): number {
  if (!Number.isFinite(current) || current <= 0) return target;
  const blend = 1 - Math.exp(-ZOOM_RESPONSE * Math.max(0, dt));
  return current + (target - current) * blend;
}

export function screenToWorld(transform: ViewTransform, point: Vec2): Vec2 {
  const dx = (point.x - transform.centerX) / transform.scale;
  const dy = (point.y - transform.centerY) / transform.scale;
  const cos = Math.cos(transform.rotation);
  const sin = Math.sin(transform.rotation);
  return {
    x: transform.pivotX + dx * cos + dy * sin,
    y: transform.pivotY - dx * sin + dy * cos,
  };
}

export function screenDeltaToWorld(transform: ViewTransform, delta: Vec2): Vec2 {
  const dx = delta.x / transform.scale;
  const dy = delta.y / transform.scale;
  const cos = Math.cos(transform.rotation);
  const sin = Math.sin(transform.rotation);
  return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
}

export function worldToScreen(transform: ViewTransform, point: Vec2): Vec2 {
  const dx = point.x - transform.pivotX;
  const dy = point.y - transform.pivotY;
  const cos = Math.cos(transform.rotation);
  const sin = Math.sin(transform.rotation);
  return {
    x: transform.centerX + (dx * cos - dy * sin) * transform.scale,
    y: transform.centerY + (dx * sin + dy * cos) * transform.scale,
  };
}

/** Visible screen converted to camera/world-local AABB for nested filter clipping. */
export function updateVisibleWorldBounds(
  transform: ViewTransform,
  viewport: Vec2,
  output: MutableRect,
  paddingPixels = 0,
): void {
  const inverseScale = 1 / Math.max(0.0001, transform.scale);
  const cos = Math.cos(transform.rotation);
  const sin = Math.sin(transform.rotation);
  const left = -transform.centerX * inverseScale;
  const right = (viewport.x - transform.centerX) * inverseScale;
  const top = -transform.centerY * inverseScale;
  const bottom = (viewport.y - transform.centerY) * inverseScale;
  const x0 = transform.pivotX + left * cos + top * sin;
  const y0 = transform.pivotY - left * sin + top * cos;
  const x1 = transform.pivotX + right * cos + top * sin;
  const y1 = transform.pivotY - right * sin + top * cos;
  const x2 = transform.pivotX + left * cos + bottom * sin;
  const y2 = transform.pivotY - left * sin + bottom * cos;
  const x3 = transform.pivotX + right * cos + bottom * sin;
  const y3 = transform.pivotY - right * sin + bottom * cos;
  const padding = Math.max(0, paddingPixels) * inverseScale;
  const minX = Math.min(x0, x1, x2, x3) - padding;
  const minY = Math.min(y0, y1, y2, y3) - padding;
  output.x = minX;
  output.y = minY;
  output.width = Math.max(x0, x1, x2, x3) - minX + padding;
  output.height = Math.max(y0, y1, y2, y3) - minY + padding;
}

export function resolvePointerAim(playerPosition: Vec2, pointerWorld: Vec2, maximumDistance: number): ResolvedAim {
  const offset = sub(pointerWorld, playerPosition);
  return {
    direction: normalize(offset),
    distance: Math.min(Math.max(0, maximumDistance), length(offset)),
  };
}

export function updateRelativeAim(
  current: ResolvedAim,
  screenDelta: Vec2,
  sensitivity: number,
  zoom: number,
  maximumDistance: number,
): ResolvedAim {
  const safeZoom = Math.max(0.001, zoom);
  const offset = add(
    scale(current.direction, current.distance),
    scale(screenDelta, Math.max(0, sensitivity) / safeZoom),
  );
  const distance = Math.min(Math.max(0, maximumDistance), length(offset));
  return {
    direction: distance > 0 ? normalize(offset) : current.direction,
    distance,
  };
}

export function calculateCrosshairPosition(playerPosition: Vec2, aimDirection: Vec2, aimDistance: number): Vec2 {
  return add(playerPosition, scale(aimDirection, Math.max(0, aimDistance)));
}
