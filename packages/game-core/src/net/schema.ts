import { defineTypes, MapSchema, Schema } from '@colyseus/schema';
import type { ArenaId } from '../Arena';
import {
  DEFAULT_AVATAR_STYLE,
  DEFAULT_CHARACTER_THEME_ID,
  fallbackPlayerAppearance,
  sanitizePlayerAppearance,
} from '../appearance';
import { PROTOCOL_VERSION } from './protocol';
import type { MatchResult } from '../modes/GameMode';
import type {
  CharacterSnapshotV1,
  ExplosionSnapshotV1,
  GameSnapshotV1,
  GrenadeSnapshotV1,
  PlayerSnapshotV1,
} from '../snapshot';

export class Vec2State extends Schema {
  declare x: number;
  declare y: number;
  constructor() { super(); this.x = 0; this.y = 0; }
}

export class HookStateSchema extends Schema {
  declare phase: string;
  declare position: Vec2State;
  declare direction: Vec2State;
  declare travelled: number;
  declare retractTicks: number;
  constructor() {
    super();
    this.phase = 'idle'; this.position = new Vec2State(); this.direction = new Vec2State();
    this.travelled = 0; this.retractTicks = 0;
  }
}

export class CharacterStateSchema extends Schema {
  declare position: Vec2State;
  declare velocity: Vec2State;
  declare grounded: boolean;
  declare airJumpsUsed: number;
  declare previousJump: boolean;
  declare previousHook: boolean;
  declare hook: HookStateSchema;
  constructor() {
    super();
    this.position = new Vec2State(); this.velocity = new Vec2State(); this.grounded = false;
    this.airJumpsUsed = 0; this.previousJump = false; this.previousHook = false;
    this.hook = new HookStateSchema();
  }
}

export class InputFloorStateSchema extends Schema {
  declare playerId: number; declare sequence: number;
  constructor() { super(); this.playerId = 0; this.sequence = 0; }
}

export class PlayerStateSchema extends Schema {
  declare id: number; declare name: string; declare color: number;
  declare avatarStyle: string; declare avatarSeed: string; declare themeId: string;
  declare physics: CharacterStateSchema; declare aimDirection: Vec2State;
  declare aimDistance: number; declare fireCooldown: number; declare health: number;
  declare alive: boolean; declare respawnTimer: number; declare invulnerability: number;
  declare kills: number; declare deaths: number; declare streak: number; declare bestStreak: number;
  declare inputSequence: number; declare inputSession: number; declare lastActionId: number; declare inputMoveX: number;
  declare inputAimDirection: Vec2State; declare inputAimDistance: number;
  declare inputHook: boolean; declare inputJump: boolean; declare discontinuity: number;
  declare connected: boolean; declare isBot: boolean;
  constructor() {
    super();
    this.id = 0; this.name = ''; this.color = 0; this.avatarStyle = DEFAULT_AVATAR_STYLE;
    this.avatarSeed = 'player-0'; this.themeId = DEFAULT_CHARACTER_THEME_ID;
    this.physics = new CharacterStateSchema();
    this.aimDirection = new Vec2State(); this.aimDistance = 0; this.fireCooldown = 0;
    this.health = 0; this.alive = false; this.respawnTimer = 0; this.invulnerability = 0;
    this.kills = 0; this.deaths = 0; this.streak = 0; this.bestStreak = 0;
    this.inputSequence = 0; this.inputSession = 0; this.lastActionId = 0; this.inputMoveX = 0;
    this.inputAimDirection = new Vec2State(); this.inputAimDistance = 0;
    this.inputHook = false; this.inputJump = false; this.discontinuity = 0; this.connected = true; this.isBot = false;
  }
}

export class GrenadeStateSchema extends Schema {
  declare id: number; declare ownerId: number; declare spawnSequence: number;
  declare position: Vec2State; declare velocity: Vec2State;
  declare age: number; declare lifetime: number;
  constructor() {
    super();
    this.id = 0; this.ownerId = 0; this.spawnSequence = 0; this.position = new Vec2State();
    this.velocity = new Vec2State(); this.age = 0; this.lifetime = 0;
  }
}

export class ExplosionStateSchema extends Schema {
  declare id: number; declare ownerId: number; declare spawnSequence: number;
  declare position: Vec2State; declare age: number; declare radius: number;
  constructor() {
    super();
    this.id = 0; this.ownerId = 0; this.spawnSequence = 0;
    this.position = new Vec2State(); this.age = 0; this.radius = 0;
  }
}

export class HookblastRoomState extends Schema {
  declare protocolVersion: number; declare phase: string; declare roomCode: string;
  declare roomKind: string; declare startsAtMs: number;
  declare hostId: number; declare arenaId: string; declare killTarget: number;
  declare configSeed: number; declare tickRate: number; declare matchEpoch: number;
  declare stateRevision: number; declare snapshotTick: number; declare serverNowMs: number;
  declare tickOriginMs: number; declare nextEntityId: number; declare nextEventId: number;
  declare spawnCursor: number; declare rngState: number; declare nextInputSession: number; declare winnerId: number;
  declare players: MapSchema<PlayerStateSchema>;
  declare grenades: MapSchema<GrenadeStateSchema>;
  declare explosions: MapSchema<ExplosionStateSchema>;
  declare inputFloors: MapSchema<InputFloorStateSchema>;
  constructor() {
    super();
    this.protocolVersion = PROTOCOL_VERSION; this.phase = 'lobby'; this.roomCode = ''; this.roomKind = 'private'; this.startsAtMs = 0; this.hostId = 0;
    this.arenaId = 'hookcrypt'; this.killTarget = 15; this.configSeed = 1; this.tickRate = 60;
    this.matchEpoch = 0; this.stateRevision = 0; this.snapshotTick = 0; this.serverNowMs = 0;
    this.tickOriginMs = 0; this.nextEntityId = 1; this.nextEventId = 1; this.spawnCursor = 0;
    this.rngState = 1; this.nextInputSession = 1; this.winnerId = -1; this.players = new MapSchema<PlayerStateSchema>();
    this.grenades = new MapSchema<GrenadeStateSchema>(); this.explosions = new MapSchema<ExplosionStateSchema>();
    this.inputFloors = new MapSchema<InputFloorStateSchema>();
  }
}

defineTypes(Vec2State, { x: 'float64', y: 'float64' });
defineTypes(HookStateSchema, {
  phase: 'string', position: Vec2State, direction: Vec2State, travelled: 'float64', retractTicks: 'uint32',
});
defineTypes(CharacterStateSchema, {
  position: Vec2State, velocity: Vec2State, grounded: 'boolean', airJumpsUsed: 'uint8',
  previousJump: 'boolean', previousHook: 'boolean', hook: HookStateSchema,
});
defineTypes(PlayerStateSchema, {
  id: 'uint32', name: 'string', color: 'uint32', avatarStyle: 'string', avatarSeed: 'string', themeId: 'string', physics: CharacterStateSchema,
  aimDirection: Vec2State, aimDistance: 'float64', fireCooldown: 'float64', health: 'float64',
  alive: 'boolean', respawnTimer: 'float64', invulnerability: 'float64', kills: 'int32',
  deaths: 'uint32', streak: 'uint32', bestStreak: 'uint32', inputSequence: 'uint32',
  inputSession: 'uint32', lastActionId: 'uint32', inputMoveX: 'float64', inputAimDirection: Vec2State,
  inputAimDistance: 'float64', inputHook: 'boolean', inputJump: 'boolean',
  discontinuity: 'uint32', connected: 'boolean', isBot: 'boolean',
});
defineTypes(GrenadeStateSchema, {
  id: 'uint32', ownerId: 'uint32', spawnSequence: 'uint32', position: Vec2State,
  velocity: Vec2State, age: 'float64', lifetime: 'float64',
});
defineTypes(ExplosionStateSchema, {
  id: 'uint32', ownerId: 'uint32', spawnSequence: 'uint32', position: Vec2State,
  age: 'float64', radius: 'float64',
});
defineTypes(InputFloorStateSchema, { playerId: 'uint32', sequence: 'uint32' });
defineTypes(HookblastRoomState, {
  protocolVersion: 'uint32', phase: 'string', roomCode: 'string', roomKind: 'string', startsAtMs: 'float64', hostId: 'uint32',
  arenaId: 'string', killTarget: 'uint16', configSeed: 'uint32', tickRate: 'uint16',
  matchEpoch: 'uint32', stateRevision: 'uint32', snapshotTick: 'uint32', serverNowMs: 'float64',
  tickOriginMs: 'float64', nextEntityId: 'uint32', nextEventId: 'uint32', spawnCursor: 'uint32',
  rngState: 'uint32', nextInputSession: 'uint32', winnerId: 'int32', players: { map: PlayerStateSchema },
  grenades: { map: GrenadeStateSchema }, explosions: { map: ExplosionStateSchema },
  inputFloors: { map: InputFloorStateSchema },
});

function setVec(target: Vec2State, source: { x: number; y: number }): void {
  target.x = source.x;
  target.y = source.y;
}

function syncCharacter(target: CharacterStateSchema, source: CharacterSnapshotV1): void {
  setVec(target.position, source.position);
  setVec(target.velocity, source.velocity);
  target.grounded = source.grounded;
  target.airJumpsUsed = source.airJumpsUsed;
  target.previousJump = source.previousJump;
  target.previousHook = source.previousHook;
  target.hook.phase = source.hook.phase;
  setVec(target.hook.position, source.hook.position);
  setVec(target.hook.direction, source.hook.direction);
  target.hook.travelled = source.hook.travelled;
  target.hook.retractTicks = source.hook.retractTicks;
}

function syncMap<TSource extends { id: number }, TTarget>(
  target: MapSchema<TTarget>,
  source: readonly TSource[],
  create: () => TTarget,
  update: (targetValue: TTarget, sourceValue: TSource) => void,
): void {
  const live = new Set(source.map((value) => String(value.id)));
  for (const key of [...target.keys()]) if (!live.has(key)) target.delete(key);
  for (const value of source) {
    const key = String(value.id);
    let item = target.get(key);
    if (!item) {
      item = create();
      target.set(key, item);
    }
    update(item, value);
  }
}

function syncPlayer(target: PlayerStateSchema, source: PlayerSnapshotV1): void {
  target.id = source.id;
  target.name = source.name;
  target.color = source.color;
  const appearance = sanitizePlayerAppearance(source.appearance, fallbackPlayerAppearance(source.id, source.name));
  target.avatarStyle = appearance.avatarStyle;
  target.avatarSeed = appearance.avatarSeed;
  target.themeId = appearance.themeId;
  syncCharacter(target.physics, source.physics);
  setVec(target.aimDirection, source.aimDirection);
  target.aimDistance = source.aimDistance;
  target.fireCooldown = source.fireCooldown;
  target.health = source.health;
  target.alive = source.alive;
  target.respawnTimer = source.respawnTimer;
  target.invulnerability = source.invulnerability;
  target.kills = source.kills;
  target.deaths = source.deaths;
  target.streak = source.streak;
  target.bestStreak = source.bestStreak;
  target.inputSequence = source.input.lastSequence;
  target.inputSession = source.input.session;
  target.inputMoveX = source.input.moveX;
  setVec(target.inputAimDirection, source.input.aimDirection);
  target.inputAimDistance = source.input.aimDistance;
  target.inputHook = source.input.hook;
  target.inputJump = source.input.jump;
}

function syncGrenade(target: GrenadeStateSchema, source: GrenadeSnapshotV1): void {
  target.id = source.id;
  target.ownerId = source.ownerId;
  target.spawnSequence = source.spawnSequence;
  setVec(target.position, source.position);
  setVec(target.velocity, source.velocity);
  target.age = source.age;
  target.lifetime = source.lifetime;
}

function syncExplosion(target: ExplosionStateSchema, source: ExplosionSnapshotV1): void {
  target.id = source.id;
  target.ownerId = source.ownerId;
  target.spawnSequence = source.spawnSequence;
  setVec(target.position, source.position);
  target.age = source.age;
  target.radius = source.radius;
}

export function writeSnapshotToRoomState(
  state: HookblastRoomState,
  snapshot: GameSnapshotV1,
  timing: { phase: string; matchEpoch: number; serverNowMs: number; tickOriginMs: number },
): void {
  state.phase = timing.phase;
  state.arenaId = snapshot.config.arenaId;
  state.killTarget = snapshot.config.killTarget;
  state.configSeed = snapshot.config.seed;
  state.tickRate = snapshot.config.tickRate;
  state.matchEpoch = timing.matchEpoch;
  state.snapshotTick = snapshot.tick;
  state.serverNowMs = timing.serverNowMs;
  state.tickOriginMs = timing.tickOriginMs;
  state.nextEntityId = snapshot.nextEntityId;
  state.nextEventId = snapshot.nextEventId;
  state.spawnCursor = snapshot.spawnCursor;
  state.rngState = snapshot.rngState;
  state.nextInputSession = snapshot.nextInputSession ?? state.nextInputSession;
  state.winnerId = snapshot.mode.winnerId ?? -1;
  syncMap(state.players, snapshot.players, () => new PlayerStateSchema(), syncPlayer);
  syncMap(state.grenades, snapshot.grenades, () => new GrenadeStateSchema(), syncGrenade);
  syncMap(state.explosions, snapshot.explosions, () => new ExplosionStateSchema(), syncExplosion);
  syncMap(
    state.inputFloors,
    (snapshot.inputSequenceFloors ?? []).map((floor) => ({ id: floor.playerId, sequence: floor.sequence })),
    () => new InputFloorStateSchema(),
    (target, source) => { target.playerId = source.id; target.sequence = source.sequence; },
  );
  state.stateRevision += 1;
}

function readCharacter(source: CharacterStateSchema): CharacterSnapshotV1 {
  return {
    position: { x: source.position.x, y: source.position.y },
    velocity: { x: source.velocity.x, y: source.velocity.y },
    grounded: source.grounded,
    airJumpsUsed: source.airJumpsUsed,
    previousJump: source.previousJump,
    previousHook: source.previousHook,
    hook: {
      phase: source.hook.phase as CharacterSnapshotV1['hook']['phase'],
      position: { x: source.hook.position.x, y: source.hook.position.y },
      direction: { x: source.hook.direction.x, y: source.hook.direction.y },
      travelled: source.hook.travelled,
      retractTicks: source.hook.retractTicks,
    },
  };
}

export function roomStateToSnapshot(state: HookblastRoomState): GameSnapshotV1 {
  const players = [...state.players.values()].sort((a, b) => a.id - b.id).map((player): PlayerSnapshotV1 => ({
    id: player.id,
    name: player.name,
    color: player.color,
    appearance: sanitizePlayerAppearance(
      { avatarStyle: player.avatarStyle, avatarSeed: player.avatarSeed, themeId: player.themeId },
      fallbackPlayerAppearance(player.id, player.name),
    ),
    physics: readCharacter(player.physics),
    aimDirection: { x: player.aimDirection.x, y: player.aimDirection.y },
    aimDistance: player.aimDistance,
    fireCooldown: player.fireCooldown,
    health: player.health,
    alive: player.alive,
    respawnTimer: player.respawnTimer,
    invulnerability: player.invulnerability,
    kills: player.kills,
    deaths: player.deaths,
    streak: player.streak,
    bestStreak: player.bestStreak,
    input: {
      lastSequence: player.inputSequence,
      session: player.inputSession,
      moveX: player.inputMoveX,
      aimDirection: { x: player.inputAimDirection.x, y: player.inputAimDirection.y },
      aimDistance: player.inputAimDistance,
      hook: player.inputHook,
      jump: player.inputJump,
    },
  }));
  const grenades = [...state.grenades.values()].sort((a, b) => a.id - b.id).map((grenade): GrenadeSnapshotV1 => ({
    id: grenade.id,
    ownerId: grenade.ownerId,
    spawnSequence: grenade.spawnSequence,
    position: { x: grenade.position.x, y: grenade.position.y },
    velocity: { x: grenade.velocity.x, y: grenade.velocity.y },
    age: grenade.age,
    lifetime: grenade.lifetime,
  }));
  const explosions = [...state.explosions.values()].sort((a, b) => a.id - b.id).map((explosion): ExplosionSnapshotV1 => ({
    id: explosion.id,
    ownerId: explosion.ownerId,
    spawnSequence: explosion.spawnSequence,
    position: { x: explosion.position.x, y: explosion.position.y },
    age: explosion.age,
    radius: explosion.radius,
  }));
  const inputSequenceFloors = [...state.inputFloors.values()]
    .sort((a, b) => a.playerId - b.playerId)
    .map((floor) => ({ playerId: floor.playerId, sequence: floor.sequence }));
  return {
    version: 1,
    tick: state.snapshotTick,
    config: {
      arenaId: state.arenaId as ArenaId,
      killTarget: state.killTarget,
      seed: state.configSeed,
      tickRate: 60,
    },
    nextEntityId: state.nextEntityId,
    nextEventId: state.nextEventId,
    spawnCursor: state.spawnCursor,
    rngState: state.rngState,
    nextInputSession: state.nextInputSession,
    mode: state.winnerId >= 0 ? { winnerId: state.winnerId } : {},
    players,
    inputSequenceFloors,
    grenades,
    explosions,
  };
}

export function matchResultFromRoomState(state: HookblastRoomState): MatchResult {
  const standings = [...state.players.values()]
    .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || a.id - b.id)
    .map((player) => ({
      id: player.id,
      name: player.name,
      kills: player.kills,
      deaths: player.deaths,
      bestStreak: player.bestStreak,
    }));
  return { winnerId: state.winnerId >= 0 ? state.winnerId : standings[0]?.id, durationMs: 0, standings };
}
