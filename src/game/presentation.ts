import {
  TUNING,
  type Arena,
  type GameEvent,
  type GameSnapshotV1,
  type Grenade,
  type Player,
  type PlayerInput,
  type Simulation,
  type Vec2,
} from '@hookblast/game-core';

export type RenderPlayer = Pick<
  Player,
  | 'id' | 'name' | 'color' | 'position' | 'velocity' | 'grounded' | 'airJumpsUsed' | 'hook'
  | 'appearance'
  | 'aimDirection' | 'aimDistance' | 'health' | 'alive' | 'respawnTimer'
  | 'invulnerability' | 'kills' | 'deaths' | 'streak' | 'bestStreak'
>;

export type RenderGrenade = Pick<Grenade, 'id' | 'ownerId' | 'position' | 'velocity' | 'fuse'>;

export interface RenderScene {
  readonly arenaId: string;
  readonly arena: Arena;
}

export interface RenderEvent {
  readonly event: GameEvent;
  readonly playerId?: number;
  readonly playerColor?: number;
  readonly playerStreak?: number;
  readonly playerPosition?: Vec2;
  readonly playerAimDirection?: Vec2;
  readonly affectedPlayerIds?: readonly number[];
}

export interface RenderFrame {
  arenaId: string;
  focusId: number;
  tick: number;
  players: RenderPlayer[];
  grenades: RenderGrenade[];
  events: RenderEvent[];
}

interface PlayerPose {
  x: number; y: number; vx: number; vy: number; alive: boolean;
  hookPhase: string; hookX: number; hookY: number;
}

interface GrenadePose { x: number; y: number; vx: number; vy: number }

type MutableRenderPlayer = {
  -readonly [Key in keyof RenderPlayer]: RenderPlayer[Key];
};

type MutableRenderGrenade = {
  -readonly [Key in keyof RenderGrenade]: RenderGrenade[Key];
};

export interface RenderInterpolation {
  alpha: number;
  selfId: number;
  rawAim?: PlayerInput;
}

function eventPlayerId(event: GameEvent): number | undefined {
  if ('playerId' in event) return event.playerId;
  if (event.type === 'death') return event.victimId;
  if (event.type === 'explosion') return event.ownerId;
  return undefined;
}

export function resolveRenderEvent(event: GameEvent, simulation: Simulation): RenderEvent {
  const playerId = eventPlayerId(event);
  const player = playerId === undefined
    ? undefined
    : simulation.players.find((candidate) => candidate.id === playerId);
  const affectedPlayerIds = event.type === 'explosion'
    ? simulation.players
      .filter((candidate) => Math.hypot(candidate.position.x - event.position.x, candidate.position.y - event.position.y) < TUNING.grenade.explosionRadius)
      .map((candidate) => candidate.id)
    : undefined;
  return {
    event,
    playerId,
    playerColor: player?.color,
    playerStreak: player?.streak,
    playerPosition: player ? { ...player.position } : undefined,
    playerAimDirection: player ? { ...player.aimDirection } : undefined,
    affectedPlayerIds,
  };
}

/** Temporary zero-copy adapter. Renderer boundary is clean; timeline composition replaces source later. */
export class SimulationRenderAdapter {
  private scene: RenderScene | null = null;
  private readonly frame: RenderFrame = {
    arenaId: '',
    focusId: 0,
    tick: 0,
    players: [],
    grenades: [],
    events: [],
  };
  private readonly previousPlayers = new Map<number, PlayerPose>();
  private readonly previousGrenades = new Map<number, GrenadePose>();
  private readonly playerOutput = new Map<number, MutableRenderPlayer>();
  private readonly grenadeOutput = new Map<number, MutableRenderGrenade>();

  captureBeforeTick(simulation: Simulation): void {
    for (const player of simulation.players) {
      let pose = this.previousPlayers.get(player.id);
      if (!pose) {
        pose = { x: 0, y: 0, vx: 0, vy: 0, alive: player.alive, hookPhase: 'idle', hookX: 0, hookY: 0 };
        this.previousPlayers.set(player.id, pose);
      }
      pose.x = player.position.x;
      pose.y = player.position.y;
      pose.vx = player.velocity.x;
      pose.vy = player.velocity.y;
      pose.alive = player.alive;
      pose.hookPhase = player.hook?.phase ?? 'idle';
      pose.hookX = player.hook?.position.x ?? player.position.x;
      pose.hookY = player.hook?.position.y ?? player.position.y;
    }
    for (const grenade of simulation.grenades) {
      let pose = this.previousGrenades.get(grenade.id);
      if (!pose) {
        pose = { x: 0, y: 0, vx: 0, vy: 0 };
        this.previousGrenades.set(grenade.id, pose);
      }
      pose.x = grenade.position.x;
      pose.y = grenade.position.y;
      pose.vx = grenade.velocity.x;
      pose.vy = grenade.velocity.y;
    }
  }

  sample(simulation: Simulation, focusId: number, events: readonly RenderEvent[], interpolation?: RenderInterpolation): { scene: RenderScene; frame: RenderFrame } {
    if (!this.scene || this.scene.arenaId !== simulation.arena.id) {
      this.scene = { arenaId: simulation.arena.id, arena: simulation.arena };
    }
    this.frame.arenaId = this.scene.arenaId;
    this.frame.focusId = focusId;
    this.frame.tick = simulation.currentTick;
    this.frame.players.length = 0;
    this.frame.grenades.length = 0;
    this.frame.events.length = 0;
    if (interpolation) this.sampleInterpolated(simulation, interpolation);
    else {
      this.frame.players.push(...simulation.players);
      this.frame.grenades.push(...simulation.grenades);
    }
    this.frame.events.push(...events);
    return { scene: this.scene, frame: this.frame };
  }

  sampleSnapshot(simulation: Simulation, snapshot: GameSnapshotV1, focusId: number, events: readonly RenderEvent[], rawAim?: PlayerInput): { scene: RenderScene; frame: RenderFrame } {
    if (!this.scene || this.scene.arenaId !== simulation.arena.id) this.scene = { arenaId: simulation.arena.id, arena: simulation.arena };
    this.frame.arenaId = this.scene.arenaId;
    this.frame.focusId = focusId;
    this.frame.tick = snapshot.tick;
    this.frame.players.length = 0;
    this.frame.grenades.length = 0;
    this.frame.events.length = 0;
    for (const player of snapshot.players) {
      const appearance = { ...player.appearance };
      let output = this.playerOutput.get(player.id);
      if (!output) {
        output = {
          id: player.id, name: player.name, color: player.color,
          appearance,
          position: { x: 0, y: 0 }, velocity: { x: 0, y: 0 }, grounded: player.physics.grounded,
          airJumpsUsed: player.physics.airJumpsUsed,
          hook: undefined, aimDirection: { x: 1, y: 0 }, aimDistance: player.aimDistance,
          health: player.health, alive: player.alive, respawnTimer: player.respawnTimer,
          invulnerability: player.invulnerability, kills: player.kills, deaths: player.deaths,
          streak: player.streak, bestStreak: player.bestStreak,
        };
        this.playerOutput.set(player.id, output);
      }
      output.name = player.name; output.color = player.color; output.appearance = appearance;
      output.position.x = player.physics.position.x; output.position.y = player.physics.position.y;
      output.velocity.x = player.physics.velocity.x; output.velocity.y = player.physics.velocity.y;
      output.grounded = player.physics.grounded; output.airJumpsUsed = player.physics.airJumpsUsed;
      output.health = player.health; output.alive = player.alive;
      output.respawnTimer = player.respawnTimer; output.invulnerability = player.invulnerability;
      output.kills = player.kills; output.deaths = player.deaths; output.streak = player.streak; output.bestStreak = player.bestStreak;
      const aim = player.id === focusId ? rawAim : undefined;
      output.aimDirection.x = aim?.aimDirection.x ?? player.aimDirection.x;
      output.aimDirection.y = aim?.aimDirection.y ?? player.aimDirection.y;
      output.aimDistance = aim?.aimDistance ?? player.aimDistance;
      if (player.physics.hook.phase === 'idle') output.hook = undefined;
      else {
        if (!output.hook) output.hook = { ...player.physics.hook, position: { x: 0, y: 0 }, direction: { x: 0, y: 0 } };
        output.hook.phase = player.physics.hook.phase;
        output.hook.position.x = player.physics.hook.position.x; output.hook.position.y = player.physics.hook.position.y;
        output.hook.direction.x = player.physics.hook.direction.x; output.hook.direction.y = player.physics.hook.direction.y;
        output.hook.travelled = player.physics.hook.travelled; output.hook.retractTicks = player.physics.hook.retractTicks;
      }
      this.frame.players.push(output);
    }
    for (const grenade of snapshot.grenades) {
      let output = this.grenadeOutput.get(grenade.id);
      if (!output) {
        output = { id: grenade.id, ownerId: grenade.ownerId, position: { x: 0, y: 0 }, velocity: { x: 0, y: 0 }, fuse: 0 };
        this.grenadeOutput.set(grenade.id, output);
      }
      output.position.x = grenade.position.x; output.position.y = grenade.position.y;
      output.velocity.x = grenade.velocity.x; output.velocity.y = grenade.velocity.y;
      output.fuse = Math.max(0, grenade.lifetime - grenade.age);
      this.frame.grenades.push(output);
    }
    this.frame.events.push(...events);
    return { scene: this.scene, frame: this.frame };
  }

  resetScene(): void {
    this.scene = null;
    this.previousPlayers.clear();
    this.previousGrenades.clear();
    this.playerOutput.clear();
    this.grenadeOutput.clear();
  }

  private sampleInterpolated(simulation: Simulation, interpolation: RenderInterpolation): void {
    const alpha = Math.max(0, Math.min(1, interpolation.alpha));
    for (const player of simulation.players) {
      let output = this.playerOutput.get(player.id);
      if (!output) {
        output = {
          id: player.id, name: player.name, color: player.color,
          appearance: { ...player.appearance },
          position: { ...player.position }, velocity: { ...player.velocity }, grounded: player.grounded,
          airJumpsUsed: player.airJumpsUsed,
          hook: player.hook ? { ...player.hook, position: { ...player.hook.position }, direction: { ...player.hook.direction } } : undefined,
          aimDirection: { ...player.aimDirection }, aimDistance: player.aimDistance,
          health: player.health, alive: player.alive, respawnTimer: player.respawnTimer,
          invulnerability: player.invulnerability, kills: player.kills, deaths: player.deaths,
          streak: player.streak, bestStreak: player.bestStreak,
        };
        this.playerOutput.set(player.id, output);
      }
      const previous = this.previousPlayers.get(player.id);
      const blend = previous && previous.alive === player.alive ? alpha : 1;
      output.name = player.name;
      output.color = player.color;
      output.appearance = { ...player.appearance };
      output.position.x = previous ? previous.x + (player.position.x - previous.x) * blend : player.position.x;
      output.position.y = previous ? previous.y + (player.position.y - previous.y) * blend : player.position.y;
      output.velocity.x = previous ? previous.vx + (player.velocity.x - previous.vx) * blend : player.velocity.x;
      output.velocity.y = previous ? previous.vy + (player.velocity.y - previous.vy) * blend : player.velocity.y;
      output.grounded = player.grounded;
      output.airJumpsUsed = player.airJumpsUsed;
      output.health = player.health;
      output.alive = player.alive;
      output.respawnTimer = player.respawnTimer;
      output.invulnerability = player.invulnerability;
      output.kills = player.kills;
      output.deaths = player.deaths;
      output.streak = player.streak;
      output.bestStreak = player.bestStreak;
      const rawAim = player.id === interpolation.selfId ? interpolation.rawAim : undefined;
      output.aimDirection.x = rawAim?.aimDirection.x ?? player.aimDirection.x;
      output.aimDirection.y = rawAim?.aimDirection.y ?? player.aimDirection.y;
      output.aimDistance = rawAim?.aimDistance ?? player.aimDistance;
      if (!player.hook) output.hook = undefined;
      else {
        if (!output.hook) output.hook = { ...player.hook, position: { ...player.hook.position }, direction: { ...player.hook.direction } };
        const samePhase = previous?.hookPhase === player.hook.phase;
        const blendTip = samePhase && player.hook.phase !== 'attached';
        output.hook.phase = player.hook.phase;
        output.hook.position.x = blendTip ? previous.hookX + (player.hook.position.x - previous.hookX) * alpha : player.hook.position.x;
        output.hook.position.y = blendTip ? previous.hookY + (player.hook.position.y - previous.hookY) * alpha : player.hook.position.y;
        output.hook.direction.x = player.hook.direction.x;
        output.hook.direction.y = player.hook.direction.y;
        output.hook.travelled = player.hook.travelled;
        output.hook.retractTicks = player.hook.retractTicks;
      }
      this.frame.players.push(output);
    }

    for (const grenade of simulation.grenades) {
      let output = this.grenadeOutput.get(grenade.id);
      if (!output) {
        output = { id: grenade.id, ownerId: grenade.ownerId, position: { ...grenade.position }, velocity: { ...grenade.velocity }, fuse: grenade.fuse };
        this.grenadeOutput.set(grenade.id, output);
      }
      const previous = this.previousGrenades.get(grenade.id);
      output.position.x = previous ? previous.x + (grenade.position.x - previous.x) * alpha : grenade.position.x;
      output.position.y = previous ? previous.y + (grenade.position.y - previous.y) * alpha : grenade.position.y;
      output.velocity.x = previous ? previous.vx + (grenade.velocity.x - previous.vx) * alpha : grenade.velocity.x;
      output.velocity.y = previous ? previous.vy + (grenade.velocity.y - previous.vy) * alpha : grenade.velocity.y;
      output.fuse = grenade.fuse;
      this.frame.grenades.push(output);
    }

    for (const id of this.playerOutput.keys()) {
      if (!simulation.players.some((player) => player.id === id)) {
        this.playerOutput.delete(id);
        this.previousPlayers.delete(id);
      }
    }
    for (const id of this.grenadeOutput.keys()) {
      if (!simulation.grenades.some((grenade) => grenade.id === id)) {
        this.grenadeOutput.delete(id);
        this.previousGrenades.delete(id);
      }
    }
  }
}
