import { distance, vec, type Vec2 } from './math';
import type { AabbHalfSize, CollisionWorld, MoveBoxResult, Rect, SegmentHit } from './types';

const EPSILON = 1e-7;

function boxesOverlap(position: Vec2, halfSize: AabbHalfSize, rect: Rect): boolean {
  return position.x + halfSize.x > rect.x
    && position.x - halfSize.x < rect.x + rect.width
    && position.y + halfSize.y > rect.y
    && position.y - halfSize.y < rect.y + rect.height;
}

function segmentRect(from: Vec2, to: Vec2, rect: Rect): SegmentHit | undefined {
  const delta = { x: to.x - from.x, y: to.y - from.y };
  let enter = 0;
  let exit = 1;
  let normal = vec();

  for (const axis of ['x', 'y'] as const) {
    const minimum = rect[axis];
    const maximum = rect[axis] + (axis === 'x' ? rect.width : rect.height);
    if (Math.abs(delta[axis]) < EPSILON) {
      if (from[axis] < minimum || from[axis] > maximum) return undefined;
      continue;
    }
    const inverse = 1 / delta[axis];
    let near = (minimum - from[axis]) * inverse;
    let far = (maximum - from[axis]) * inverse;
    let nearNormal = axis === 'x' ? vec(-1, 0) : vec(0, -1);
    if (near > far) {
      [near, far] = [far, near];
      nearNormal = axis === 'x' ? vec(1, 0) : vec(0, 1);
    }
    if (near > enter) {
      enter = near;
      normal = nearNormal;
    }
    exit = Math.min(exit, far);
    if (enter > exit) return undefined;
  }

  if (enter < 0 || enter > 1) return undefined;
  const point = { x: from.x + delta.x * enter, y: from.y + delta.y * enter };
  return { point, normal, fraction: enter, distance: distance(from, point) };
}

export class RectCollisionWorld implements CollisionWorld {
  readonly rectangles: readonly Rect[];

  constructor(rectangles: readonly Rect[]) {
    this.rectangles = rectangles.map((rect) => ({ ...rect }));
  }

  overlapsBox(position: Vec2, halfSize: AabbHalfSize): boolean {
    return this.rectangles.some((rect) => boxesOverlap(position, halfSize, rect));
  }

  isGrounded(position: Vec2, halfSize: AabbHalfSize, probeDistance = 2): boolean {
    return this.overlapsBox({ x: position.x, y: position.y + probeDistance }, halfSize);
  }

  castSegment(from: Vec2, to: Vec2): SegmentHit | undefined {
    let closest: SegmentHit | undefined;
    for (const rect of this.rectangles) {
      const hit = segmentRect(from, to, rect);
      if (hit && (!closest || hit.fraction < closest.fraction)) closest = hit;
    }
    return closest;
  }

  moveBox(position: Vec2, velocity: Vec2, halfSize: AabbHalfSize, dt: number, elasticity: Vec2 = vec()): MoveBoxResult {
    const resultPosition = { ...position };
    const resultVelocity = { ...velocity };
    const displacement = { x: velocity.x * dt, y: velocity.y * dt };
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(displacement.x), Math.abs(displacement.y)) / 4));
    const step = { x: displacement.x / steps, y: displacement.y / steps };
    let grounded = false;
    let hitX = false;
    let hitY = false;

    for (let index = 0; index < steps; index += 1) {
      if (Math.abs(step.x) > EPSILON) {
        const targetX = resultPosition.x + step.x;
        const target = { x: targetX, y: resultPosition.y };
        if (this.overlapsBox(target, halfSize)) {
          let safe = resultPosition.x;
          let blocked = targetX;
          for (let iteration = 0; iteration < 14; iteration += 1) {
            const middle = (safe + blocked) / 2;
            if (this.overlapsBox({ x: middle, y: resultPosition.y }, halfSize)) blocked = middle;
            else safe = middle;
          }
          resultPosition.x = safe;
          resultVelocity.x = elasticity.x === 0 ? 0 : -resultVelocity.x * elasticity.x;
          hitX = true;
        } else resultPosition.x = targetX;
      }

      if (Math.abs(step.y) > EPSILON) {
        const targetY = resultPosition.y + step.y;
        const target = { x: resultPosition.x, y: targetY };
        if (this.overlapsBox(target, halfSize)) {
          let safe = resultPosition.y;
          let blocked = targetY;
          for (let iteration = 0; iteration < 14; iteration += 1) {
            const middle = (safe + blocked) / 2;
            if (this.overlapsBox({ x: resultPosition.x, y: middle }, halfSize)) blocked = middle;
            else safe = middle;
          }
          resultPosition.y = safe;
          if (resultVelocity.y > 0) grounded = true;
          resultVelocity.y = elasticity.y === 0 ? 0 : -resultVelocity.y * elasticity.y;
          hitY = true;
        } else resultPosition.y = targetY;
      }
    }

    return { position: resultPosition, velocity: resultVelocity, grounded, hitX, hitY };
  }
}
