import type { ArenaId } from '../Arena';
import type { PlayerInput } from '../input';
import type { EntityId, SimulationTick } from '../match';
import type { MatchResult } from '../modes/GameMode';
import type { GameSnapshotV1 } from '../snapshot';
import type { GameEvent } from '../Simulation';
import { CHARACTER_THEMES, type PlayerAppearance } from '../appearance';

export const MAX_ROOM_PLAYERS = 4;
export const ROOM_CODE_PATTERN = /^[A-Z0-9]{4}$/;
/** Resolved character-theme primaries. Kept for render/simulation compatibility. */
export const PLAYER_COLORS = [
  CHARACTER_THEMES[0].primary,
  CHARACTER_THEMES[1].primary,
  CHARACTER_THEMES[2].primary,
  CHARACTER_THEMES[3].primary,
] as const;
export const MAX_INPUT_BATCH = 12;
export const PROTOCOL_VERSION = 1 as const;

export type RoomKind = 'private' | 'public';

export interface LobbyPlayer {
  id: EntityId;
  name: string;
  color: number;
  appearance: PlayerAppearance;
  isBot?: boolean;
}
export interface LobbySettings { arenaId: ArenaId; killTarget: number }

/** Internal normalized prediction record. Colyseus owns transport framing. */
export interface TickInputFrame {
  intendedTick: SimulationTick;
  sequence: number;
  /**
   * Input session the frame belongs to. Frames from a superseded session (a
   * prior connection or a removed player) are dropped by the authority even if
   * their sequence looks newer.
   */
  session?: number;
  input: PlayerInput;
}

export interface InputStateSample {
  sequence: number;
  targetTick: SimulationTick;
  input: PlayerInput;
}

export type ActionKind = 'jump' | 'fire' | 'hook';
export interface ActionCommand {
  actionId: number;
  targetTick: SimulationTick;
  kind: ActionKind;
  pressed: boolean;
  aimDirection: { x: number; y: number };
  aimDistance?: number;
}

export interface InputPacket {
  epoch: number;
  ackTick: SimulationTick;
  lastEventId: number;
  sample: InputStateSample;
  actions: ActionCommand[];
}

export type ClientPayload =
  | { type: 'start'; arenaId: ArenaId; killTarget: number }
  | ({ type: 'input' } & InputPacket)
  | { type: 'ping'; nonce: number; clientSendMs: number }
  | { type: 'resync.request'; lastEventId: number }
  | { type: 'events.replay'; lastEventId: number };

export type ServerPayload =
  | { type: 'welcome'; roomCode: string; playerId: EntityId; hostId: EntityId }
  | {
    type: 'lobby';
    players: LobbyPlayer[];
    hostId: EntityId;
    settings?: LobbySettings;
    roomKind?: RoomKind;
    startsInMs?: number;
  }
  | { type: 'match.start'; snapshot: GameSnapshotV1; localPlayerId: EntityId; eventEpoch: number; serverNowMs?: number; tickOriginMs?: number; inputSession?: number }
  | { type: 'state'; snapshot: GameSnapshotV1; events: GameEvent[]; serverNowMs: number; tickOriginMs: number; eventEpoch: number; lastProcessedInputByPlayer: Record<string, number> }
  | { type: 'match.end'; snapshot: GameSnapshotV1; results: MatchResult; eventEpoch: number; serverNowMs?: number; tickOriginMs?: number; nextArenaId?: ArenaId }
  | { type: 'inputTiming'; intendedTick: SimulationTick; timeLeftMs: number }
  | {
    type: 'remote_input';
    epoch: number;
    playerId: EntityId;
    frames: TickInputFrame[];
  }
  | { type: 'resync.full'; snapshot: GameSnapshotV1; eventEpoch: number; lastEventId: number; inputSessions?: Record<string, number> }
  | { type: 'error'; message: string };

export type ClientMessage = ClientPayload;
export type ServerMessage = ServerPayload;

export function normalizeRoomCode(code: string): string { return code.trim().toUpperCase(); }
export function isValidRoomCode(code: string): boolean { return ROOM_CODE_PATTERN.test(normalizeRoomCode(code)); }

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function generateRoomCode(length = 4): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < length; i += 1) code += ROOM_CODE_ALPHABET[bytes[i]! % ROOM_CODE_ALPHABET.length]!;
  return code;
}

export function sanitizePlayerName(name: string): string {
  const trimmed = name.trim().slice(0, 16);
  return trimmed.length > 0 ? trimmed : 'GUEST';
}
