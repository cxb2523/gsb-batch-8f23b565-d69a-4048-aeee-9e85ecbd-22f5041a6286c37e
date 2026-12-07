import type { Vec2 } from './math';

export interface AabbHalfSize {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type HookPhase = 'idle' | 'flying' | 'attached' | 'retracting';

export interface HookState {
  phase: HookPhase;
  position: Vec2;
  direction: Vec2;
  travelled: number;
  retractTicks: number;
}

export interface CharacterState {
  position: Vec2;
  velocity: Vec2;
  grounded: boolean;
  airJumpsUsed: number;
  previousJump: boolean;
  previousHook: boolean;
  hook: HookState;
}

export interface CharacterInput {
  direction: number;
  aimDirection: Vec2;
  jump: boolean;
  hook: boolean;
}

export type PhysicsEvent =
  | { type: 'ground-jump' | 'air-jump' }
  | { type: 'hook-launch' | 'hook-attach' | 'hook-retract' | 'hook-release' };

export interface PhysicsTuning {
  referenceTickRate: number;
  bodyHalfSize: AabbHalfSize;
  gravity: number;
  maxFallSpeed: number;
  maxVelocity: number;
  groundControlSpeed: number;
  groundControlAcceleration: number;
  groundFriction: number;
  groundJumpImpulse: number;
  airJumpImpulse: number;
  allowedAirJumps: number;
  airControlSpeed: number;
  airControlAcceleration: number;
  airFriction: number;
  groundElasticity: Vec2;
  velocityRampStart: number;
  velocityRampRange: number;
  velocityRampCurvature: number;
  hookLength: number;
  hookLaunchOffset: number;
  hookFireSpeed: number;
  hookDragAcceleration: number;
  hookDragSpeed: number;
  hookDragMinDistance: number;
  hookRetractTicks: number;
  characterCollisionSize: number;
  characterCollisionSoftRange: number;
  characterCollisionPushRange: number;
  characterCollisionPushStrength: number;
  characterCollisionVelocityRetention: number;
}

export interface CharacterWorldEntry {
  state: CharacterState;
  input: CharacterInput;
  enabled?: boolean;
}

export interface SegmentHit {
  point: Vec2;
  normal: Vec2;
  fraction: number;
  distance: number;
}

export interface MoveBoxResult {
  position: Vec2;
  velocity: Vec2;
  grounded: boolean;
  hitX: boolean;
  hitY: boolean;
}

export interface CollisionWorld {
  overlapsBox(position: Vec2, halfSize: AabbHalfSize): boolean;
  isGrounded(position: Vec2, halfSize: AabbHalfSize, probeDistance?: number): boolean;
  castSegment(from: Vec2, to: Vec2): SegmentHit | undefined;
  moveBox(position: Vec2, velocity: Vec2, halfSize: AabbHalfSize, dt: number, elasticity?: Vec2): MoveBoxResult;
}
