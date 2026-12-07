import { DeathmatchMode } from '../modes/DeathmatchMode';
import { BotController } from '../bots/BotController';
import type { MatchResult } from '../modes/GameMode';
import type { ArenaId } from '../Arena';
import { DT } from '../config';
import { clearHeldPlayerInput } from '../input';
import type { EntityId } from '../match';
import { Simulation, type GameEvent } from '../Simulation';
import type { GameSnapshotV1 } from '../snapshot';
import { SeededRng } from '../rng';
import {
  CHARACTER_THEMES,
  characterThemeFor,
  fallbackPlayerAppearance,
  sanitizePlayerAppearance,
} from '../appearance';
import { TickInputRing } from './inputRing';
import {
  MAX_ROOM_PLAYERS,
  sanitizePlayerName,
  type LobbyPlayer,
  type LobbySettings,
  type ServerPayload,
  type TickInputFrame,
} from './protocol';

export type RoomPhase = 'lobby' | 'countdown' | 'playing' | 'results';

export const COUNTDOWN_MS = 2600;
export const MAX_CATCH_UP_TICKS = 4;
const INPUT_RING_CAPACITY = 64;
const OVERLOAD_REBASE_MS = 250;
const TICK_MS = DT * 1000;
const MAX_REPLAYED_LATE_ACTION_STATES = 4;

function sameActionState(a: TickInputFrame, b: TickInputFrame): boolean {
  return a.input.jump === b.input.jump
    && a.input.fire === b.input.fire
    && a.input.hook === b.input.hook;
}

/**
 * Collapse stale continuous input while preserving recent button transitions.
 * Replaying every old movement sample into future ticks manufactures extra lag.
 */
function compactLateFrames(frames: readonly TickInputFrame[]): TickInputFrame[] {
  if (frames.length === 0) return [];
  const ordered = [...frames].sort((a, b) => a.sequence - b.sequence);
  const actionRuns: TickInputFrame[] = [];
  for (const frame of ordered) {
    const previous = actionRuns.at(-1);
    if (!previous || !sameActionState(previous, frame)) actionRuns.push(frame);
    else actionRuns[actionRuns.length - 1] = frame;
  }

  const latest = ordered.at(-1)!;
  return actionRuns.slice(-MAX_REPLAYED_LATE_ACTION_STATES).map((frame) => ({
    ...frame,
    input: {
      ...frame.input,
      // Movement and aim are state, not history. Apply newest values now.
      moveX: latest.input.moveX,
      aimDirection: { ...latest.input.aimDirection },
      aimDistance: latest.input.aimDistance,
    },
  }));
}

export interface RoomAuthoritySnapshot {
  phase: RoomPhase;
  hostId: EntityId | null;
  nextPlayerId: number;
  settings: LobbySettings;
  players: LobbyPlayer[];
  tickOriginMs: number;
  ticksStarted: number;
  countdownEndsAt: number;
  matchSnapshot: GameSnapshotV1 | null;
  matchEpoch: number;
}

/** Outbound delivery — implemented by the match-server socket adapter. */
export interface RoomAuthorityTransport {
  send(playerId: EntityId, message: ServerPayload): void;
  broadcast(message: ServerPayload): void;
  now(): number;
}

export type ActiveJoinResult =
  | { ok: true; outcome: 'bot-replaced' | 'vacant-seat-filled'; player: LobbyPlayer; replacedBotId?: EntityId }
  | { ok: false; outcome: 'full' | 'invalid-phase'; error: string };

export class RoomAuthority {
  phase: RoomPhase = 'lobby';
  hostId: EntityId | null = null;
  nextPlayerId = 1;
  lobbyPlayers = new Map<EntityId, LobbyPlayer>();
  settings: LobbySettings = { arenaId: 'hookcrypt', killTarget: 15 };
  simulation: Simulation | null = null;
  tickOriginMs = 0;
  ticksStarted = 0;
  countdownEndsAt = 0;
  roomCode = '';
  private matchEpoch = 0;

  private readonly inputs = new Map<EntityId, TickInputRing>();
  private readonly lastAckTick = new Map<EntityId, number>();
  private readonly bots = new Map<EntityId, BotController>();
  private readonly transport: RoomAuthorityTransport;
  private readonly pendingEvents: GameEvent[] = [];

  constructor(transport: RoomAuthorityTransport, roomCode = '') {
    this.transport = transport;
    this.roomCode = roomCode;
  }

  get playerCount(): number {
    return this.lobbyPlayers.size;
  }

  get humanCount(): number {
    return this.players.filter((player) => !player.isBot).length;
  }

  get botCount(): number {
    return this.bots.size;
  }

  get matchId(): string {
    return this.phase === 'lobby' ? `${this.roomCode}:lobby` : `${this.roomCode}:${this.matchEpoch}`;
  }

  get players(): LobbyPlayer[] {
    return [...this.lobbyPlayers.values()].sort((a, b) => a.id - b.id);
  }

  createResyncPayload(): ServerPayload | null {
    if (!this.simulation || (this.phase !== 'playing' && this.phase !== 'countdown')) return null;
    const snapshot = this.simulation.createSnapshot();
    return {
      type: 'resync.full',
      snapshot,
      eventEpoch: this.matchEpoch,
      lastEventId: Math.max(0, snapshot.nextEventId - 1),
      inputSessions: Object.fromEntries(snapshot.players.map((player) => [String(player.id), player.input.session])),
    };
  }

  exportState(): RoomAuthoritySnapshot {
    return {
      phase: this.phase,
      hostId: this.hostId,
      nextPlayerId: this.nextPlayerId,
      settings: { ...this.settings },
      players: this.players,
      tickOriginMs: this.tickOriginMs,
      ticksStarted: this.ticksStarted,
      countdownEndsAt: this.countdownEndsAt,
      matchSnapshot: this.simulation?.createSnapshot() ?? null,
      matchEpoch: this.matchEpoch,
    };
  }

  restoreState(saved: RoomAuthoritySnapshot): void {
    this.hostId = saved.hostId;
    this.nextPlayerId = saved.nextPlayerId;
    this.settings = { ...saved.settings };
    this.lobbyPlayers = new Map(saved.players.map((player) => [player.id, player]));
    this.tickOriginMs = saved.tickOriginMs;
    this.ticksStarted = saved.ticksStarted;
    this.countdownEndsAt = saved.countdownEndsAt;
    this.matchEpoch = saved.matchEpoch;
    this.inputs.clear();
    this.lastAckTick.clear();
    this.rebuildBots();

    const canResume = (saved.phase === 'countdown' || saved.phase === 'playing')
      && saved.matchSnapshot;
    if (canResume && saved.matchSnapshot) {
      try {
        this.simulation = Simulation.fromSnapshot(saved.matchSnapshot);
        this.phase = saved.phase;
        return;
      } catch {
        // fall through to lobby
      }
    }
    this.phase = 'lobby';
    this.simulation = null;
  }

  /** Replace lobby roster (e.g. DO socket sync). Ensures host validity. */
  replaceLobby(players: LobbyPlayer[], nextPlayerId?: number): void {
    this.lobbyPlayers = new Map(players.map((player) => [player.id, player]));
    this.rebuildBots();
    if (nextPlayerId !== undefined) {
      this.nextPlayerId = Math.max(this.nextPlayerId, nextPlayerId);
    }
    if (this.hostId === null || !this.lobbyPlayers.has(this.hostId)) {
      this.hostId = [...this.lobbyPlayers.keys()].sort((a, b) => a - b)[0] ?? null;
    }
    if (
      (this.phase === 'playing' || this.phase === 'countdown')
      && this.lobbyPlayers.size < 2
    ) {
      this.phase = 'lobby';
      this.simulation = null;
      this.inputs.clear();
      this.lastAckTick.clear();
    }
  }

  join(rawName: string, rawAppearance?: unknown): { ok: true; player: LobbyPlayer } | { ok: false; error: string } {
    if (this.phase !== 'lobby') {
      return { ok: false, error: 'Match already in progress' };
    }
    if (this.lobbyPlayers.size >= MAX_ROOM_PLAYERS) {
      return { ok: false, error: 'Room is full' };
    }

    const player = this.createHuman(rawName, rawAppearance);
    this.lobbyPlayers.set(player.id, player);
    if (this.hostId === null) this.hostId = player.id;

    // Caller must register transport routing for playerId before sending welcome.
    return { ok: true, player };
  }

  joinActive(rawName: string, rawAppearance?: unknown): ActiveJoinResult {
    if ((this.phase !== 'countdown' && this.phase !== 'playing') || !this.simulation) {
      return { ok: false, outcome: 'invalid-phase', error: 'Match is not active' };
    }
    if (this.humanCount >= MAX_ROOM_PLAYERS) {
      return { ok: false, outcome: 'full', error: 'Room is full' };
    }

    const bot = this.players.find((candidate) => candidate.isBot);
    if (!bot && this.playerCount >= MAX_ROOM_PLAYERS) {
      return { ok: false, outcome: 'full', error: 'Room is full' };
    }
    if (bot) {
      this.lobbyPlayers.delete(bot.id);
      this.forgetPlayerInputs(bot.id);
      this.bots.delete(bot.id);
      this.simulation.removePlayer(bot.id, { removeOwnedProjectiles: true });
    }

    const player = this.createHuman(rawName, rawAppearance);
    this.lobbyPlayers.set(player.id, player);
    // A mid-match seat always starts from a clean input slate. Even if the
    // simulation happens to reuse an id, no held button or sequence leaks in.
    this.forgetPlayerInputs(player.id);
    this.simulation.addPlayerMidMatch({
      id: player.id,
      name: player.name,
      color: player.color,
      appearance: player.appearance,
    });
    if (this.hostId === null || !this.lobbyPlayers.has(this.hostId)) this.hostId = player.id;
    return bot
      ? { ok: true, outcome: 'bot-replaced', player, replacedBotId: bot.id }
      : { ok: true, outcome: 'vacant-seat-filled', player };
  }

  private createHuman(rawName: string, rawAppearance?: unknown): LobbyPlayer {
    const playerId = this.nextPlayerId++;
    const requestedAppearance = sanitizePlayerAppearance(
      rawAppearance,
      fallbackPlayerAppearance(playerId, rawName),
    );
    const usedThemes = new Set([...this.lobbyPlayers.values()].map((player) => player.appearance.themeId));
    const preferredIndex = CHARACTER_THEMES.findIndex((theme) => theme.id === requestedAppearance.themeId);
    let assignedTheme = CHARACTER_THEMES[preferredIndex]!;
    for (let offset = 0; offset < CHARACTER_THEMES.length; offset += 1) {
      const candidate = CHARACTER_THEMES[(preferredIndex + offset) % CHARACTER_THEMES.length]!;
      if (!usedThemes.has(candidate.id)) { assignedTheme = candidate; break; }
    }
    const appearance = { ...requestedAppearance, themeId: assignedTheme.id };
    const color = characterThemeFor(appearance.themeId).primary;
    const player: LobbyPlayer = {
      id: playerId,
      name: sanitizePlayerName(rawName),
      color,
      appearance,
      isBot: false,
    };
    return player;
  }

  addBot(name = `BOT ${this.botCount + 1}`): LobbyPlayer | null {
    const result = this.join(name, fallbackPlayerAppearance(this.nextPlayerId, name));
    if (!result.ok) return null;
    result.player.isBot = true;
    this.bots.set(result.player.id, new BotController(result.player.id, new SeededRng(result.player.id * 0x9e3779b1)));
    return result.player;
  }

  fillWithBots(target = MAX_ROOM_PLAYERS): number {
    let added = 0;
    while (this.playerCount < Math.min(MAX_ROOM_PLAYERS, target)) {
      if (!this.addBot()) break;
      added += 1;
    }
    if (added > 0) this.broadcastLobby();
    return added;
  }

  removeBots(broadcast = true): number {
    let removed = 0;
    for (const player of this.players) {
      if (!player.isBot) continue;
      this.lobbyPlayers.delete(player.id);
      this.forgetPlayerInputs(player.id);
      this.bots.delete(player.id);
      this.simulation?.removePlayer(player.id);
      removed += 1;
    }
    if (this.hostId !== null && !this.lobbyPlayers.has(this.hostId)) {
      this.hostId = this.players.find((player) => !player.isBot)?.id ?? null;
    }
    if (removed > 0 && broadcast) this.broadcastLobby();
    return removed;
  }

  /** Send welcome + lobby after the transport can route to `player.id`. */
  finalizeJoin(player: LobbyPlayer): void {
    this.transport.send(player.id, {
      type: 'welcome',
      roomCode: this.roomCode,
      playerId: player.id,
      hostId: this.hostId ?? player.id,
    });
    this.broadcastLobby();
  }

  /** Complete routing for a participant inserted into an active public match. */
  finalizeActiveJoin(player: LobbyPlayer): void {
    const simulation = this.simulation;
    if (!simulation || (this.phase !== 'countdown' && this.phase !== 'playing')) return;
    this.transport.send(player.id, {
      type: 'welcome',
      roomCode: this.roomCode,
      playerId: player.id,
      hostId: this.hostId ?? player.id,
    });
    const snapshot = simulation.createSnapshot();
    this.broadcastState(snapshot, []);
    const now = this.transport.now();
    this.transport.send(player.id, {
      type: 'match.start',
      snapshot,
      localPlayerId: player.id,
      eventEpoch: this.matchEpoch,
      serverNowMs: now,
      tickOriginMs: this.phase === 'countdown' ? this.countdownEndsAt : this.tickOriginMs,
      inputSession: snapshot.players.find((candidate) => candidate.id === player.id)?.input.session,
    });
  }

  start(
    requesterId: EntityId,
    arenaId: ArenaId,
    killTarget: number,
  ): { ok: true } | { ok: false; error: string } {
    if (!this.lobbyPlayers.has(requesterId)) {
      return { ok: false, error: 'Join the room first' };
    }
    if (requesterId !== this.hostId) {
      return { ok: false, error: 'Only the host can start' };
    }
    if (this.phase !== 'lobby') {
      return { ok: false, error: 'Match already started' };
    }
    if (this.lobbyPlayers.size < 2) {
      return { ok: false, error: 'Need at least 2 players' };
    }

    const target = Math.max(1, Math.min(50, Math.floor(killTarget)));
    this.settings = { arenaId, killTarget: target };
    const seed = (this.transport.now() ^ (Math.floor(Math.random() * 0x100000000))) >>> 0 || 1;
    const simulation = new Simulation({
      arenaId,
      killTarget: target,
      seed,
    });

    const seated = this.players;
    for (let i = 0; i < seated.length; i++) {
      const seat = seated[i]!;
      simulation.addPlayer({
        id: seat.id,
        name: seat.name,
        color: seat.color,
        appearance: seat.appearance,
        spawnIndex: i,
      });
    }
    simulation.start(new DeathmatchMode(target));
    this.simulation = simulation;
    this.inputs.clear();
    this.lastAckTick.clear();
    this.phase = 'countdown';
    this.matchEpoch += 1;
    this.countdownEndsAt = this.transport.now() + COUNTDOWN_MS;
    this.tickOriginMs = 0;
    this.ticksStarted = 0;

    const snapshot = simulation.createSnapshot();
    const now = this.transport.now();
    for (const player of seated) {
      this.transport.send(player.id, {
        type: 'match.start',
        snapshot,
        localPlayerId: player.id,
        eventEpoch: this.matchEpoch,
        serverNowMs: now,
        tickOriginMs: this.tickOriginMs,
        inputSession: snapshot.players.find((candidate) => candidate.id === player.id)?.input.session,
      });
    }
    return { ok: true };
  }

  handleInput(playerId: EntityId, ackTick: number, frames: TickInputFrame[]): void {
    if (!this.lobbyPlayers.has(playerId)) return;
    if (this.phase !== 'playing' && this.phase !== 'countdown') return;

    let ring = this.inputs.get(playerId);
    if (!ring) {
      ring = new TickInputRing(INPUT_RING_CAPACITY);
      this.inputs.set(playerId, ring);
    }

    if (Number.isFinite(ackTick) && ackTick >= 0) {
      const prev = this.lastAckTick.get(playerId) ?? 0;
      this.lastAckTick.set(playerId, Math.max(prev, Math.floor(ackTick)));
    }

    const currentTick = this.simulation?.currentTick ?? 0;
    // Tag every accepted frame with the player's current session. Frames from a
    // superseded session (before a reconnect/reseat) are dropped here so they
    // cannot be replayed into the new stream.
    const activeSession = this.simulation?.inputSessionFor(playerId) ?? 0;
    let newestIntended = 0;
    let newestOriginalIntended = 0;
    const lateFrames: TickInputFrame[] = [];
    for (const frame of frames) {
      if (frame.session !== undefined && Number.isFinite(frame.session) && frame.session !== activeSession) continue;
      const intended = Math.floor(frame.intendedTick);
      if (!Number.isFinite(intended)) continue;
      newestOriginalIntended = Math.max(newestOriginalIntended, intended);
      if (this.phase === 'playing' && intended <= currentTick) {
        lateFrames.push(frame);
        continue;
      }
      ring.push(intended, frame.sequence, frame.input, activeSession);
      newestIntended = Math.max(newestIntended, intended);
    }

    let nextLateTick = currentTick + 1;
    for (const frame of compactLateFrames(lateFrames)) {
      ring.push(nextLateTick, frame.sequence, frame.input, activeSession);
      newestIntended = Math.max(newestIntended, nextLateTick);
      nextLateTick += 1;
    }

    ring.pruneBefore(Math.max(1, currentTick - 8));

    if (this.phase === 'playing' && this.tickOriginMs > 0 && newestOriginalIntended > 0) {
      this.transport.send(playerId, {
        type: 'inputTiming',
        intendedTick: newestOriginalIntended,
        timeLeftMs: this.tickOriginMs + newestOriginalIntended * TICK_MS - this.transport.now(),
      });
    }

    void newestIntended;
  }

  private forgetPlayerInputs(playerId: EntityId): void {
    const ring = this.inputs.get(playerId);
    ring?.clear();
    this.inputs.delete(playerId);
    this.lastAckTick.delete(playerId);
  }

  /**
   * Release every held control for a player without touching its sequence or
   * session. Used on a transport drop so the character stops moving and the
   * hook detaches while the seat waits for reconnection.
   */
  releasePlayerInput(playerId: EntityId): void {
    const state = this.simulation?.inputStateFor(playerId);
    if (state) clearHeldPlayerInput(state);
    this.inputs.get(playerId)?.clear();
  }

  /**
   * Resume input for a player whose seat was kept across a short drop.
   * The old input stream (and every unprocessed frame in it) is discarded and
   * the simulation starts a fresh input session, so late frames from before the
   * drop can no longer overwrite the reconnected stream.
   */
  reconnect(playerId: EntityId): { accepted: boolean; session: number } {
    if (!this.lobbyPlayers.has(playerId)) return { accepted: false, session: 0 };
    this.forgetPlayerInputs(playerId);
    if (this.phase !== 'playing' && this.phase !== 'countdown') {
      return { accepted: true, session: 0 };
    }
    const snapshot = this.simulation?.createSnapshot();
    const local = snapshot?.players.find((player) => player.id === playerId);
    const state = this.simulation?.reconnectPlayer(playerId, { sequenceFloor: local?.input.lastSequence ?? 0 });
    return { accepted: state !== null && state !== undefined, session: state?.session ?? 0 };
  }

  disconnect(playerId: EntityId): { endedMatch: boolean } {
    if (!this.lobbyPlayers.has(playerId)) return { endedMatch: false };

    this.lobbyPlayers.delete(playerId);
    this.forgetPlayerInputs(playerId);
    this.bots.delete(playerId);

    if (this.hostId === playerId) {
      this.hostId = [...this.lobbyPlayers.keys()].sort((a, b) => a - b)[0] ?? null;
    }

    if (this.phase === 'playing' || this.phase === 'countdown') {
      this.simulation?.removePlayer(playerId);
      if (this.lobbyPlayers.size < 2) {
        this.softEndMatch();
        return { endedMatch: true };
      }
      if (this.simulation && this.phase === 'playing') {
        this.broadcastState(this.simulation.createSnapshot(), []);
      }
      return { endedMatch: false };
    }

    this.phase = 'lobby';
    this.simulation = null;
    this.broadcastLobby();
    return { endedMatch: false };
  }

  /**
   * Advance countdown / sim catch-up. Returns whether a tick loop should stay armed.
   */
  wake(): { continueLoop: boolean; shouldPersist: boolean; catchUpTicks?: number; overloadRebased?: boolean } {
    const now = this.transport.now();

    if (this.phase === 'countdown') {
      if (now >= this.countdownEndsAt) {
        this.phase = 'playing';
        this.tickOriginMs = now;
        this.ticksStarted = 0;
        return { continueLoop: true, shouldPersist: true };
      }
      return { continueLoop: true, shouldPersist: false };
    }

    if (this.phase !== 'playing' || !this.simulation) {
      return { continueLoop: false, shouldPersist: false };
    }

    const elapsed = now - this.tickOriginMs;
    const targetTicks = Math.floor(elapsed / (DT * 1000));
    const debtMs = Math.max(0, (targetTicks - this.ticksStarted) * DT * 1000);
    if (debtMs > OVERLOAD_REBASE_MS) {
      this.tickOriginMs = now - this.ticksStarted * DT * 1000;
      return { continueLoop: true, shouldPersist: true, overloadRebased: true };
    }
    let steps = Math.min(MAX_CATCH_UP_TICKS, Math.max(0, targetTicks - this.ticksStarted));
    let stepped = false;
    let catchUpTicks = 0;
    let snapshotDue = false;

    while (steps-- > 0) {
      const result = this.stepOnce();
      if (!result) break;
      stepped = true;
      catchUpTicks += 1;
      this.pendingEvents.push(...result.events);
      snapshotDue = true;
      if (result.matchEnded) {
        const simulation = this.simulation!;
        const snapshot = simulation.createSnapshot();
        const results = {
          ...simulation.mode!.getResults(simulation.modeContext()),
          durationMs: this.ticksStarted * TICK_MS,
        };
        this.broadcastState(snapshot, this.pendingEvents.splice(0));
        this.transport.broadcast({
          type: 'match.end',
          snapshot,
          results,
          eventEpoch: this.matchEpoch,
          serverNowMs: now,
          tickOriginMs: this.tickOriginMs,
        });
        this.removeBots(false);
        this.resetToLobby();
        this.broadcastLobby();
        return { continueLoop: false, shouldPersist: true };
      }
    }

    if (stepped && this.simulation) {
      if (snapshotDue) this.broadcastState(this.simulation.createSnapshot(), this.pendingEvents.splice(0));
      const shouldPersist = this.ticksStarted % 30 === 0;
      return { continueLoop: true, shouldPersist, catchUpTicks };
    }

    return { continueLoop: true, shouldPersist: false };
  }

  broadcastLobby(): void {
    if (this.hostId === null && this.lobbyPlayers.size > 0) {
      this.hostId = [...this.lobbyPlayers.keys()].sort((a, b) => a - b)[0]!;
    }
    this.transport.broadcast({
      type: 'lobby',
      players: this.players,
      hostId: this.hostId ?? 0,
      settings: this.settings,
    });
  }

  cancelMatch(message: string): void {
    this.resetToLobby();
    this.transport.broadcast({ type: 'error', message });
    this.broadcastLobby();
  }

  private softEndMatch(): void {
    const now = this.transport.now();
    if (this.simulation && this.phase === 'playing') {
      const snapshot = this.simulation.createSnapshot();
      const results = this.simulation.mode?.getResults(this.simulation.modeContext());
      if (results) {
        this.transport.broadcast({
          type: 'match.end',
          snapshot,
          results: { ...results, durationMs: this.ticksStarted * TICK_MS },
          eventEpoch: this.matchEpoch,
          serverNowMs: now,
          tickOriginMs: this.tickOriginMs,
        });
      }
    }
    this.removeBots(false);
    this.resetToLobby();
    this.broadcastLobby();
  }

  private resetToLobby(): void {
    this.phase = 'lobby';
    this.simulation = null;
    this.inputs.clear();
    this.lastAckTick.clear();
    this.tickOriginMs = 0;
    this.ticksStarted = 0;
    this.countdownEndsAt = 0;
    this.pendingEvents.length = 0;
  }

  private stepOnce(): { events: GameEvent[]; matchEnded: boolean } | null {
    const simulation = this.simulation;
    if (!simulation || this.phase !== 'playing') return null;

    const targetTick = simulation.currentTick + 1;
    const frames = [];
    for (const player of simulation.players) {
      const bot = this.bots.get(player.id);
      if (bot) {
        frames.push({
          playerId: player.id,
          sequence: targetTick,
          targetTick,
          input: bot.read(simulation, DT),
        });
        continue;
      }
      const ring = this.inputs.get(player.id);
      const buffered = ring?.getForTick(targetTick);
      if (!buffered) continue;
      const session = buffered.session || simulation.inputSessionFor(player.id);
      frames.push({
        playerId: player.id,
        sequence: buffered.sequence,
        targetTick,
        ...(session > 0 ? { session } : {}),
        input: buffered.input,
      });
    }

    const result = simulation.step(frames);
    this.ticksStarted += 1;
    return {
      events: [...result.events],
      matchEnded: simulation.mode?.isMatchOver() ?? false,
    };
  }

  private broadcastState(snapshot: GameSnapshotV1, events: GameEvent[]): void {
    this.transport.broadcast({
      type: 'state',
      snapshot,
      events,
      serverNowMs: this.transport.now(),
      tickOriginMs: this.tickOriginMs,
      eventEpoch: this.matchEpoch,
      lastProcessedInputByPlayer: Object.fromEntries(snapshot.players.map((player) => [String(player.id), player.input.lastSequence])),
    });
  }

  private rebuildBots(): void {
    this.bots.clear();
    for (const player of this.players) {
      if (!player.isBot) continue;
      this.bots.set(player.id, new BotController(player.id, new SeededRng(player.id * 0x9e3779b1)));
    }
  }
}

export type { MatchResult };
