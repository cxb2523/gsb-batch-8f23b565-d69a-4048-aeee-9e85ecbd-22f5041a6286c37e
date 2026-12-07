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
  /**
   * Optional input-session token. A player is issued a new session whenever it
   * is seated, removed, or reconnects. Frames stamped with an older session are
   * late leftovers from a previous connection and are rejected even when their
   * sequence number is larger than anything the new session has seen.
   */
  session?: number;
  input: PlayerInput;
}

export interface PlayerInputState {
  lastSequence: number;
  /** Monotonic per-player session id; bumped on reseat / reconnect. */
  session: number;
  moveX: number;
  aimDirection: Vec2;
  aimDistance: number;
  hook: boolean;
  jump: boolean;
}

export interface ResolvePlayerInputOptions {
  /**
   * Per-player minimum sequence for unstamped frames. A player that was
   * removed keeps a floor at its retire point so re-seating the same id cannot
   * replay the retired player's sequence history.
   */
  sequenceFloors?: ReadonlyMap<EntityId, number>;
}

export const EMPTY_INPUT: PlayerInput = {
  moveX: 0,
  aimDirection: { x: 1, y: 0 },
  jump: false,
  fire: false,
  hook: false,
};

export function createPlayerInputState(session = 0, lastSequence = 0): PlayerInputState {
  return {
    lastSequence,
    session,
    moveX: 0,
    aimDirection: { x: 1, y: 0 },
    aimDistance: PHYSICS_TUNING.hookLength,
    hook: false,
    jump: false,
  };
}

/**
 * Release every held control while preserving the sequence/session identity.
 * Used when a player dies, respawns, or loses its connection so a stalled
 * client cannot keep moving or keep a hook attached through that gap.
 */
export function clearHeldPlayerInput(state: PlayerInputState): void {
  state.moveX = 0;
  state.hook = false;
  state.jump = false;
  state.aimDistance = PHYSICS_TUNING.hookLength;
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
  session?: number,
): PlayerInputFrame[] {
  const frames: PlayerInputFrame[] = [];
  for (const [playerId, input] of inputs) {
    frames.push({
      playerId,
      sequence,
      targetTick,
      ...(session === undefined ? {} : { session }),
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
  options: ResolvePlayerInputOptions = {},
): Map<EntityId, PlayerInput> {
  const floors = options.sequenceFloors;
  const byPlayer = new Map<EntityId, PlayerInputFrame>();
  for (const frame of frames) {
    if (frame.targetTick !== targetTick) continue;
    if (!Number.isFinite(frame.sequence)) continue;
    const player = players.find((candidate) => candidate.id === frame.playerId);
    if (!player?.alive) continue;
    const state = states.get(frame.playerId) ?? createPlayerInputState();
    // A frame tagged with a superseded session is a straggler from before a
    // reseat/reconnect. Drop it outright: its sequence may be numerically newer
    // than the fresh session's, so sequence comparison alone cannot reject it.
    if (frame.session !== undefined && Number.isFinite(frame.session) && frame.session !== state.session) continue;
    const floor = floors?.get(frame.playerId) ?? 0;
    if (frame.sequence <= Math.max(state.lastSequence, floor)) continue;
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
