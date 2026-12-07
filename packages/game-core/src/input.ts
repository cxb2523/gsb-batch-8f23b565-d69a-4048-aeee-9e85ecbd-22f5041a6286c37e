import { PHYSICS_TUNING } from './config';
import type { EntityId, SimulationTick } from './match';
import { clamp, normalize, type Vec2 } from './math';

/**
 * Input contract for authoritative simulation.
 *
 * Held controls (reused when a tick has no fresh frame):
 * - moveX, aimDirection, aimDistance, hook, jump
 *
 * Fire is cleared when missing so a stalled client cannot keep shooting.
 *
 * Hook is held state. Fire may remain true across ticks while held and is
 * rate-limited by weapon cooldown. Jump rising edges are handled by physics
 * via previousJump. Transport is ordered/reliable WebSocket, so preserving held
 * state across input gaps avoids manufacturing a false release + second jump.
 */
export interface PlayerInput {
  moveX: number;
  aimDirection: Vec2;
  aimDistance?: number;
  jump: boolean;
  fire: boolean;
  hook: boolean;
}

export interface PlayerInputFrame {
  playerId: EntityId;
  sequence: number;
  targetTick: SimulationTick;
  input: PlayerInput;
}

export interface PlayerInputState {
  lastSequence: number;
  moveX: number;
  aimDirection: Vec2;
  aimDistance: number;
  hook: boolean;
  jump: boolean;
}

export const EMPTY_INPUT: PlayerInput = {
  moveX: 0,
  aimDirection: { x: 1, y: 0 },
  jump: false,
  fire: false,
  hook: false,
};

export function createPlayerInputState(): PlayerInputState {
  return {
    lastSequence: 0,
    moveX: 0,
    aimDirection: { x: 1, y: 0 },
    aimDistance: PHYSICS_TUNING.hookLength,
    hook: false,
    jump: false,
  };
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

export function sanitizePlayerInput(input: PlayerInput): PlayerInput {
  const aimX = finiteOr(input.aimDirection?.x, 1);
  const aimY = finiteOr(input.aimDirection?.y, 0);
  return {
    moveX: clamp(finiteOr(input.moveX, 0), -1, 1),
    aimDirection: normalize({ x: aimX, y: aimY }),
    aimDistance: clamp(
      finiteOr(input.aimDistance ?? PHYSICS_TUNING.hookLength, PHYSICS_TUNING.hookLength),
      0,
      PHYSICS_TUNING.hookLength,
    ),
    jump: !!input.jump,
    fire: !!input.fire,
    hook: !!input.hook,
  };
}

export function framesFromInputs(
  inputs: Iterable<readonly [EntityId, PlayerInput]>,
  targetTick: SimulationTick,
  sequence = targetTick,
): PlayerInputFrame[] {
  const frames: PlayerInputFrame[] = [];
  for (const [playerId, input] of inputs) {
    frames.push({
      playerId,
      sequence,
      targetTick,
      input: {
        moveX: input.moveX,
        aimDirection: { ...input.aimDirection },
        aimDistance: input.aimDistance,
        jump: input.jump,
        fire: input.fire,
        hook: input.hook,
      },
    });
  }
  return frames;
}

/** Resolve at most one sanitized input per alive player for the target tick. */
export function resolvePlayerInputs(
  frames: readonly PlayerInputFrame[],
  targetTick: SimulationTick,
  players: ReadonlyArray<{ id: EntityId; alive: boolean }>,
  states: Map<EntityId, PlayerInputState>,
): Map<EntityId, PlayerInput> {
  const byPlayer = new Map<EntityId, PlayerInputFrame>();
  for (const frame of frames) {
    if (frame.targetTick !== targetTick) continue;
    if (!Number.isFinite(frame.sequence)) continue;
    const player = players.find((candidate) => candidate.id === frame.playerId);
    if (!player?.alive) continue;
    const state = states.get(frame.playerId) ?? createPlayerInputState();
    if (frame.sequence <= state.lastSequence) continue;
    const existing = byPlayer.get(frame.playerId);
    if (!existing || frame.sequence > existing.sequence) byPlayer.set(frame.playerId, frame);
  }

  const resolved = new Map<EntityId, PlayerInput>();
  for (const player of players) {
    if (!player.alive) continue;
    const state = states.get(player.id) ?? createPlayerInputState();
    const fresh = byPlayer.get(player.id);
    if (fresh) {
      const input = sanitizePlayerInput(fresh.input);
      state.lastSequence = fresh.sequence;
      state.moveX = input.moveX;
      state.aimDirection = { ...input.aimDirection };
      state.aimDistance = input.aimDistance ?? PHYSICS_TUNING.hookLength;
      state.hook = input.hook;
      state.jump = input.jump;
      states.set(player.id, state);
      resolved.set(player.id, input);
    } else {
      resolved.set(player.id, {
        moveX: state.moveX,
        aimDirection: { ...state.aimDirection },
        aimDistance: state.aimDistance,
        hook: state.hook,
        jump: state.jump,
        fire: false,
      });
    }
  }
  return resolved;
}
