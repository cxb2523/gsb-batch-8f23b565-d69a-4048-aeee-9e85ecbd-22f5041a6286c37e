import { add, dot, lengthSquared, normalizeOrZero, scale, sub, type Vec2 } from './math';
import type { CollisionWorld, SegmentHit } from './types';

export interface BallisticBody {
  position: Vec2;
  velocity: Vec2;
  age: number;
  lifetime: number;
}

export interface BallisticTuning {
  gravity: number;
  dynamicCollisionRadius?: number;
  maxVelocity?: number;
}

export interface DynamicCircleCollider<Id = number> {
  id: Id;
  position: Vec2;
  radius: number;
}

export type BallisticImpact<Id = number> =
  | { kind: 'terrain'; position: Vec2; normal: Vec2; fraction: number }
  | { kind: 'dynamic'; position: Vec2; normal: Vec2; fraction: number; colliderId: Id };

export interface BallisticStepResult<Id = number> {
  hit: boolean;
  expired: boolean;
  impact?: BallisticImpact<Id>;
}

function castCircle<Id>(
  from: Vec2,
  to: Vec2,
  collider: DynamicCircleCollider<Id>,
  projectileRadius: number,
): Extract<BallisticImpact<Id>, { kind: 'dynamic' }> | undefined {
  const movement = sub(to, from);
  const fromCenter = sub(from, collider.position);
  const radius = collider.radius + projectileRadius;
  const c = lengthSquared(fromCenter) - radius * radius;
  let fraction = 0;
  if (c > 0) {
    const a = lengthSquared(movement);
    if (a < 1e-8) return undefined;
    const b = 2 * dot(fromCenter, movement);
    const discriminant = b * b - 4 * a * c;
    if (discriminant < 0) return undefined;
    fraction = (-b - Math.sqrt(discriminant)) / (2 * a);
    if (fraction < 0 || fraction > 1) return undefined;
  }
  const position = add(from, scale(movement, fraction));
  return {
    kind: 'dynamic',
    position,
    normal: normalizeOrZero(sub(position, collider.position)),
    fraction,
    colliderId: collider.id,
  };
}

function terrainImpact<Id>(hit: SegmentHit): BallisticImpact<Id> {
  return { kind: 'terrain', position: hit.point, normal: hit.normal, fraction: hit.fraction };
}

export function stepBallistic<Id = number>(
  body: BallisticBody,
  collision: CollisionWorld,
  tuning: BallisticTuning,
  dt: number,
  dynamicColliders: readonly DynamicCircleCollider<Id>[] = [],
): BallisticStepResult<Id> {
  const start = { ...body.position };
  const displacement = {
    x: body.velocity.x * dt,
    y: body.velocity.y * dt + 0.5 * tuning.gravity * dt * dt,
  };
  const target = add(start, displacement);
  let impact: BallisticImpact<Id> | undefined;

  const terrain = collision.castSegment(start, target);
  if (terrain) impact = terrainImpact<Id>(terrain);
  for (const collider of dynamicColliders) {
    const dynamic = castCircle(start, target, collider, tuning.dynamicCollisionRadius ?? 0);
    if (dynamic && (!impact || dynamic.fraction < impact.fraction)) impact = dynamic;
  }

  const travelledFraction = impact?.fraction ?? 1;
  body.position = impact ? { ...impact.position } : target;
  body.velocity.y += tuning.gravity * dt * travelledFraction;
  if (tuning.maxVelocity !== undefined) {
    const magnitude = Math.hypot(body.velocity.x, body.velocity.y);
    if (magnitude > tuning.maxVelocity) {
      body.velocity.x *= tuning.maxVelocity / magnitude;
      body.velocity.y *= tuning.maxVelocity / magnitude;
    }
  }
  body.age += dt;

  return {
    hit: impact !== undefined,
    expired: body.age >= body.lifetime,
    impact,
  };
}
