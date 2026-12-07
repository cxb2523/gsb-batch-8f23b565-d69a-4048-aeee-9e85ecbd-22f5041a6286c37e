import {
  DT,
  TUNING,
  cloneVec2,
  lerp,
  type GameEvent,
  type GameSnapshotV1,
  type PlayerSnapshotV1,
  type Vec2,
} from '@hookblast/game-core';

/** Initial interpolation delay: 50 ms at 60 Hz. */
export const INTERP_DELAY_TICKS = 3;
export const INTERP_DELAY_MS = INTERP_DELAY_TICKS * (1000 / TUNING.tickRate);
const MAX_BUFFER = 48;
/** Max ticks to dead-reckon past newest snap (Evolve). */
const MAX_EVOLVE_TICKS = 3;

interface BufferEntry {
  tick: number;
  snapshot: GameSnapshotV1;
  events: GameEvent[];
}

export interface SampleResult {
  snapshot: GameSnapshotV1;
  /** Fractional render tick (snapshot timeline). */
  renderTick: number;
  intra: number;
  events: GameEvent[];
  underrun: boolean;
}

function lerpVec2Into(out: Vec2, a: Vec2, b: Vec2, t: number): void {
  out.x = lerp(a.x, b.x, t);
  out.y = lerp(a.y, b.y, t);
}

function hermiteVec2Into(out: Vec2, a: Vec2, av: Vec2, b: Vec2, bv: Vec2, t: number, spanTicks: number): void {
  const duration = spanTicks * DT;
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  const x = h00 * a.x + h10 * duration * av.x + h01 * b.x + h11 * duration * bv.x;
  const y = h00 * a.y + h10 * duration * av.y + h01 * b.y + h11 * duration * bv.y;
  out.x = Math.max(Math.min(a.x, b.x), Math.min(Math.max(a.x, b.x), x));
  out.y = Math.max(Math.min(a.y, b.y), Math.min(Math.max(a.y, b.y), y));
}

function cloneSnapshot(snapshot: GameSnapshotV1): GameSnapshotV1 {
  return {
    ...snapshot,
    config: { ...snapshot.config },
    mode: { ...snapshot.mode },
    players: snapshot.players.map((player) => ({
      ...player,
      appearance: { ...player.appearance },
      physics: {
        ...player.physics,
        position: cloneVec2(player.physics.position),
        velocity: cloneVec2(player.physics.velocity),
        hook: {
          ...player.physics.hook,
          position: cloneVec2(player.physics.hook.position),
          direction: cloneVec2(player.physics.hook.direction),
        },
      },
      aimDirection: cloneVec2(player.aimDirection),
      input: {
        ...player.input,
        aimDirection: cloneVec2(player.input.aimDirection),
      },
    })),
    grenades: snapshot.grenades.map((grenade) => ({
      ...grenade,
      position: cloneVec2(grenade.position),
      velocity: cloneVec2(grenade.velocity),
    })),
    explosions: snapshot.explosions.map((explosion) => ({
      ...explosion,
      position: cloneVec2(explosion.position),
    })),
  };
}

function copyPlayer(out: PlayerSnapshotV1, source: PlayerSnapshotV1): void {
  out.id = source.id; out.name = source.name; out.color = source.color;
  out.appearance = { ...source.appearance };
  out.fireCooldown = source.fireCooldown; out.health = source.health; out.alive = source.alive;
  out.respawnTimer = source.respawnTimer; out.invulnerability = source.invulnerability;
  out.kills = source.kills; out.deaths = source.deaths; out.streak = source.streak; out.bestStreak = source.bestStreak;
  out.aimDistance = source.aimDistance;
  out.physics.grounded = source.physics.grounded; out.physics.airJumpsUsed = source.physics.airJumpsUsed;
  out.physics.previousJump = source.physics.previousJump; out.physics.previousHook = source.physics.previousHook;
  out.physics.hook.phase = source.physics.hook.phase; out.physics.hook.travelled = source.physics.hook.travelled;
  out.physics.hook.retractTicks = source.physics.hook.retractTicks;
  Object.assign(out.physics.position, source.physics.position); Object.assign(out.physics.velocity, source.physics.velocity);
  Object.assign(out.physics.hook.position, source.physics.hook.position); Object.assign(out.physics.hook.direction, source.physics.hook.direction);
  Object.assign(out.aimDirection, source.aimDirection);
  out.input.lastSequence = source.input.lastSequence; out.input.session = source.input.session;
  out.input.moveX = source.input.moveX;
  out.input.aimDistance = source.input.aimDistance; out.input.hook = source.input.hook;
  out.input.jump = source.input.jump;
  Object.assign(out.input.aimDirection, source.input.aimDirection);
}

export function copySnapshotInto(out: GameSnapshotV1, source: GameSnapshotV1): void {
  out.tick = source.tick; out.nextEntityId = source.nextEntityId; out.nextEventId = source.nextEventId;
  out.spawnCursor = source.spawnCursor; out.rngState = source.rngState;
  out.nextInputSession = source.nextInputSession;
  out.inputSequenceFloors = source.inputSequenceFloors?.map((floor) => ({ ...floor }));
  Object.assign(out.config, source.config); Object.assign(out.mode, source.mode);
  while (out.players.length < source.players.length) out.players.push(cloneSnapshot(source).players[out.players.length]!);
  out.players.length = source.players.length;
  for (let i = 0; i < source.players.length; i++) copyPlayer(out.players[i]!, source.players[i]!);
  while (out.grenades.length < source.grenades.length) out.grenades.push({ ...source.grenades[out.grenades.length]!, position: { x: 0, y: 0 }, velocity: { x: 0, y: 0 } });
  out.grenades.length = source.grenades.length;
  for (let i = 0; i < source.grenades.length; i++) {
    const target = out.grenades[i]!; const item = source.grenades[i]!;
    target.id = item.id; target.ownerId = item.ownerId; target.spawnSequence = item.spawnSequence;
    target.age = item.age; target.lifetime = item.lifetime;
    Object.assign(target.position, item.position); Object.assign(target.velocity, item.velocity);
  }
  while (out.explosions.length < source.explosions.length) out.explosions.push({ ...source.explosions[out.explosions.length]!, position: { x: 0, y: 0 } });
  out.explosions.length = source.explosions.length;
  for (let i = 0; i < source.explosions.length; i++) {
    const target = out.explosions[i]!; const item = source.explosions[i]!;
    target.id = item.id; target.ownerId = item.ownerId; target.spawnSequence = item.spawnSequence;
    target.age = item.age; target.radius = item.radius; Object.assign(target.position, item.position);
  }
}

function blendSnapshotsInto(out: GameSnapshotV1, from: GameSnapshotV1, to: GameSnapshotV1, t: number): void {
  copySnapshotInto(out, to);
  const span = Math.max(1, to.tick - from.tick);
  for (const target of out.players) {
    const previous = from.players.find((player) => player.id === target.id);
    const next = to.players.find((player) => player.id === target.id);
    if (!previous || !next) continue;
    const distance = Math.hypot(next.physics.position.x - previous.physics.position.x, next.physics.position.y - previous.physics.position.y);
    if (previous.alive !== next.alive || previous.physics.hook.phase !== next.physics.hook.phase || distance >= 300) continue;
    hermiteVec2Into(target.physics.position, previous.physics.position, previous.physics.velocity, next.physics.position, next.physics.velocity, t, span);
    lerpVec2Into(target.physics.velocity, previous.physics.velocity, next.physics.velocity, t);
    lerpVec2Into(target.physics.hook.position, previous.physics.hook.position, next.physics.hook.position, t);
    lerpVec2Into(target.physics.hook.direction, previous.physics.hook.direction, next.physics.hook.direction, t);
    target.physics.hook.travelled = lerp(previous.physics.hook.travelled, next.physics.hook.travelled, t);
    lerpVec2Into(target.aimDirection, previous.aimDirection, next.aimDirection, t);
    const aimLength = Math.hypot(target.aimDirection.x, target.aimDirection.y) || 1;
    target.aimDirection.x /= aimLength; target.aimDirection.y /= aimLength;
    target.aimDistance = lerp(previous.aimDistance, next.aimDistance, t);
  }
  for (const target of out.grenades) {
    const previous = from.grenades.find((item) => item.id === target.id); const next = to.grenades.find((item) => item.id === target.id);
    if (!previous || !next) continue;
    if (Math.hypot(next.position.x - previous.position.x, next.position.y - previous.position.y) >= 500) continue;
    hermiteVec2Into(target.position, previous.position, previous.velocity, next.position, next.velocity, t, span);
    lerpVec2Into(target.velocity, previous.velocity, next.velocity, t); target.age = lerp(previous.age, next.age, t);
  }
  for (const target of out.explosions) {
    const previous = from.explosions.find((item) => item.id === target.id); const next = to.explosions.find((item) => item.id === target.id);
    if (!previous || !next) continue;
    lerpVec2Into(target.position, previous.position, next.position, t); target.age = lerp(previous.age, next.age, t);
  }
}

/** Velocity dead-reckon when render is slightly past newest snap (DDNet Evolve lite). */
function evolveSnapshotInto(out: GameSnapshotV1, snapshot: GameSnapshotV1, ticksAhead: number): void {
  copySnapshotInto(out, snapshot);
  const dt = DT * Math.min(MAX_EVOLVE_TICKS, Math.max(0, ticksAhead));
  for (const player of out.players) {
    if (!player.alive) continue;
    player.physics.position.x += player.physics.velocity.x * dt;
    player.physics.position.y += player.physics.velocity.y * dt;
    if (player.physics.hook.phase === 'flying') {
      player.physics.hook.position.x += player.physics.velocity.x * dt;
      player.physics.hook.position.y += player.physics.velocity.y * dt;
    }
  }
  for (const grenade of out.grenades) {
    grenade.position.x += grenade.velocity.x * dt;
    grenade.position.y += grenade.velocity.y * dt;
    grenade.age += dt;
  }
  for (const explosion of out.explosions) {
    explosion.age += dt;
  }
}

export class SnapshotInterpolator {
  private buffer: BufferEntry[] = [];
  private emittedEventIds = new Set<number>();
  private output: GameSnapshotV1 | null = null;
  private result: SampleResult | null = null;
  private readonly dueEvents: GameEvent[] = [];

  clear(): void {
    this.buffer = [];
    this.emittedEventIds.clear();
    this.output = null;
    this.result = null;
    this.dueEvents.length = 0;
  }

  get size(): number {
    return this.buffer.length;
  }

  get newestTick(): number {
    return this.buffer.length === 0 ? 0 : this.buffer[this.buffer.length - 1]!.tick;
  }

  push(snapshot: GameSnapshotV1, events: GameEvent[] = []): void {
    const tick = snapshot.tick;
    // Replace same tick if re-pushed.
    const existing = this.buffer.findIndex((entry) => entry.tick === tick);
    const entry: BufferEntry = {
      tick,
      snapshot: cloneSnapshot(snapshot),
      events: [...events],
    };
    if (existing >= 0) this.buffer[existing] = entry;
    else {
      this.buffer.push(entry);
      this.buffer.sort((a, b) => a.tick - b.tick);
    }
    if (this.buffer.length > MAX_BUFFER) {
      this.buffer.splice(0, this.buffer.length - MAX_BUFFER);
    }
  }

  /**
   * Sample by game timeline tick (not receive time).
   * @param gameTick Fractional tick from SmoothTime game clock (tick units).
   */
  sample(gameTick: number, delayTicks = INTERP_DELAY_TICKS): SampleResult | null {
    if (this.buffer.length === 0) return null;

    const renderTick = gameTick - delayTicks;
    const oldest = this.buffer[0]!;
    const newest = this.buffer[this.buffer.length - 1]!;

    if (!this.output) this.output = cloneSnapshot(oldest.snapshot);
    const snapshot = this.output;
    let intra = 1;

    if (renderTick <= oldest.tick) {
      copySnapshotInto(snapshot, oldest.snapshot);
      intra = 0;
    } else if (renderTick >= newest.tick) {
      const ahead = renderTick - newest.tick;
      evolveSnapshotInto(snapshot, newest.snapshot, ahead);
      intra = 1;
    } else {
      let laterIndex = 1;
      while (laterIndex < this.buffer.length && this.buffer[laterIndex]!.tick < renderTick) {
        laterIndex += 1;
      }
      const earlier = this.buffer[laterIndex - 1]!;
      const later = this.buffer[laterIndex]!;
      const span = later.tick - earlier.tick;
      intra = span <= 0 ? 1 : (renderTick - earlier.tick) / span;
      blendSnapshotsInto(snapshot, earlier.snapshot, later.snapshot, intra);
    }

    const events = this.collectEventsThrough(renderTick);
    if (!this.result) this.result = { snapshot, renderTick, intra, events, underrun: false };
    this.result.snapshot = snapshot;
    this.result.renderTick = renderTick;
    this.result.intra = intra;
    this.result.events = events;
    this.result.underrun = renderTick > newest.tick + 0.001;
    return this.result;
  }

  private collectEventsThrough(renderTick: number): GameEvent[] {
    const due = this.dueEvents;
    due.length = 0;
    for (const entry of this.buffer) {
      if (entry.tick > renderTick) break;
      for (const event of entry.events) {
        if (this.emittedEventIds.has(event.id)) continue;
        if (event.tick > renderTick) continue;
        this.emittedEventIds.add(event.id);
        due.push(event);
      }
    }
    // Bound emitted set growth.
    if (this.emittedEventIds.size > 500) {
      const keep = [...this.emittedEventIds].slice(-250);
      this.emittedEventIds = new Set(keep);
    }
    return due;
  }
}
