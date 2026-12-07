import type { PhysicsTuning } from './types';

const TEE_TICK_RATE = 50;
const acceleration = (perTick: number): number => perTick * TEE_TICK_RATE * TEE_TICK_RATE;
const speed = (perTick: number): number => perTick * TEE_TICK_RATE;

export const TEE_PHYSICS_TUNING: Readonly<PhysicsTuning> = Object.freeze({
  referenceTickRate: TEE_TICK_RATE,
  bodyHalfSize: { x: 14, y: 14 },
  gravity: acceleration(0.5),
  maxFallSpeed: speed(6000 / TEE_TICK_RATE),
  maxVelocity: 6000,
  groundControlSpeed: speed(10),
  groundControlAcceleration: acceleration(2),
  groundFriction: 0.5,
  groundJumpImpulse: speed(13.2),
  airJumpImpulse: speed(12),
  allowedAirJumps: 1,
  airControlSpeed: speed(5),
  airControlAcceleration: acceleration(1.5),
  airFriction: 0.95,
  groundElasticity: { x: 0, y: 0 },
  velocityRampStart: 550,
  velocityRampRange: 2000,
  velocityRampCurvature: 1.4,
  hookLength: 380,
  hookLaunchOffset: 42,
  hookFireSpeed: speed(80),
  hookDragAcceleration: acceleration(3),
  hookDragSpeed: speed(15),
  hookDragMinDistance: 46,
  hookRetractTicks: 3,
  characterCollisionSize: 28,
  characterCollisionSoftRange: 28 * 1.25,
  characterCollisionPushRange: 28 * 1.45,
  characterCollisionPushStrength: 0.75,
  characterCollisionVelocityRetention: 0.85,
});
