import type { CharacterState, HookState } from '@hookblast/physics';
import type { PlayerInputState } from './input';
import type { MatchConfig, SimulationTick } from './match';
import type { Vec2 } from './math';
import type { PlayerAppearance } from './appearance';

export interface DeathmatchSnapshotV1 {
  winnerId?: number;
}

export interface HookSnapshotV1 {
  phase: HookState['phase'];
  position: Vec2;
  direction: Vec2;
  travelled: number;
  retractTicks: number;
}

export interface CharacterSnapshotV1 {
  position: Vec2;
  velocity: Vec2;
  grounded: boolean;
  airJumpsUsed: number;
  previousJump: boolean;
  previousHook: boolean;
  hook: HookSnapshotV1;
}

export interface PlayerSnapshotV1 {
  id: number;
  name: string;
  color: number;
  appearance: PlayerAppearance;
  physics: CharacterSnapshotV1;
  aimDirection: Vec2;
  aimDistance: number;
  fireCooldown: number;
  health: number;
  alive: boolean;
  respawnTimer: number;
  invulnerability: number;
  kills: number;
  deaths: number;
  streak: number;
  bestStreak: number;
  input: PlayerInputState;
}

export interface GrenadeSnapshotV1 {
  id: number;
  ownerId: number;
  spawnSequence: number;
  position: Vec2;
  velocity: Vec2;
  age: number;
  lifetime: number;
}

export interface ExplosionSnapshotV1 {
  id: number;
  ownerId: number;
  spawnSequence: number;
  position: Vec2;
  age: number;
  radius: number;
}

/**
 * Retired input high-water mark for a player id that no longer holds a seat.
 * Kept in the snapshot so a restored authoritative simulation rejects the
 * retired player's leftover frames after a same-id reseat.
 */
export interface InputSequenceFloorV1 {
  playerId: number;
  sequence: number;
}

export interface GameSnapshotV1 {
  version: 1;
  tick: SimulationTick;
  config: MatchConfig;
  nextEntityId: number;
  nextEventId: number;
  spawnCursor: number;
  rngState: number;
  /** Next unissued per-player input session, so restored sims never reuse one. */
  nextInputSession?: number;
  mode: DeathmatchSnapshotV1;
  players: PlayerSnapshotV1[];
  /** Optional so older snapshots remain loadable; absent means "no floors". */
  inputSequenceFloors?: InputSequenceFloorV1[];
  grenades: GrenadeSnapshotV1[];
  explosions: ExplosionSnapshotV1[];
}

export function cloneVec2(value: Vec2): Vec2 {
  return { x: value.x, y: value.y };
}

export function cloneHook(hook: HookState): HookSnapshotV1 {
  return {
    phase: hook.phase,
    position: cloneVec2(hook.position),
    direction: cloneVec2(hook.direction),
    travelled: hook.travelled,
    retractTicks: hook.retractTicks,
  };
}

export function cloneCharacter(physics: CharacterState): CharacterSnapshotV1 {
  return {
    position: cloneVec2(physics.position),
    velocity: cloneVec2(physics.velocity),
    grounded: physics.grounded,
    airJumpsUsed: physics.airJumpsUsed,
    previousJump: physics.previousJump,
    previousHook: physics.previousHook,
    hook: cloneHook(physics.hook),
  };
}

export function restoreCharacter(snapshot: CharacterSnapshotV1): CharacterState {
  return {
    position: cloneVec2(snapshot.position),
    velocity: cloneVec2(snapshot.velocity),
    grounded: snapshot.grounded,
    airJumpsUsed: snapshot.airJumpsUsed,
    previousJump: snapshot.previousJump,
    previousHook: snapshot.previousHook,
    hook: {
      phase: snapshot.hook.phase,
      position: cloneVec2(snapshot.hook.position),
      direction: cloneVec2(snapshot.hook.direction),
      travelled: snapshot.hook.travelled,
      retractTicks: snapshot.hook.retractTicks,
    },
  };
}

export function cloneInputState(state: PlayerInputState): PlayerInputState {
  return {
    lastSequence: state.lastSequence,
    session: state.session,
    moveX: state.moveX,
    aimDirection: cloneVec2(state.aimDirection),
    aimDistance: state.aimDistance,
    hook: state.hook,
    jump: state.jump,
  };
}
