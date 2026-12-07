import {
  DT,
  MAX_INPUT_BATCH,
  Simulation,
  type ArenaId,
  type GameEvent,
  type GameSnapshotV1,
  type LobbyPlayer,
  type MatchResult,
  type PlayerAppearance,
  type PlayerInput,
  type RoomKind,
  type ServerMessage,
  type TickInputFrame,
  type Vec2,
} from '@hookblast/game-core';
import { LocalPredictor, type ReconciliationTelemetry } from './LocalPredictor';
import { RoomClient } from './RoomClient';
import { SnapshotInterpolator } from './SnapshotInterpolator';
import { SmoothTime } from './SmoothTime';

const MIN_INPUT_LEAD_TICKS = 2;
const MAX_INPUT_LEAD_TICKS = 8;
const MAX_CLOCK_TRANSIT_MS = 150;

export interface LobbyUpdate {
  players: LobbyPlayer[];
  hostId: number;
  localPlayerId: number;
  settings?: { arenaId: ArenaId; killTarget: number };
  roomKind: RoomKind;
  startsInMs: number;
}

export interface NetworkSessionHandlers {
  onLobby: (update: LobbyUpdate) => void;
  onMatchStart: (snapshot: GameSnapshotV1, localPlayerId: number) => void;
  onAuthSnapshot: (snapshot: GameSnapshotV1) => void;
  onMatchEnd: (results: MatchResult) => void;
  onError: (message: string) => void;
  onDisconnect: () => void;
}

export type RoomClientFactory = () => RoomClient;

export class NetworkSession {
  private client: RoomClient | null = null;
  private readonly predictor = new LocalPredictor();
  private readonly interpolator = new SnapshotInterpolator();
  private readonly gameTime = new SmoothTime();
  private readonly predictedTime = new SmoothTime();
  private handlers: NetworkSessionHandlers | null = null;
  private localPlayerId = 0;
  private hostId = 0;
  private kind: RoomKind = 'private';
  private startsInMs = 0;
  private lobbyPlayers: LobbyPlayer[] = [];
  private onlineResults: MatchResult | null = null;
  private nextArenaId: ArenaId | null = null;
  private startsMatchInMs: number | undefined;
  private ackTick = 0;
  private clocksReady = false;
  private predIntra = 1;
  private intentionalDisconnect = false;
  private inMatch = false;
  private latestAim: PlayerInput | null = null;
  private unsentFrames: TickInputFrame[] = [];
  private rttMs: number | null = null;
  private arrivalJitterMs = 0;
  private lastSnapshotArrivalMs = 0;
  private predictionLeadTicks = MIN_INPUT_LEAD_TICKS;
  private predictionMarginMs = MIN_INPUT_LEAD_TICKS * DT * 1000;
  private interpolationDelayMs = 50;
  private lastBufferUnderrunMs = 0;
  private bufferStableSinceMs = 0;
  private suspended = false;
  private awaitingResync = false;
  private suspendedState: Extract<ServerMessage, { type: 'state' }> | null = null;
  private eventEpoch = 0;
  private lastEventId = 0;
  private previousJump = false;
  private previousFire = false;
  private previousHook = false;
  private pendingJumpEdge = false;
  private pendingFireEdge = false;
  private pendingHookEdge = false;
  private pendingActionTransition = false;
  private lastTimingIntendedTick = 0;
  private clockOffsetMs = 0;
  private hasClockOffset = false;
  private positiveJitterP95Ms = 0;
  private readonly clockSamples: Array<{ rttMs: number; offsetMs: number }> = [];
  private readonly patchIntervalsMs: number[] = [];
  private lastLeadDecreaseMs = 0;

  constructor(private readonly createClient: RoomClientFactory = () => new RoomClient()) {}

  static createCode(): string {
    return RoomClient.createCode();
  }

  get connected(): boolean {
    return this.client?.connected ?? false;
  }

  get active(): boolean {
    return this.predictor.active;
  }

  get matchActive(): boolean {
    return this.inMatch;
  }

  get roomCode(): string {
    return this.client?.code ?? '';
  }

  get localId(): number {
    return this.localPlayerId;
  }

  get hostPlayerId(): number {
    return this.hostId;
  }

  get players(): LobbyPlayer[] {
    return this.lobbyPlayers;
  }

  get isHost(): boolean {
    return this.localPlayerId !== 0 && this.localPlayerId === this.hostId;
  }

  get results(): MatchResult | null {
    return this.onlineResults;
  }

  get clocksAreReady(): boolean {
    return this.clocksReady;
  }

  get roomKind(): RoomKind { return this.kind; }

  get lobbyStartsInMs(): number { return this.startsInMs; }

  get nextArenaIdForUi(): ArenaId | null { return this.nextArenaId; }

  get matchStartsInMs(): number | undefined { return this.startsMatchInMs; }

  get inputPredictionMarginMs(): number {
    return this.predictionMarginMs;
  }

  get roundTripTimeMs(): number | null {
    return this.rttMs;
  }

  get localPredictionTick(): number {
    return this.predictor.currentPredTick;
  }

  /** Sequence counter the predictor currently owns (advanced by resume). */
  get localInputSequence(): number {
    return this.predictor.lastSequence;
  }

  get reconciliationTelemetry(): ReconciliationTelemetry | null {
    return this.predictor.getReconciliationTelemetry();
  }

  setHandlers(handlers: NetworkSessionHandlers): void {
    this.handlers = handlers;
  }

  predictedLocalPosition(): Vec2 | null {
    const player = this.predictor.simulation?.players.find((candidate) => candidate.id === this.localPlayerId);
    return player ? { ...player.position } : null;
  }

  async connect(roomCode: string, playerName: string, appearance?: PlayerAppearance): Promise<void> {
    return this.connectPrivate(roomCode, playerName, appearance);
  }

  async connectPrivate(roomCode: string, playerName: string, appearance?: PlayerAppearance): Promise<void> {
    return this.open('private', (client, handlers) => client.connect(roomCode, handlers, playerName, appearance));
  }

  async quickPlay(playerName: string, appearance?: PlayerAppearance): Promise<void> {
    return this.open('public', (client, handlers) => client.quickPlay(handlers, playerName, appearance));
  }

  private async open(
    expectedKind: RoomKind,
    connect: (client: RoomClient, handlers: Parameters<RoomClient['connect']>[1]) => Promise<void>,
  ): Promise<void> {
    this.disconnect();
    this.kind = expectedKind;
    this.rttMs = null;
    const client = this.createClient();
    this.client = client;
    this.intentionalDisconnect = false;
    try {
      await connect(client, {
        onMessage: (message) => this.handleServerMessage(message),
        onClose: () => this.onTransportClose(),
        onDrop: () => this.onTransportDrop(),
        onReconnect: () => this.onTransportReconnect(),
        onError: (message) => this.handlers?.onError(message),
        onPong: (rttMs, sample) => {
          this.rttMs = this.rttMs === null ? rttMs : this.rttMs + (rttMs - this.rttMs) * 0.1;
          if (sample) this.recordClockSample(rttMs, sample);
          this.updatePredictionLead(performance.now());
        },
      });
      const connectedKind = client.roomKind;
      if (connectedKind === 'public' || connectedKind === 'private') this.kind = connectedKind;
    } catch (error) {
      this.disconnect();
      throw error;
    }
  }

  leave(): void {
    this.disconnect();
  }

  /** Explicit teardown; does not emit onDisconnect. */
  disconnect(): void {
    this.intentionalDisconnect = true;
    this.client?.disconnect();
    this.client = null;
    this.resetMatchState();
    this.lobbyPlayers = [];
    this.localPlayerId = 0;
    this.hostId = 0;
    this.kind = 'private';
    this.startsInMs = 0;
    this.onlineResults = null;
    this.rttMs = null;
  }

  startMatch(arenaId: ArenaId, killTarget: number): void {
    this.client?.start(arenaId, killTarget);
  }

  clearPendingInputs(): void {
    this.unsentFrames = [];
  }

  ensureClocks(snapTick: number): void {
    if (this.clocksReady) return;
    this.initClocks(snapTick);
  }

  resyncAfterPause(snapshot: GameSnapshotV1): void {
    this.ackTick = Math.max(this.ackTick, snapshot.tick);
    this.resumeFromSuspension();
  }

  suspend(): void {
    if (!this.inMatch) return;
    this.suspended = true;
    this.awaitingResync = false;
    this.suspendedState = null;
    this.clearPendingInputs();
  }

  resumeFromSuspension(): void {
    if (!this.inMatch) return;
    this.suspended = false;
    this.awaitingResync = true;
    this.suspendedState = null;
    this.clearPendingInputs();
    this.client?.requestResync(this.ackTick, 0);
  }

  setAimInput(input: PlayerInput | null): void {
    this.latestAim = input;
  }

  setAntiPingPlayers(enabled: boolean): void {
    this.predictor.setAntiPingPlayers(enabled);
  }

  tickVisual(dt: number): void {
    this.predictor.tickVisual(dt);
  }

  advance(input: PlayerInput, nowMs: number): void {
    this.latestAim = input;
    if (this.suspended || this.awaitingResync || !this.predictor.active || !this.clocksReady) return;
    this.sampleInputEdges(input);

    const predMs = this.predictedTime.get(nowMs);
    const tickMs = DT * 1000;
    const clockPredTick = Math.floor(predMs / tickMs) + 1;
    let newPredTick = clockPredTick;
    let current = this.predictor.currentPredTick;
    // Borrow at most one tick for immediate local action response. Never keep
    // pushing prediction farther ahead when several edges occur inside one tick.
    if (this.pendingActionTransition && current === clockPredTick) newPredTick = current + 1;
    const maxAdvance = 4;
    let advanced = 0;

    while (newPredTick > current && advanced < maxAdvance) {
      current += 1;
      advanced += 1;
      this.latestAim = input;
      const tickInput = this.consumeInputEdges(input);
      const { sequence, tick } = this.predictor.predict(tickInput, current);
      this.unsentFrames.push({
        intendedTick: tick,
        sequence,
        input: tickInput,
      });
    }

    // Forced action tick is speculative. Timeline catches it naturally instead
    // of being permanently shifted forward by every press/release transition.
    const renderPredMs = predMs;
    const predFloor = Math.floor(renderPredMs / tickMs);
    this.predIntra = Math.min(1, Math.max(0, (renderPredMs / tickMs) - predFloor));

    if (this.unsentFrames.length > 0) {
      const batch = this.unsentFrames.slice(0, MAX_INPUT_BATCH);
      if (this.client?.sendInputBatch(this.ackTick, batch)) this.unsentFrames.splice(0, batch.length);
      this.boundPendingInputs();
    }
  }

  composeRender(
    authSim: Simulation,
    aim: PlayerInput | null,
    nowMs: number,
  ): { snapshot: GameSnapshotV1; events: GameEvent[] } {
    const events: GameEvent[] = [];
    const gameTick = this.clocksReady
      ? this.gameTime.get(nowMs) / (DT * 1000)
      : authSim.currentTick;
    const sampled = this.interpolator.sample(gameTick, this.interpolationDelayMs / (DT * 1000));
    this.updateInterpolationDelay(sampled?.underrun ?? false, nowMs);
    if (sampled?.events.length) {
      events.push(...this.filterDelayedOnlineEvents(sampled.events));
    }
    const predictedCosmetics = this.predictor.drainPredictedCosmetics();
    if (predictedCosmetics.length > 0) events.push(...predictedCosmetics);

    const remoteSnap = sampled?.snapshot ?? authSim.createSnapshot();
    const composed = this.predictor.composeRenderSnapshot(
      remoteSnap,
      aim ?? this.latestAim ?? undefined,
      this.predIntra,
      nowMs,
    );
    if (!composed) {
      return { snapshot: remoteSnap, events };
    }
    return { snapshot: composed, events };
  }

  /** Test hook: inject a parsed server message without a live socket. */
  handleMessageForTest(message: ServerMessage): void {
    this.handleServerMessage(message);
  }

  private onTransportClose(): void {
    if (this.intentionalDisconnect) return;
    this.rttMs = null;
    this.resetMatchState();
    this.handlers?.onDisconnect();
  }

  private handleServerMessage(message: ServerMessage): void {
    switch (message.type) {
      case 'welcome':
        this.localPlayerId = message.playerId;
        this.hostId = message.hostId;
        break;
      case 'lobby':
        this.lobbyPlayers = message.players;
        this.hostId = message.hostId;
        this.kind = message.roomKind ?? 'private';
        this.startsInMs = message.startsInMs ?? 0;
        this.handlers?.onLobby({
          players: message.players,
          hostId: message.hostId,
          localPlayerId: this.localPlayerId,
          settings: message.settings
            ? { arenaId: message.settings.arenaId, killTarget: message.settings.killTarget }
            : undefined,
          roomKind: this.kind,
          startsInMs: this.startsInMs,
        });
        break;
      case 'match.start':
        this.startsMatchInMs = this.matchStartDelay(message.snapshot, message.serverNowMs, message.tickOriginMs);
        this.beginMatch(
          message.snapshot,
          message.localPlayerId,
          message.eventEpoch,
          message.serverNowMs,
          message.tickOriginMs,
        );
        this.handlers?.onMatchStart(message.snapshot, message.localPlayerId);
        break;
      case 'state':
        if (this.inMatch) {
          if (this.suspended || this.awaitingResync) {
            if (!this.suspendedState || message.snapshot.tick >= this.suspendedState.snapshot.tick) this.suspendedState = message;
            break;
          }
          this.recordSnapshotArrival(performance.now());
          this.onAuthoritativeState(
            message.snapshot,
            this.acceptUniqueEvents(message.eventEpoch, message.events),
            message.serverNowMs,
            message.tickOriginMs,
          );
        }
        break;
      case 'inputTiming':
        this.adjustPredictionMargin(message.intendedTick, message.timeLeftMs);
        break;
      case 'remote_input':
        if (
          this.inMatch
          && message.epoch === this.eventEpoch
          && message.playerId !== this.localPlayerId
        ) {
          this.predictor.ingestRemoteInput(message.playerId, message.frames);
        }
        break;
      case 'match.end':
        this.interpolator.push(message.snapshot, []);
        this.predictor.reconcile(message.snapshot);
        this.predictor.clearRemoteInputs();
        this.onlineResults = message.results;
        this.nextArenaId = message.nextArenaId ?? null;
        this.inMatch = false;
        this.handlers?.onAuthSnapshot(message.snapshot);
        this.handlers?.onMatchEnd(message.results);
        break;
      case 'resync.full':
        if (this.inMatch) {
          this.interpolator.clear();
          this.interpolator.push(message.snapshot, []);
          this.predictor.resumeSession(message.snapshot);
          this.ackTick = message.snapshot.tick;
          this.eventEpoch = message.eventEpoch;
          this.lastEventId = message.lastEventId;
          this.initClocks(message.snapshot.tick);
          this.awaitingResync = false;
          this.suspended = false;
          this.suspendedState = null;
          this.handlers?.onAuthSnapshot(message.snapshot);
        }
        break;
      case 'error':
        this.handlers?.onError(message.message);
        break;
    }
  }

  private beginMatch(
    snapshot: GameSnapshotV1,
    localPlayerId: number,
    eventEpoch: number,
    serverNowMs?: number,
    tickOriginMs?: number,
  ): void {
    this.localPlayerId = localPlayerId;
    this.inMatch = true;
    this.onlineResults = null;
    this.interpolator.clear();
    this.interpolator.push(snapshot, []);
    // A (re)join can reuse this slot with a fresh authoritative input session.
    // Resume from the snapshot instead of carrying any previous session's
    // unacked local frames.
    this.predictor.resumeSession(snapshot, localPlayerId);
    this.latestAim = null;
    this.unsentFrames = [];
    this.ackTick = snapshot.tick;
    this.clocksReady = false;
    this.predIntra = 1;
    this.eventEpoch = eventEpoch;
    this.lastEventId = Math.max(0, snapshot.nextEventId - 1);
    this.lastTimingIntendedTick = 0;
    this.resetInputEdges();
    if (snapshot.tick > 0 || ((tickOriginMs ?? 0) > 0 && (tickOriginMs ?? 0) <= (serverNowMs ?? 0))) {
      this.initClocks(snapshot.tick);
    }
  }

  private matchStartDelay(snapshot: GameSnapshotV1, serverNowMs?: number, tickOriginMs?: number): number | undefined {
    if (snapshot.tick > 0) return 0;
    const originMs = tickOriginMs ?? 0;
    if (originMs <= 0 || serverNowMs === undefined) return undefined;
    return Math.max(0, originMs - serverNowMs);
  }

  private onAuthoritativeState(
    snapshot: GameSnapshotV1,
    events: GameEvent[],
    serverNowMs: number,
    tickOriginMs: number,
  ): void {
    this.ackTick = Math.max(this.ackTick, snapshot.tick);
    this.interpolator.push(snapshot, events);
    this.predictor.reconcile(snapshot);
    this.handlers?.onAuthSnapshot(snapshot);
    if (tickOriginMs > 0 || snapshot.tick > 0) {
      this.adjustGameClock(snapshot.tick, serverNowMs);
    }
  }

  private initClocks(snapTick: number): void {
    const now = performance.now();
    const gameTarget = Math.max(0, snapTick) * DT * 1000;
    this.gameTime.init(gameTarget, now);
    this.predictedTime.init(gameTarget, now);
    this.predictionLeadTicks = MIN_INPUT_LEAD_TICKS;
    this.predictionMarginMs = this.predictionLeadTicks * DT * 1000;
    this.predictedTime.updateMargin(this.predictionMarginMs);
    this.updatePredictionLead(now);
    this.predictedTime.setAdjustSpeed('up', 2);
    this.gameTime.setAdjustSpeed('down', 2);
    this.lastTimingIntendedTick = 0;
    this.clocksReady = true;
  }

  private adjustGameClock(snapTick: number, serverNowMs: number): void {
    const now = performance.now();
    if (!this.clocksReady) {
      this.initClocks(snapTick);
      return;
    }
    const estimatedServerNow = this.hasClockOffset ? now + this.clockOffsetMs : serverNowMs + this.estimatedOneWayMs();
    const transitMs = Math.max(0, Math.min(MAX_CLOCK_TRANSIT_MS, estimatedServerNow - serverNowMs));
    const target = Math.max(0, snapTick) * DT * 1000 + transitMs;
    const current = this.gameTime.get(now);
    const timeLeftMs = target - current;
    this.gameTime.update(target, timeLeftMs, 'down', now);

    this.updatePredictionLead(now);
    const predNow = this.predictedTime.get(now);
    this.predictedTime.updateMargin(this.predictionMarginMs);
    const minPred = this.gameTime.get(now) + this.predictionMarginMs;
    if (predNow < minPred) {
      this.predictedTime.updateInt(minPred, now);
    }
    const gameNow = this.gameTime.get(now);
    if (Math.abs(predNow - gameNow) > 1_000 + this.predictionMarginMs) {
      this.predictedTime.init(gameNow, now);
      this.predictedTime.updateMargin(this.predictionMarginMs);
    }
  }

  private filterDelayedOnlineEvents(events: readonly GameEvent[]): GameEvent[] {
    return events.filter((event) => {
      if (this.predictor.wasPredictedLocalAction(event)) return false;
      if (event.type !== 'explosion') return true;
      if (event.ownerId !== this.localPlayerId) return true;
      return !this.predictor.wasPredictedLocalExplosion(event.position, event.spawnSequence);
    });
  }

  private onTransportDrop(): void {
    if (this.intentionalDisconnect || !this.inMatch) return;
    this.suspended = true;
    this.awaitingResync = true;
    this.suspendedState = null;
    this.clearPendingInputs();
  }

  private onTransportReconnect(): void {
    if (this.intentionalDisconnect || !this.inMatch) return;
    this.suspended = false;
    this.awaitingResync = true;
    this.suspendedState = null;
    this.clearPendingInputs();
  }

  private acceptUniqueEvents(epoch: number, events: readonly GameEvent[]): GameEvent[] {
    if (epoch !== this.eventEpoch) {
      this.eventEpoch = epoch;
      this.lastEventId = 0;
    }
    const unique: GameEvent[] = [];
    for (const event of events) {
      if (!Number.isSafeInteger(event.id) || event.id <= this.lastEventId) continue;
      this.lastEventId = event.id;
      unique.push(event);
    }
    return unique;
  }

  private resetMatchState(): void {
    this.interpolator.clear();
    this.predictor.clear();
    this.eventEpoch = 0;
    this.lastEventId = 0;
    this.latestAim = null;
    this.unsentFrames = [];
    this.ackTick = 0;
    this.clocksReady = false;
    this.predIntra = 1;
    this.inMatch = false;
    this.startsMatchInMs = undefined;
    this.nextArenaId = null;
    this.suspended = false;
    this.awaitingResync = false;
    this.suspendedState = null;
    this.lastSnapshotArrivalMs = 0;
    this.arrivalJitterMs = 0;
    this.interpolationDelayMs = 50;
    this.lastBufferUnderrunMs = 0;
    this.bufferStableSinceMs = 0;
    this.lastTimingIntendedTick = 0;
    this.clockOffsetMs = 0;
    this.hasClockOffset = false;
    this.positiveJitterP95Ms = 0;
    this.clockSamples.length = 0;
    this.patchIntervalsMs.length = 0;
    this.predictionLeadTicks = MIN_INPUT_LEAD_TICKS;
    this.predictionMarginMs = this.predictionLeadTicks * DT * 1000;
    this.lastLeadDecreaseMs = 0;
    this.resetInputEdges();
  }

  private sampleInputEdges(input: PlayerInput): void {
    this.pendingActionTransition ||= input.jump !== this.previousJump
      || input.fire !== this.previousFire
      || input.hook !== this.previousHook;
    this.pendingJumpEdge ||= input.jump && !this.previousJump;
    this.pendingFireEdge ||= input.fire && !this.previousFire;
    this.pendingHookEdge ||= input.hook && !this.previousHook;
    this.previousJump = input.jump;
    this.previousFire = input.fire;
    this.previousHook = input.hook;
  }

  private consumeInputEdges(input: PlayerInput): PlayerInput {
    const consumed = {
      ...input,
      aimDirection: { ...input.aimDirection },
      jump: input.jump || this.pendingJumpEdge,
      fire: input.fire || this.pendingFireEdge,
      hook: input.hook || this.pendingHookEdge,
    };
    this.pendingJumpEdge = false;
    this.pendingFireEdge = false;
    this.pendingHookEdge = false;
    this.pendingActionTransition = false;
    return consumed;
  }

  private resetInputEdges(): void {
    this.previousJump = false;
    this.previousFire = false;
    this.previousHook = false;
    this.pendingJumpEdge = false;
    this.pendingFireEdge = false;
    this.pendingHookEdge = false;
    this.pendingActionTransition = false;
  }

  private adjustPredictionMargin(intendedTick: number, timeLeftMs: number): void {
    if (!Number.isFinite(intendedTick) || !Number.isFinite(timeLeftMs)) return;
    if (intendedTick <= this.lastTimingIntendedTick) return;
    this.lastTimingIntendedTick = intendedTick;
    // Timing feedback is telemetry only. Bounded RTT/jitter estimator owns lead;
    // repeated late replies cannot wind margin upward without limit.
    this.updatePredictionLead(performance.now());
  }

  private estimatedOneWayMs(): number {
    return Math.min(MAX_CLOCK_TRANSIT_MS, Math.max(0, (this.rttMs ?? 0) * 0.5));
  }

  private recordSnapshotArrival(nowMs: number): void {
    if (this.lastSnapshotArrivalMs > 0) {
      const interval = Math.min(250, nowMs - this.lastSnapshotArrivalMs);
      this.patchIntervalsMs.push(interval);
      if (this.patchIntervalsMs.length > 64) this.patchIntervalsMs.shift();
      const positive = this.patchIntervalsMs.map((value) => Math.max(0, value - DT * 1000)).sort((a, b) => a - b);
      this.arrivalJitterMs = positive[Math.floor((positive.length - 1) * 0.95)] ?? 0;
    }
    this.lastSnapshotArrivalMs = nowMs;
  }

  private boundPendingInputs(): void {
    const maxPending = 128;
    while (this.unsentFrames.length > maxPending) {
      const removable = this.unsentFrames.findIndex((frame) => !frame.input.jump && !frame.input.fire && !frame.input.hook);
      if (removable < 0) break;
      this.unsentFrames.splice(removable, 1);
    }
  }

  private updateInterpolationDelay(underrun: boolean, nowMs: number): void {
    const tickMs = DT * 1000;
    const rawTarget = Math.max(50, Math.min(125, 2 * tickMs + this.arrivalJitterMs));
    const jitterTarget = Math.max(50, Math.min(125, Math.ceil(rawTarget / tickMs) * tickMs));
    if (jitterTarget > this.interpolationDelayMs) this.interpolationDelayMs = jitterTarget;
    if (underrun && this.interpolator.size >= 2 && nowMs - this.lastBufferUnderrunMs >= 250) {
      this.interpolationDelayMs = Math.min(125, this.interpolationDelayMs + tickMs);
      this.lastBufferUnderrunMs = nowMs;
      this.bufferStableSinceMs = nowMs;
      return;
    }
    if (!underrun) {
      if (this.bufferStableSinceMs === 0) this.bufferStableSinceMs = nowMs;
      if (nowMs - this.bufferStableSinceMs >= 5_000 && this.interpolationDelayMs > jitterTarget) {
        this.interpolationDelayMs = Math.max(jitterTarget, this.interpolationDelayMs - tickMs);
        this.bufferStableSinceMs = nowMs;
      }
    }
  }

  private recordClockSample(
    rttMs: number,
    sample: { clientSendMs: number; serverReceiveMs: number; serverSendMs: number; clientReceiveMs: number },
  ): void {
    const offsetMs = ((sample.serverReceiveMs - sample.clientSendMs) + (sample.serverSendMs - sample.clientReceiveMs)) / 2;
    this.clockSamples.push({ rttMs, offsetMs });
    if (this.clockSamples.length > 32) this.clockSamples.shift();
    const byRtt = [...this.clockSamples].sort((a, b) => a.rttMs - b.rttMs);
    const lowRtt = byRtt.slice(0, Math.max(1, Math.ceil(byRtt.length / 4)));
    this.clockOffsetMs = lowRtt.reduce((sum, value) => sum + value.offsetMs, 0) / lowRtt.length;
    this.hasClockOffset = true;
    const minimumRtt = byRtt[0]?.rttMs ?? rttMs;
    const positiveJitter = byRtt.map((value) => Math.max(0, value.rttMs - minimumRtt) / 2).sort((a, b) => a - b);
    this.positiveJitterP95Ms = positiveJitter[Math.floor((positiveJitter.length - 1) * 0.95)] ?? 0;
  }

  private updatePredictionLead(nowMs: number): void {
    const tickMs = DT * 1000;
    const desired = Math.max(
      MIN_INPUT_LEAD_TICKS,
      Math.min(
        MAX_INPUT_LEAD_TICKS,
        Math.ceil((this.estimatedOneWayMs() + this.positiveJitterP95Ms + tickMs) / tickMs),
      ),
    );
    if (desired > this.predictionLeadTicks) {
      this.predictionLeadTicks = desired;
      this.lastLeadDecreaseMs = nowMs;
    } else if (desired < this.predictionLeadTicks && nowMs - this.lastLeadDecreaseMs >= 5_000) {
      this.predictionLeadTicks -= 1;
      this.lastLeadDecreaseMs = nowMs;
    }
    this.predictionMarginMs = this.predictionLeadTicks * tickMs;
    this.predictedTime.updateMargin(this.predictionMarginMs);
  }
}
