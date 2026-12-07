import { applyImpulse, createCharacterState, resetHook, stepBallistic, stepCharacterWorld, type CharacterInput } from '@hookblast/physics';
import { Arena, getArenaDefinition, type ArenaDefinition, type ArenaId } from './Arena';
import { DT, PHYSICS_TUNING, TUNING } from './config';
import { Grenade, Player, type Explosion } from './entities';
import {
  clearHeldPlayerInput,
  createPlayerInputState,
  resolvePlayerInputs,
  type PlayerInput,
  type PlayerInputFrame,
  type PlayerInputState,
} from './input';
import {
  createMatchConfig,
  type EntityId,
  type MatchConfig,
  type MatchConfigInput,
  type PlayerDescriptor,
  type SimulationTick,
} from './match';
import { add, clamp, length, normalize, scale, sub, type Vec2 } from './math';
import { DeathmatchMode } from './modes/DeathmatchMode';
import type { GameMode, GameModeContext } from './modes/GameMode';
import { SeededRng } from './rng';
import type { PlayerAppearance } from './appearance';
import {
  cloneCharacter,
  cloneInputState,
  cloneVec2,
  restoreCharacter,
  type DeathmatchSnapshotV1,
  type GameSnapshotV1,
} from './snapshot';

export type GameEvent =
  | { id: number; tick: SimulationTick; type: 'fire'; playerId: number; position: Vec2; sourceActionSequence?: number }
  | { id: number; tick: SimulationTick; type: 'hookLaunch'; playerId: number; position: Vec2; sourceActionSequence?: number }
  | { id: number; tick: SimulationTick; type: 'hookAttach'; playerId: number; position: Vec2; sourceActionSequence?: number }
  | { id: number; tick: SimulationTick; type: 'hookRelease'; playerId: number; position: Vec2; sourceActionSequence?: number }
  | { id: number; tick: SimulationTick; type: 'jump'; jumpKind: 'ground' | 'air'; playerId: number; position: Vec2; sourceActionSequence?: number }
  | { id: number; tick: SimulationTick; type: 'respawn'; playerId: number; position: Vec2 }
  | { id: number; tick: SimulationTick; type: 'streak'; playerId: number; position: Vec2 }
  | { id: number; tick: SimulationTick; type: 'victory'; playerId: number; position: Vec2 }
  | { id: number; tick: SimulationTick; type: 'explosion'; position: Vec2; ownerId: number; spawnSequence: number }
  | { id: number; tick: SimulationTick; type: 'hit'; playerId: number; damage: number; attackerId: number; position: Vec2 }
  | { id: number; tick: SimulationTick; type: 'shieldHit'; playerId: number; attackerId: number; position: Vec2 }
  | { id: number; tick: SimulationTick; type: 'death'; victimId: number; killerId?: number; position: Vec2 }
  | { id: number; tick: SimulationTick; type: 'kill'; victimId: number; killerId: number; position: Vec2 };

export type GameEventBody = {
  [Type in GameEvent['type']]: Omit<Extract<GameEvent, { type: Type }>, 'id' | 'tick'>;
}[GameEvent['type']];

export interface SimulationStepResult {
  tick: SimulationTick;
  events: readonly GameEvent[];
}

export interface SimulationStepOptions {
  /**
   * Client prediction owner. All living characters remain in physics as
   * collision proxies, while combat, death, and respawn stay local-only.
   */
  predictionOwnerId?: EntityId;
}

export interface RemovePlayerOptions {
  removeOwnedProjectiles?: boolean;
}

export interface AddPlayerOptions {
  /**
   * Input session to adopt. Reconnects pass the session the client was told to
   * resume with; otherwise the next free session for this id is assigned.
   */
  inputSession?: number;
}

type SimulationInit = ArenaId | ArenaDefinition | MatchConfigInput;

function isArenaDefinition(value: object): value is ArenaDefinition {
  return 'solids' in value && 'spawnPoints' in value && 'id' in value;
}

function isPlayerDescriptor(value: Vec2 | PlayerDescriptor): value is PlayerDescriptor {
  return typeof value === 'object' && value !== null && 'name' in value && 'color' in value;
}

export class Simulation {
  readonly config: MatchConfig;
  readonly arena: Arena;
  readonly players: Player[] = [];
  readonly grenades: Grenade[] = [];
  readonly explosions: Explosion[] = [];
  readonly rng: SeededRng;
  private nextEntityId = 1;
  private nextEventId = 1;
  private spawnCursor = 0;
  private tick: SimulationTick = 0;
  private events: GameEvent[] = [];
  private lastStepEvents: GameEvent[] = [];
  private readonly inputStates = new Map<EntityId, PlayerInputState>();
  /**
   * Retired sequence high-water marks per player id. A removed player keeps its
   * floor so re-seating the same id starts cleanly instead of accepting the
   * retired player's leftover frames. Reconnect bumps the floor too.
   */
  private readonly inputSequenceFloors = new Map<EntityId, number>();
  private nextInputSession = 1;
  mode?: GameMode<DeathmatchSnapshotV1>;

  constructor(init: SimulationInit = 'hookcrypt') {
    if (typeof init === 'string') {
      this.config = createMatchConfig({ arenaId: init });
      this.arena = new Arena(getArenaDefinition(init));
    } else if (isArenaDefinition(init)) {
      this.config = createMatchConfig({ arenaId: init.id });
      this.arena = new Arena(init);
    } else {
      this.config = createMatchConfig(init);
      this.arena = new Arena(getArenaDefinition(this.config.arenaId));
    }
    this.rng = new SeededRng(this.config.seed);
  }

  get currentTick(): SimulationTick {
    return this.tick;
  }

  get time(): number {
    return this.tick / this.config.tickRate;
  }

  modeContext(): GameModeContext {
    return { players: this.players };
  }

  addPlayer(descriptor: PlayerDescriptor, options?: AddPlayerOptions): Player;
  addPlayer(position: Vec2, name?: string, color?: number, id?: EntityId, appearance?: PlayerAppearance): Player;
  addPlayer(
    positionOrDescriptor: Vec2 | PlayerDescriptor,
    nameOrOptions: string | AddPlayerOptions = 'Player',
    color = 0x6cf6ff,
    id?: EntityId,
    appearance?: PlayerAppearance,
    extraOptions: AddPlayerOptions = {},
  ): Player {
    const options: AddPlayerOptions = typeof nameOrOptions === 'object' ? nameOrOptions : extraOptions;
    if (isPlayerDescriptor(positionOrDescriptor)) {
      const spawnIndex = positionOrDescriptor.spawnIndex ?? this.players.length;
      const usesSpawnPoint = positionOrDescriptor.position === undefined;
      const position = positionOrDescriptor.position
        ?? this.arena.spawnPoints[spawnIndex % this.arena.spawnPoints.length];
      const player = this.insertPlayer(
        position,
        positionOrDescriptor.name,
        positionOrDescriptor.color,
        positionOrDescriptor.id,
        positionOrDescriptor.appearance,
        options,
      );
      if (usesSpawnPoint) this.spawnCursor = Math.max(this.spawnCursor, spawnIndex + 1);
      return player;
    }

    return this.insertPlayer(
      positionOrDescriptor,
      typeof nameOrOptions === 'string' ? nameOrOptions : 'Player',
      color,
      id,
      appearance,
      options,
    );
  }

  private insertPlayer(
    position: Vec2,
    name: string,
    color: number,
    id: EntityId | undefined,
    appearance: PlayerAppearance | undefined,
    options: AddPlayerOptions,
  ): Player {
    const entityId = id ?? this.nextEntityId;
    if (this.players.some((player) => player.id === entityId)) {
      throw new Error(`Duplicate player id: ${entityId}`);
    }
    this.nextEntityId = Math.max(this.nextEntityId, entityId + 1);
    const player = new Player(entityId, position, name, color, appearance);
    this.players.push(player);
    this.players.sort((a, b) => a.id - b.id);
    this.inputStates.set(entityId, this.createFreshInputState(entityId, options.inputSession));
    return player;
  }

  /** Add a fresh participant to a running match using normal respawn rules. */
  addPlayerMidMatch(descriptor: PlayerDescriptor, options: AddPlayerOptions = {}): Player {
    const point = this.arena.spawnPoints[this.spawnCursor++ % this.arena.spawnPoints.length]!;
    const { spawnIndex: _ignored, position: _ignoredPosition, ...rest } = descriptor;
    void _ignored;
    void _ignoredPosition;
    const player = this.addPlayer({ ...rest, position: { ...point } }, options);
    player.invulnerability = TUNING.combat.spawnProtection;
    return player;
  }

  /**
   * Removes a player from the roster.
   * Does not award a kill, emit death, or alter other players' scores.
   * Owned grenades remain in the world and can still damage living players;
   * kill credit is not awarded when the owner is no longer present.
   * Their input state is dropped and its sequence becomes a permanent floor so
   * re-seating the same id never inherits stale sequences or held buttons.
   */
  removePlayer(playerId: EntityId, options: RemovePlayerOptions = {}): boolean {
    const index = this.players.findIndex((player) => player.id === playerId);
    if (index < 0) return false;
    this.players.splice(index, 1);
    this.retireInputState(playerId);
    if (options.removeOwnedProjectiles) {
      for (let grenadeIndex = this.grenades.length - 1; grenadeIndex >= 0; grenadeIndex -= 1) {
        if (this.grenades[grenadeIndex]!.ownerId === playerId) this.grenades.splice(grenadeIndex, 1);
      }
    }
    return true;
  }

  /**
   * Start a new input session for a player that is already seated (e.g. a client
   * reconnecting after a short drop). Held controls are released and every
   * sequence from the previous session becomes stale; in-flight frames from
   * before the drop are then rejected on sequence and/or session.
   */
  reconnectPlayer(
    playerId: EntityId,
    options: { session?: number; sequenceFloor?: number } = {},
  ): PlayerInputState | null {
    if (!this.players.some((player) => player.id === playerId)) return null;
    const floor = Math.max(
      this.inputSequenceFloors.get(playerId) ?? 0,
      this.inputStates.get(playerId)?.lastSequence ?? 0,
      options.sequenceFloor ?? 0,
    );
    this.inputSequenceFloors.set(playerId, floor);
    const state = this.createFreshInputState(playerId, options.session, floor);
    this.inputStates.set(playerId, state);
    return state;
  }

  /** Current input session for a player (0 when absent), for reconnect handoff. */
  inputSessionFor(playerId: EntityId): number {
    return this.inputStates.get(playerId)?.session ?? 0;
  }

  /** Live input state for a seated player, or null when absent. */
  inputStateFor(playerId: EntityId): PlayerInputState | null {
    return this.inputStates.get(playerId) ?? null;
  }

  start(mode: GameMode<DeathmatchSnapshotV1>): void {
    this.mode = mode;
    mode.onMatchStart(this.modeContext());
  }

  /** Compatibility helper: returns events from the previous step once. Prefer `step()` result. */
  drainEvents(): GameEvent[] {
    const events = this.lastStepEvents;
    this.lastStepEvents = [];
    return events;
  }

  step(inputFrames: readonly PlayerInputFrame[], dt = DT, options: SimulationStepOptions = {}): SimulationStepResult {
    const predictionOwnerId = options.predictionOwnerId;
    if (predictionOwnerId === undefined && this.mode?.isMatchOver()) {
      this.lastStepEvents = [];
      return { tick: this.tick, events: [] };
    }
    const targetTick = this.tick + 1;
    this.tick = targetTick;
    this.events = [];
    const orderedPlayers = this.playersById();
    const resolved = resolvePlayerInputs(inputFrames, targetTick, orderedPlayers, this.inputStates, {
      sequenceFloors: this.inputSequenceFloors,
    });
    const active: Array<{ player: Player; physicsInput: CharacterInput }> = [];
    for (const p of orderedPlayers) {
      if (!p.alive) {
        if (predictionOwnerId !== undefined && p.id !== predictionOwnerId) continue;
        p.respawnTimer -= dt;
        if (p.respawnTimer <= 0) this.respawn(p);
      } else {
        p.invulnerability = Math.max(0, p.invulnerability - dt);
        const input = resolved.get(p.id);
        if (!input) continue;
        active.push({
          player: p,
          physicsInput: this.preparePlayer(p, input, dt, predictionOwnerId === undefined || p.id === predictionOwnerId),
        });
      }
    }
    const physicsEvents = stepCharacterWorld(active.map(({ player, physicsInput }) => ({
      state: player.physics,
      input: physicsInput,
    })), this.arena.collision, PHYSICS_TUNING, dt);
    physicsEvents.forEach((events, index) => {
      const player = active[index].player;
      const sourceActionSequence = this.inputStates.get(player.id)?.lastSequence ?? this.tick;
      if (events.some((event) => event.type === 'ground-jump')) {
        this.emit({ type: 'jump', jumpKind: 'ground', playerId: player.id, position: { ...player.position }, sourceActionSequence });
      } else if (events.some((event) => event.type === 'air-jump')) {
        this.emit({ type: 'jump', jumpKind: 'air', playerId: player.id, position: { ...player.position }, sourceActionSequence });
      }
      if (events.some((event) => event.type === 'hook-launch')) {
        this.emit({ type: 'hookLaunch', playerId: player.id, position: { ...player.position }, sourceActionSequence });
      }
      if (events.some((event) => event.type === 'hook-attach')) {
        this.emit({ type: 'hookAttach', playerId: player.id, position: { ...player.physics.hook.position }, sourceActionSequence });
      }
      if (events.some((event) => event.type === 'hook-release' || event.type === 'hook-retract')) {
        this.emit({ type: 'hookRelease', playerId: player.id, position: { ...player.position }, sourceActionSequence });
      }
    });
    for (const player of orderedPlayers) {
      if (predictionOwnerId !== undefined && player.id !== predictionOwnerId) continue;
      if (player.alive && player.position.y > this.arena.fallDeathY) this.killPlayer(player);
    }
    this.stepGrenades(dt, predictionOwnerId);
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      this.explosions[i].age += dt;
      if (this.explosions[i].age > 0.28) this.explosions.splice(i, 1);
    }
    const events = this.events.splice(0);
    this.lastStepEvents = events;
    return { tick: this.tick, events };
  }

  createSnapshot(): GameSnapshotV1 {
    return {
      version: 1,
      tick: this.tick,
      config: { ...this.config },
      nextEntityId: this.nextEntityId,
      nextEventId: this.nextEventId,
      spawnCursor: this.spawnCursor,
      rngState: this.rng.getState(),
      nextInputSession: this.nextInputSession,
      mode: this.mode?.createSnapshot() ?? {},
      players: this.playersById().map((player) => ({
        id: player.id,
        name: player.name,
        color: player.color,
        appearance: { ...player.appearance },
        physics: cloneCharacter(player.physics),
        aimDirection: cloneVec2(player.aimDirection),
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
        input: cloneInputState(this.inputStates.get(player.id) ?? createPlayerInputState()),
      })),
      inputSequenceFloors: [...this.inputSequenceFloors.entries()]
        .filter(([playerId]) => !this.players.some((player) => player.id === playerId))
        .sort(([a], [b]) => a - b)
        .map(([playerId, sequence]) => ({ playerId, sequence })),
      grenades: [...this.grenades]
        .sort((a, b) => a.id - b.id)
        .map((grenade) => ({
          id: grenade.id,
          ownerId: grenade.ownerId,
          spawnSequence: grenade.spawnSequence,
          position: cloneVec2(grenade.position),
          velocity: cloneVec2(grenade.velocity),
          age: grenade.age,
          lifetime: grenade.lifetime,
        })),
      explosions: [...this.explosions]
        .sort((a, b) => a.id - b.id)
        .map((explosion) => ({
          id: explosion.id,
          ownerId: explosion.ownerId,
          spawnSequence: explosion.spawnSequence,
          position: cloneVec2(explosion.position),
          age: explosion.age,
          radius: explosion.radius,
        })),
    };
  }

  static fromSnapshot(snapshot: GameSnapshotV1): Simulation {
    if (snapshot.version !== 1) {
      throw new Error(`Unsupported snapshot version: ${String((snapshot as { version?: unknown }).version)}`);
    }
    const simulation = new Simulation(snapshot.config);
    simulation.tick = snapshot.tick;
    simulation.nextEntityId = snapshot.nextEntityId;
    simulation.nextEventId = snapshot.nextEventId;
    simulation.spawnCursor = snapshot.spawnCursor;
    simulation.nextInputSession = Math.max(1, Math.floor(snapshot.nextInputSession ?? 1));
    simulation.rng.setState(snapshot.rngState);
    simulation.players.length = 0;
    simulation.grenades.length = 0;
    simulation.explosions.length = 0;
    simulation.inputStates.clear();
    simulation.inputSequenceFloors.clear();

    for (const playerSnap of snapshot.players) {
      const player = new Player(
        playerSnap.id,
        playerSnap.physics.position,
        playerSnap.name,
        playerSnap.color,
        playerSnap.appearance,
      );
      player.physics = restoreCharacter(playerSnap.physics);
      player.aimDirection = cloneVec2(playerSnap.aimDirection);
      player.aimDistance = playerSnap.aimDistance;
      player.fireCooldown = playerSnap.fireCooldown;
      player.health = playerSnap.health;
      player.alive = playerSnap.alive;
      player.respawnTimer = playerSnap.respawnTimer;
      player.invulnerability = playerSnap.invulnerability;
      player.kills = playerSnap.kills;
      player.deaths = playerSnap.deaths;
      player.streak = playerSnap.streak;
      player.bestStreak = playerSnap.bestStreak;
      simulation.players.push(player);
      simulation.inputStates.set(player.id, cloneInputState(playerSnap.input));
    }
    simulation.players.sort((a, b) => a.id - b.id);
    const floors = [...(snapshot.inputSequenceFloors ?? [])]
      .filter((floor) => Number.isFinite(floor.playerId) && Number.isFinite(floor.sequence))
      .sort((a, b) => a.playerId - b.playerId);
    for (const floor of floors) {
      simulation.inputSequenceFloors.set(floor.playerId, Math.max(0, floor.sequence));
    }
    for (const state of simulation.inputStates.values()) {
      simulation.nextInputSession = Math.max(simulation.nextInputSession, state.session + 1);
    }

    for (const grenadeSnap of snapshot.grenades) {
      const grenade = new Grenade(
        grenadeSnap.id,
        grenadeSnap.ownerId,
        grenadeSnap.position,
        grenadeSnap.velocity,
        Math.max(0, grenadeSnap.lifetime - grenadeSnap.age),
        grenadeSnap.spawnSequence,
      );
      grenade.age = grenadeSnap.age;
      grenade.lifetime = grenadeSnap.lifetime;
      simulation.grenades.push(grenade);
    }

    for (const explosionSnap of snapshot.explosions) {
      simulation.explosions.push({
        id: explosionSnap.id,
        ownerId: explosionSnap.ownerId,
        spawnSequence: explosionSnap.spawnSequence,
        position: cloneVec2(explosionSnap.position),
        age: explosionSnap.age,
        radius: explosionSnap.radius,
      });
    }

    const mode = new DeathmatchMode(snapshot.config.killTarget);
    mode.restoreSnapshot(snapshot.mode);
    simulation.mode = mode;
    return simulation;
  }

  private emit(body: GameEventBody): void {
    this.events.push({ ...body, id: this.nextEventId++, tick: this.tick } as GameEvent);
  }

  private playersById(): Player[] {
    return [...this.players].sort((a, b) => a.id - b.id);
  }

  /** Assign a session not yet seen for this id, or honor a requested handoff value. */
  private createFreshInputState(playerId: EntityId, session?: number, lastSequence = 0): PlayerInputState {
    const requested = session !== undefined && Number.isFinite(session) && session > 0
      ? Math.floor(session)
      : 0;
    const assigned = requested || this.nextInputSession;
    this.nextInputSession = Math.max(this.nextInputSession, assigned + 1);
    const state = createPlayerInputState(assigned, lastSequence);
    const floor = this.inputSequenceFloors.get(playerId) ?? 0;
    if (floor > 0) state.lastSequence = Math.max(state.lastSequence, floor);
    this.inputSequenceFloors.delete(playerId);
    return state;
  }

  /** Drop live input state and remember its sequence as a floor for this id. */
  private retireInputState(playerId: EntityId): void {
    const state = this.inputStates.get(playerId);
    const floor = Math.max(this.inputSequenceFloors.get(playerId) ?? 0, state?.lastSequence ?? 0);
    if (floor > 0) this.inputSequenceFloors.set(playerId, floor);
    this.inputStates.delete(playerId);
  }

  private respawn(p: Player): void {
    const point = this.arena.spawnPoints[this.spawnCursor++ % this.arena.spawnPoints.length];
    p.physics = createCharacterState(point);
    p.health = TUNING.combat.maxHealth;
    p.alive = true;
    p.invulnerability = TUNING.combat.spawnProtection;
    // A respawn is a fresh body: do not inherit held movement/hook from the
    // frame during which the player died.
    const state = this.inputStates.get(p.id);
    if (state) clearHeldPlayerInput(state);
    this.emit({ type: 'respawn', playerId: p.id, position: { ...p.position } });
  }

  private preparePlayer(p: Player, input: PlayerInput, dt: number, allowFire = true): CharacterInput {
    p.aimDirection = normalize(input.aimDirection);
    p.aimDistance = Math.min(PHYSICS_TUNING.hookLength, Math.max(0, input.aimDistance ?? PHYSICS_TUNING.hookLength));
    p.fireCooldown = Math.max(0, p.fireCooldown - dt);
    if (allowFire && input.fire && p.fireCooldown <= 0) {
      p.fireCooldown = TUNING.grenade.reload;
      const muzzle = add(p.position, scale(p.aimDirection, PHYSICS_TUNING.characterCollisionSize * 0.75));
      const velocity = scale(p.aimDirection, TUNING.grenade.speed);
      const spawnSequence = this.inputStates.get(p.id)?.lastSequence ?? this.tick;
      this.grenades.push(new Grenade(this.nextEntityId++, p.id, muzzle, velocity, TUNING.grenade.fuse, spawnSequence));
      this.emit({ type: 'fire', playerId: p.id, position: { ...muzzle }, sourceActionSequence: spawnSequence });
    }
    return {
      direction: input.moveX,
      aimDirection: input.aimDirection,
      jump: input.jump,
      hook: input.hook,
    };
  }

  private stepGrenades(dt: number, predictionOwnerId?: EntityId): void {
    const ordered = [...this.grenades].sort((a, b) => a.id - b.id);
    for (const g of ordered) {
      if (!this.grenades.includes(g)) continue;
      const result = stepBallistic(g, this.arena.collision, {
        gravity: TUNING.grenade.gravity,
        dynamicCollisionRadius: TUNING.grenade.playerImpactRadius,
        maxVelocity: PHYSICS_TUNING.maxVelocity,
      }, dt, this.playersById()
        .filter((player) => player.alive && player.id !== g.ownerId)
        .filter((player) => predictionOwnerId === undefined || player.id === predictionOwnerId)
        .map((player) => ({
          id: player.id,
          position: player.position,
          radius: PHYSICS_TUNING.characterCollisionSize,
        })));
      if (result.hit || result.expired || g.fuse <= 0) {
        this.explode(g, predictionOwnerId);
        const index = this.grenades.indexOf(g);
        if (index >= 0) this.grenades.splice(index, 1);
      }
    }
  }

  private explode(g: Grenade, predictionOwnerId?: EntityId): void {
    this.explosions.push({
      id: this.nextEntityId++,
      ownerId: g.ownerId,
      spawnSequence: g.spawnSequence,
      position: { ...g.position },
      age: 0,
      radius: TUNING.grenade.explosionRadius,
    });
    this.emit({ type: 'explosion', position: { ...g.position }, ownerId: g.ownerId, spawnSequence: g.spawnSequence });
    for (const p of this.playersById()) {
      if (predictionOwnerId !== undefined && p.id !== predictionOwnerId) continue;
      if (!p.alive) continue;
      const offset = sub(p.position, g.position);
      const distance = length(offset);
      if (distance >= TUNING.grenade.explosionRadius) continue;
      const falloff = 1 - clamp(
        (distance - TUNING.grenade.explosionInnerRadius)
          / (TUNING.grenade.explosionRadius - TUNING.grenade.explosionInnerRadius),
        0,
        1,
      );
      const multiplier = p.id === g.ownerId ? TUNING.grenade.selfImpulseMultiplier : 1;
      const direction = distance > 1e-8 ? scale(offset, 1 / distance) : { x: 0, y: 1 };
      applyImpulse(p.physics, scale(direction, TUNING.grenade.impulse * falloff * multiplier));
      if (p.id === g.ownerId) continue;
      if (p.invulnerability > 0) {
        this.emit({ type: 'shieldHit', playerId: p.id, attackerId: g.ownerId, position: { ...p.position } });
        continue;
      }
      const damage = TUNING.grenade.minDamage + (TUNING.grenade.maxDamage - TUNING.grenade.minDamage) * falloff * falloff;
      p.health -= damage;
      this.emit({ type: 'hit', playerId: p.id, damage, attackerId: g.ownerId, position: { ...p.position } });
      if (p.health <= 0) this.killPlayer(p, this.players.find((candidate) => candidate.id === g.ownerId));
    }
  }

  private killPlayer(victim: Player, killer?: Player): void {
    if (!victim.alive) return;
    victim.alive = false;
    victim.health = 0;
    victim.velocity = { x: 0, y: 0 };
    resetHook(victim.physics);
    victim.respawnTimer = TUNING.combat.respawnDelay;
    this.mode?.onPlayerKilled(this.modeContext(), victim.id, killer?.id);
    const position = { ...victim.position };
    this.emit({ type: 'death', victimId: victim.id, killerId: killer?.id, position });
    if (killer && killer.id !== victim.id) {
      this.emit({ type: 'kill', victimId: victim.id, killerId: killer.id, position });
    }
    if (killer && killer.streak > 0 && killer.streak % 2 === 0) {
      this.emit({ type: 'streak', playerId: killer.id, position: { ...killer.position } });
    }
    if (this.mode?.isMatchOver() && killer) {
      this.emit({ type: 'victory', playerId: killer.id, position: { ...killer.position } });
    }
  }
}
