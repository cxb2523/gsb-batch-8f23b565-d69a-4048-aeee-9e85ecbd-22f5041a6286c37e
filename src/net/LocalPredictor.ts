import {
  DT,
  PHYSICS_TUNING,
  Simulation,
  TUNING,
  TickInputRing,
  cloneVec2,
  lerp,
  type ExplosionSnapshotV1,
  type GameEvent,
  type GameSnapshotV1,
  type GrenadeSnapshotV1,
  type PlayerInput,
  type PlayerSnapshotV1,
  type SimulationTick,
  type Vec2,
} from '@hookblast/game-core';
import { copySnapshotInto } from './SnapshotInterpolator';

const MAX_VISUAL_OFFSET = 48;
/** Remotes mispredict more than local; absorb large errors into a glide offset. */
const MAX_REMOTE_VISUAL_OFFSET = 600;
const REMOTE_HARD_DISCONTINUITY = 800;
const REMOTE_OFFSET_EPSILON = 0.5;
/** Local snaps back fast; remotes glide slowly to hide AntiPing mispredictions. */
const LOCAL_CORRECTION_FREQ = 6;
const REMOTE_CORRECTION_FREQ = 2.5;
/**
 * Must cover fuse detonations for a fire that lands near the prediction tip.
 * Old cap of 120 == fuse ticks, so airburst tip sims never reached explode.
 */
const GRENADE_FUSE_TICKS = Math.ceil(TUNING.grenade.fuse * TUNING.tickRate);
const MAX_PRED_AHEAD_TICKS = GRENADE_FUSE_TICKS + Math.ceil(TUNING.tickRate * 1.5);
const INPUT_RING_CAPACITY = MAX_PRED_AHEAD_TICKS + 32;
/** Auth boom may suppress one drained tip cosmetic within this radius. */
const AUTH_EXPLOSION_SUPPRESS_DIST = 64;
const MAX_PLAYED_LOCAL_EXPLOSIONS = 32;
const MAX_DETONATED_GRENADE_IDS = 64;
const MAX_PLAYED_LOCAL_ACTIONS = 64;

type PredictedLocalAction = Extract<GameEvent, {
  type: 'fire' | 'jump' | 'hookLaunch' | 'hookAttach' | 'hookRelease';
}>;

interface PlayedLocalBoom {
  position: Vec2;
  spawnSequence: number;
  /** Each tip boom suppresses at most one delayed auth explosion event. */
  consumedByAuth: boolean;
}

interface LocalGrenadePose {
  position: Vec2;
  spawnSequence: number;
}

interface DetonatedLocalGrenade {
  id: number;
  spawnSequence: number;
}

interface PlayedLocalAction {
  type: PredictedLocalAction['type'];
  sourceActionSequence?: number;
  consumedByAuth: boolean;
}

export interface ReconciliationTelemetry {
  correctionDistance: number;
  renderedDiscontinuity: number;
}

function cloneInput(input: PlayerInput): PlayerInput {
  return {
    moveX: input.moveX,
    aimDirection: cloneVec2(input.aimDirection),
    aimDistance: input.aimDistance,
    jump: input.jump,
    fire: input.fire,
    hook: input.hook,
  };
}

function lerpVec2(a: Vec2, b: Vec2, t: number): Vec2 {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) };
}

function clonePlayerSnapshot(player: PlayerSnapshotV1): PlayerSnapshotV1 {
  return {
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
  };
}

function cloneSnapshot(snapshot: GameSnapshotV1): GameSnapshotV1 {
  return {
    ...snapshot,
    config: { ...snapshot.config },
    mode: { ...snapshot.mode },
    players: snapshot.players.map(clonePlayerSnapshot),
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

function dist2(a: Vec2, b: Vec2): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return dx * dx + dy * dy;
}

function clampOffset(offset: Vec2, maxOffset = MAX_VISUAL_OFFSET): Vec2 {
  const len = Math.hypot(offset.x, offset.y);
  if (len <= maxOffset || len === 0) return offset;
  const scale = maxOffset / len;
  return { x: offset.x * scale, y: offset.y * scale };
}

function predictionWorldSnapshot(snapshot: GameSnapshotV1, localPlayerId: number): GameSnapshotV1 {
  const island = cloneSnapshot(snapshot);
  // Remote characters stay as speculative collision proxies. Combat objects
  // remain ownership-scoped because their remote future cannot be predicted.
  island.grenades = island.grenades.filter((grenade) => grenade.ownerId === localPlayerId);
  island.explosions = island.explosions.filter((explosion) => explosion.ownerId === localPlayerId);
  island.mode = {};
  return island;
}

export class LocalPredictor {
  private prediction: Simulation | null = null;
  private authSnapshot: GameSnapshotV1 | null = null;
  private localPlayerId = 0;
  private sequence = 0;
  private readonly localRing = new TickInputRing(INPUT_RING_CAPACITY);
  private visualOffsets = new Map<number, Vec2>();
  private lastPresentedPositions = new Map<number, Vec2>();
  private prevPos: Vec2 | null = null;
  private prevHookPos: Vec2 | null = null;
  private currPos: Vec2 | null = null;
  private currHookPos: Vec2 | null = null;
  private lastRenderIntra = 1;
  private reconciliationTelemetry: ReconciliationTelemetry | null = null;
  private predTick = 0;
  private pendingCosmetics: GameEvent[] = [];
  private readonly playedLocalBooms: PlayedLocalBoom[] = [];
  /** Tip detonations already queued/played. Stable spawn token also hides stale auth copies. */
  private readonly detonatedLocalGrenades: DetonatedLocalGrenade[] = [];
  private readonly playedLocalActions: PlayedLocalAction[] = [];
  private previousTipSnapshot: GameSnapshotV1 | null = null;
  private tipSnapshot: GameSnapshotV1 | null = null;
  private composedSnapshot: GameSnapshotV1 | null = null;
  private antiPingPlayers = false;
  private remoteRings = new Map<number, TickInputRing>();

  get active(): boolean {
    return this.prediction !== null;
  }

  get simulation(): Simulation | null {
    return this.prediction;
  }

  get lastSequence(): number {
    return this.sequence;
  }

  get currentPredTick(): SimulationTick {
    return this.predTick;
  }

  getVisualOffset(): Vec2 {
    const offset = this.visualOffsets.get(this.localPlayerId);
    return offset ? { ...offset } : { x: 0, y: 0 };
  }

  setAntiPingPlayers(enabled: boolean): void {
    if (this.antiPingPlayers === enabled) return;
    this.antiPingPlayers = enabled;
    if (!enabled) this.clearRemotePresentationState();
  }

  ingestRemoteInput(
    playerId: number,
    frames: ReadonlyArray<{ intendedTick: SimulationTick; sequence: number; input: PlayerInput }>,
  ): void {
    if (playerId === this.localPlayerId || frames.length === 0) return;
    let ring = this.remoteRings.get(playerId);
    if (!ring) {
      ring = new TickInputRing(INPUT_RING_CAPACITY);
      this.remoteRings.set(playerId, ring);
    }
    for (const frame of frames) {
      ring.push(frame.intendedTick, frame.sequence, frame.input);
    }
  }

  clearRemoteInputs(): void {
    this.remoteRings.clear();
  }

  pruneRemoteInputs(authTick: SimulationTick): void {
    for (const ring of this.remoteRings.values()) {
      ring.pruneBefore(authTick);
    }
  }

  getReconciliationTelemetry(): ReconciliationTelemetry | null {
    return this.reconciliationTelemetry ? { ...this.reconciliationTelemetry } : null;
  }

  clear(): void {
    this.prediction = null;
    this.authSnapshot = null;
    this.localPlayerId = 0;
    this.sequence = 0;
    this.localRing.clear();
    this.remoteRings.clear();
    this.predTick = 0;
    this.previousTipSnapshot = null;
    this.tipSnapshot = null;
    this.composedSnapshot = null;
    this.resetCosmeticState();
    this.resetVisualState();
  }

  start(snapshot: GameSnapshotV1, localPlayerId: number): void {
    this.localPlayerId = localPlayerId;
    this.authSnapshot = predictionWorldSnapshot(snapshot, localPlayerId);
    this.prediction = Simulation.fromSnapshot(this.authSnapshot);
    this.tipSnapshot = this.prediction.createSnapshot();
    this.previousTipSnapshot = cloneSnapshot(this.tipSnapshot);
    this.localRing.clear();
    this.remoteRings.clear();
    this.resetCosmeticState();
    const local = snapshot.players.find((player) => player.id === localPlayerId);
    this.sequence = local?.input.lastSequence ?? 0;
    this.predTick = snapshot.tick;
    this.resetVisualState();
    const player = this.prediction.players.find((candidate) => candidate.id === localPlayerId);
    if (player) {
      this.currPos = cloneVec2(player.position);
      this.currHookPos = cloneVec2(player.physics.hook.position);
      this.prevPos = cloneVec2(player.position);
      this.prevHookPos = cloneVec2(player.physics.hook.position);
    }
  }

  /**
   * Rebase local prediction onto a fresh authoritative snapshot and input
   * session after a (re)join or reconnect. Unacknowledged frames from the
   * previous session are discarded, and the local sequence counter restarts
   * past the server's. When `joinPlayerId` is supplied this doubles as a
   * fresh `start` for a slot that was previously (or concurrently) in use.
   */
  resumeSession(snapshot: GameSnapshotV1, joinPlayerId?: number): void {
    if (joinPlayerId !== undefined) {
      this.localPlayerId = joinPlayerId;
      this.prediction = null;
    }
    if (!this.prediction || this.localPlayerId === 0) {
      if (joinPlayerId === undefined) return;
      this.start(snapshot, joinPlayerId);
      return;
    }
    this.authSnapshot = predictionWorldSnapshot(snapshot, this.localPlayerId);
    const local = this.authSnapshot.players.find((player) => player.id === this.localPlayerId);
    this.localRing.clear();
    this.remoteRings.clear();
    this.sequence = local?.input.lastSequence ?? 0;
    const tip = Math.max(this.predTick, snapshot.tick);
    this.repredictTo(tip);
    this.previousTipSnapshot = this.tipSnapshot;
    this.tipSnapshot = this.prediction.createSnapshot();
    this.resetVisualState();
  }

  /**
   * Advance local prediction one tick with the given input.
   * Intended tick is prediction.currentTick + 1 unless overridden.
   */
  predict(input: PlayerInput, intendedTick?: SimulationTick): { sequence: number; tick: SimulationTick } {
    if (!this.prediction) {
      throw new Error('LocalPredictor not started');
    }
    if (this.currPos) this.prevPos = cloneVec2(this.currPos);
    if (this.currHookPos) this.prevHookPos = cloneVec2(this.currHookPos);
    this.previousTipSnapshot = this.tipSnapshot;

    this.sequence += 1;
    const targetTick = intendedTick ?? (this.prediction.currentTick + 1);
    const frameInput = cloneInput(input);
    this.localRing.push(targetTick, this.sequence, frameInput);
    if (targetTick === this.predTick + 1) this.advancePredictionOneTick(targetTick);
    else this.repredictTo(targetTick);

    const player = this.prediction.players.find((candidate) => candidate.id === this.localPlayerId);
    if (player) {
      this.currPos = cloneVec2(player.position);
      this.currHookPos = cloneVec2(player.physics.hook.position);
      if (!this.prevPos) this.prevPos = cloneVec2(this.currPos);
      if (!this.prevHookPos) this.prevHookPos = cloneVec2(this.currHookPos);
    }
    this.tipSnapshot = this.prediction.createSnapshot();

    return { sequence: this.sequence, tick: targetTick };
  }

  /** Local-owned explosion cosmetics captured from the prediction tip (once each). */
  drainPredictedCosmetics(): GameEvent[] {
    this.recoverExplosionCosmeticsFromState();
    if (this.pendingCosmetics.length === 0) return [];
    const events = this.pendingCosmetics;
    this.pendingCosmetics = [];
    // Only mark auth-suppress slots after handoff so a lost queue cannot mute auth FX.
    for (const event of events) {
      if (event.type === 'explosion') {
        this.playedLocalBooms.push({
          position: cloneVec2(event.position),
          spawnSequence: event.spawnSequence,
          consumedByAuth: false,
        });
      } else if (this.isPredictedLocalAction(event)) {
        this.playedLocalActions.push({
          type: event.type,
          sourceActionSequence: event.sourceActionSequence,
          consumedByAuth: false,
        });
      }
    }
    while (this.playedLocalBooms.length > MAX_PLAYED_LOCAL_EXPLOSIONS) {
      this.playedLocalBooms.shift();
    }
    while (this.playedLocalActions.length > MAX_PLAYED_LOCAL_ACTIONS) {
      this.playedLocalActions.shift();
    }
    return events;
  }

  /**
   * One-shot: consume one drained tip boom near this auth explosion to suppress delayed FX.
   * A second nearby nade keeps its own tip boom / auth boom pair.
   */
  wasPredictedLocalExplosion(position: Vec2, spawnSequence: number): boolean {
    const maxDist2 = AUTH_EXPLOSION_SUPPRESS_DIST * AUTH_EXPLOSION_SUPPRESS_DIST;
    let best: PlayedLocalBoom | undefined;
    let bestDist = maxDist2;
    for (const played of this.playedLocalBooms) {
      if (played.consumedByAuth) continue;
      if (spawnSequence !== 0) {
        if (played.spawnSequence !== spawnSequence) continue;
        best = played;
        break;
      }
      const d = dist2(played.position, position);
      if (d <= bestDist) {
        bestDist = d;
        best = played;
      }
    }
    if (!best) return false;
    best.consumedByAuth = true;
    return true;
  }

  /** Hard snap merge + full forward resim (DDNet style). */
  reconcile(snapshot: GameSnapshotV1): void {
    if (!this.prediction || this.localPlayerId === 0) return;

    const before = this.localPosition();
    const beforePresented = this.lastPresentedPositions.has(this.localPlayerId)
      ? cloneVec2(this.lastPresentedPositions.get(this.localPlayerId)!)
      : this.presentedBodyPosition(this.lastRenderIntra);
    const previousAuthLocal = this.authSnapshot?.players.find((player) => player.id === this.localPlayerId);
    const local = snapshot.players.find((player) => player.id === this.localPlayerId);
    const ackedSequence = local?.input.lastSequence ?? 0;

    this.authSnapshot = predictionWorldSnapshot(snapshot, this.localPlayerId);
    this.sequence = Math.max(this.sequence, ackedSequence);
    // Server may apply late input at a newer tick than originally intended.
    // Keep every unacknowledged sequence and replay it after auth state.
    this.localRing.rebaseAfterSequence(ackedSequence, snapshot.tick + 1);
    this.pruneRemoteInputs(snapshot.tick);

    const tip = Math.max(
      this.predTick,
      snapshot.tick,
      this.localRing.newest()?.intendedTick ?? snapshot.tick,
    );
    this.repredictTo(tip);

    const after = this.localPosition();
    let hardDiscontinuity = !local?.alive || previousAuthLocal?.alive !== local?.alive;
    const correction = before && after
      ? Math.hypot(before.x - after.x, before.y - after.y)
      : 0;
    if (before && after) {
      hardDiscontinuity ||= correction > 160;
    }

    // Preserve pose player actually saw. Tip-to-tip correction is insufficient
    // while render sits between previous/current prediction ticks.
    const correctedBase = this.interpolatedBodyPosition(this.lastRenderIntra);
    if (hardDiscontinuity || !beforePresented || !correctedBase) {
      this.visualOffsets.delete(this.localPlayerId);
      if (correctedBase) {
        this.lastPresentedPositions.set(this.localPlayerId, cloneVec2(correctedBase));
      } else {
        this.lastPresentedPositions.delete(this.localPlayerId);
      }
    } else {
      const unclampedOffset = {
        x: beforePresented.x - correctedBase.x,
        y: beforePresented.y - correctedBase.y,
      };
      const newOffset = clampOffset(unclampedOffset);
      this.visualOffsets.set(this.localPlayerId, newOffset);
      this.lastPresentedPositions.set(
        this.localPlayerId,
        this.constrainPresentedPosition(correctedBase, newOffset),
      );
    }

    // Roll tip history before remote offsets so correction uses the same
    // previousTip→tip blend base as composeRenderSnapshot.
    if (previousAuthLocal?.physics.hook.phase !== local?.physics.hook.phase && this.currHookPos) {
      this.prevHookPos = cloneVec2(this.currHookPos);
    }
    this.previousTipSnapshot = this.tipSnapshot ?? this.previousTipSnapshot;
    this.tipSnapshot = this.prediction.createSnapshot();
    this.updateRemoteVisualOffsets();

    if (import.meta.env.DEV) {
      const afterPresented = this.presentedBodyPosition(this.lastRenderIntra);
      this.reconciliationTelemetry = {
        correctionDistance: correction,
        renderedDiscontinuity: beforePresented && afterPresented
          ? Math.hypot(beforePresented.x - afterPresented.x, beforePresented.y - afterPresented.y)
          : 0,
      };
    }
  }

  tickVisual(dt: number): void {
    if (this.visualOffsets.size === 0) return;
    const seconds = Math.max(0, dt);
    const localDecay = Math.exp(-LOCAL_CORRECTION_FREQ * seconds);
    const remoteDecay = Math.exp(-REMOTE_CORRECTION_FREQ * seconds);
    for (const [id, offset] of this.visualOffsets.entries()) {
      const decay = id === this.localPlayerId ? localDecay : remoteDecay;
      offset.x *= decay;
      offset.y *= decay;
      if (Math.hypot(offset.x, offset.y) < 0.05) {
        this.visualOffsets.delete(id);
      }
    }
  }

  createRenderSnapshot(aim?: PlayerInput): GameSnapshotV1 | null {
    if (!this.prediction) return null;
    const snapshot = this.prediction.createSnapshot();
    if (!aim) return snapshot;
    const local = snapshot.players.find((player) => player.id === this.localPlayerId);
    if (local) {
      local.aimDirection = cloneVec2(aim.aimDirection);
      local.aimDistance = aim.aimDistance ?? PHYSICS_TUNING.hookLength;
    }
    return snapshot;
  }

  /**
   * DDNet hybrid: remotes from AntiPing prediction (with optional smooth),
   * local from tip + predIntra. `remoteSnap` used as fallback / discrete fields.
   */
  composeRenderSnapshot(
    remoteSnap: GameSnapshotV1,
    aim?: PlayerInput,
    predIntra = 1,
    _nowMs = performance.now(),
  ): GameSnapshotV1 | null {
    if (!this.prediction) return null;

    const tipSnap = this.tipSnapshot ?? (this.tipSnapshot = this.prediction.createSnapshot());
    const localPredicted = tipSnap.players.find((player) => player.id === this.localPlayerId);
    if (!localPredicted) return cloneSnapshot(remoteSnap);
    const confirmedLocal = this.authSnapshot?.players.find((player) => player.id === this.localPlayerId);
    // Prediction may cross the respawn timer several lead ticks before server
    // confirmation. Present the confirmed dead pose until authority says alive.
    const localSource = confirmedLocal && !confirmedLocal.alive ? confirmedLocal : localPredicted;

    const merged = this.composedSnapshot ?? (this.composedSnapshot = cloneSnapshot(remoteSnap));
    copySnapshotInto(merged, remoteSnap);
    const localRender = this.buildLocalRenderPlayer(localSource, aim, predIntra, localSource === localPredicted);

    merged.players = merged.players.map((player) => {
      if (player.id === this.localPlayerId) return localRender;
      if (!this.antiPingPlayers) return player;
      return this.buildRemoteRenderPlayer(player, tipSnap, predIntra);
    });
    if (!merged.players.some((player) => player.id === this.localPlayerId)) {
      merged.players.push(localRender);
      merged.players.sort((a, b) => a.id - b.id);
    }

    const timeAdvance = Math.max(0, (this.predTick - remoteSnap.tick) * DT);
    const remoteGrenades = merged.grenades
      .filter((grenade) => grenade.ownerId !== this.localPlayerId)
      .map((grenade) => this.advanceRemoteGrenade(grenade, timeAdvance));
    const predictedLocalGrenades = this.buildLocalRenderGrenades(tipSnap, predIntra);
    const authLocalGrenades = remoteSnap.grenades.filter(
      (grenade) => grenade.ownerId === this.localPlayerId,
    );
    merged.grenades = [
      ...remoteGrenades,
      ...this.matchKeepGrenades(predictedLocalGrenades, authLocalGrenades),
    ].sort((a, b) => a.id - b.id);

    merged.explosions = this.composeExplosions(remoteSnap.explosions, tipSnap.explosions);
    return merged;
  }

  private repredictTo(tipTick: SimulationTick): void {
    if (!this.authSnapshot) return;

    const authTick = this.authSnapshot.tick;
    this.prediction = Simulation.fromSnapshot(this.authSnapshot);
    this.predTick = authTick;

    const authPlayer = this.prediction.players.find((candidate) => candidate.id === this.localPlayerId);
    let priorPos = authPlayer ? cloneVec2(authPlayer.position) : null;
    let priorHookPos = authPlayer ? cloneVec2(authPlayer.physics.hook.position) : null;
    let liveLocalGrenades = this.captureLocalGrenades(this.prediction);
    const maxTip = Math.min(tipTick, authTick + MAX_PRED_AHEAD_TICKS);
    for (let tick = authTick + 1; tick <= maxTip; tick++) {
      const playerBeforeStep = this.prediction.players.find((candidate) => candidate.id === this.localPlayerId);
      if (tick === maxTip && playerBeforeStep) {
        priorPos = cloneVec2(playerBeforeStep.position);
        priorHookPos = cloneVec2(playerBeforeStep.physics.hook.position);
      }
      const frames = [];
      const localEntry = this.localRing.getForTick(tick);
      if (localEntry) {
        frames.push({
          playerId: this.localPlayerId,
          sequence: localEntry.sequence,
          targetTick: tick,
          input: cloneInput(localEntry.input),
        });
      }
      this.appendRemoteInputFrames(frames, tick);
      const stepResult = this.prediction.step(frames, DT, { predictionOwnerId: this.localPlayerId });
      this.predTick = tick;

      const nextLocalGrenades = this.captureLocalGrenades(this.prediction);
      this.queueDetonationsForMissingGrenades(liveLocalGrenades, nextLocalGrenades, stepResult.events);
      liveLocalGrenades = nextLocalGrenades;
    }

    const current = this.prediction.players.find((candidate) => candidate.id === this.localPlayerId);
    if (current) {
      this.currPos = cloneVec2(current.position);
      this.currHookPos = cloneVec2(current.physics.hook.position);
      this.prevPos = priorPos ?? cloneVec2(this.currPos);
      this.prevHookPos = priorHookPos ?? cloneVec2(this.currHookPos);
    } else {
      this.prevPos = null;
      this.prevHookPos = null;
      this.currPos = null;
      this.currHookPos = null;
    }
  }

  wasPredictedLocalAction(event: GameEvent): boolean {
    if (!this.isPredictedLocalAction(event) || event.playerId !== this.localPlayerId) return false;
    const best = this.playedLocalActions.find((played) => (
      !played.consumedByAuth
      && played.type === event.type
      && played.sourceActionSequence === event.sourceActionSequence
    ));
    if (!best) return false;
    best.consumedByAuth = true;
    return true;
  }

  private advancePredictionOneTick(tick: SimulationTick): void {
    if (!this.prediction) return;
    const before = this.captureLocalGrenades(this.prediction);
    const frames = [];
    const localEntry = this.localRing.getForTick(tick);
    if (localEntry) frames.push({ playerId: this.localPlayerId, sequence: localEntry.sequence, targetTick: tick, input: cloneInput(localEntry.input) });
    this.appendRemoteInputFrames(frames, tick);
    const result = this.prediction.step(frames, DT, { predictionOwnerId: this.localPlayerId });
    this.predTick = tick;
    this.queueLocalActionCosmetics(result.events);
    const after = this.captureLocalGrenades(this.prediction);
    this.queueDetonationsForMissingGrenades(before, after, result.events);
  }

  private appendRemoteInputFrames(
    frames: Array<{ playerId: number; sequence: number; targetTick: SimulationTick; input: PlayerInput }>,
    tick: SimulationTick,
  ): void {
    if (!this.prediction || this.remoteRings.size === 0) return;
    for (const player of this.prediction.players) {
      if (player.id === this.localPlayerId) continue;
      const entry = this.remoteRings.get(player.id)?.getForTick(tick);
      if (!entry) continue;
      frames.push({
        playerId: player.id,
        sequence: entry.sequence,
        targetTick: tick,
        input: cloneInput(entry.input),
      });
    }
  }

  private composeExplosions(
    remote: ExplosionSnapshotV1[],
    predicted: ExplosionSnapshotV1[],
  ): ExplosionSnapshotV1[] {
    const usedPredicted = new Set<number>();
    const result: ExplosionSnapshotV1[] = [];

    for (const remoteExplosion of remote) {
      const best = predicted.find((candidate) => (
        !usedPredicted.has(candidate.id)
        && candidate.ownerId === remoteExplosion.ownerId
        && (
          (candidate.spawnSequence !== 0 && candidate.spawnSequence === remoteExplosion.spawnSequence)
          || (candidate.spawnSequence === 0 && candidate.id === remoteExplosion.id)
        )
      ));
      if (best) {
        usedPredicted.add(best.id);
        result.push({
          ...remoteExplosion,
          position: cloneVec2(best.position),
          age: best.age,
          radius: best.radius,
        });
      } else {
        result.push({
          ...remoteExplosion,
          position: cloneVec2(remoteExplosion.position),
        });
      }
    }

    for (const candidate of predicted) {
      if (usedPredicted.has(candidate.id)) continue;
      result.push({
        ...candidate,
        position: cloneVec2(candidate.position),
      });
    }

    return result.sort((a, b) => a.id - b.id);
  }

  private matchKeepGrenades(
    predicted: GrenadeSnapshotV1[],
    auth: GrenadeSnapshotV1[],
  ): GrenadeSnapshotV1[] {
    const usedAuth = new Set<number>();
    const result: GrenadeSnapshotV1[] = [];

    for (const pred of predicted) {
      // Stable token survives predicted/auth entity-id divergence.
      let best: GrenadeSnapshotV1 | undefined = auth.find(
        (candidate) => !usedAuth.has(candidate.id)
          && candidate.ownerId === pred.ownerId
          && candidate.spawnSequence === pred.spawnSequence,
      );
      if (!best && pred.spawnSequence === 0) best = auth.find((candidate) => !usedAuth.has(candidate.id) && candidate.id === pred.id);
      if (best) {
        usedAuth.add(best.id);
        result.push({
          ...best,
          position: cloneVec2(pred.position),
          velocity: cloneVec2(pred.velocity),
          age: pred.age,
          lifetime: pred.lifetime,
        });
      } else {
        result.push({
          ...pred,
          position: cloneVec2(pred.position),
          velocity: cloneVec2(pred.velocity),
        });
      }
    }

    for (const candidate of auth) {
      if (usedAuth.has(candidate.id)) continue;
      // Prediction already saw this local nade collide. Interpolation/auth snapshots lag
      // behind prediction, so appending their pre-collision copy creates a flying ghost.
      if (this.wasLocallyDetonated(candidate)) continue;
      result.push({
        ...candidate,
        position: cloneVec2(candidate.position),
        velocity: cloneVec2(candidate.velocity),
      });
    }

    return result;
  }

  private buildLocalRenderPlayer(
    localPredicted: PlayerSnapshotV1,
    aim: PlayerInput | undefined,
    intraTick: number,
    interpolate: boolean,
  ): PlayerSnapshotV1 {
    const localRender = clonePlayerSnapshot(localPredicted);
    const t = Math.min(1, Math.max(0, intraTick));
    const body = interpolate && this.prevPos && this.currPos
      ? lerpVec2(this.prevPos, this.currPos, t)
      : localRender.physics.position;
    const attached = localRender.physics.hook.phase === 'attached';
    const hook = attached
      ? localRender.physics.hook.position
      : interpolate && this.prevHookPos && this.currHookPos
        ? lerpVec2(this.prevHookPos, this.currHookPos, t)
        : localRender.physics.hook.position;

    const offset = this.visualOffsets.get(this.localPlayerId) ?? { x: 0, y: 0 };
    const presentedPosition = this.constrainPresentedPosition(body, offset);
    localRender.physics.position = presentedPosition;
    // Tip is world-anchored; body smooth must not drag it (DDNet HookPos).
    localRender.physics.hook.position = cloneVec2(hook);
    this.lastRenderIntra = t;
    this.lastPresentedPositions.set(this.localPlayerId, cloneVec2(localRender.physics.position));

    if (aim) {
      localRender.aimDirection = cloneVec2(aim.aimDirection);
      localRender.aimDistance = aim.aimDistance ?? PHYSICS_TUNING.hookLength;
    }
    return localRender;
  }

  private buildRemoteRenderPlayer(
    remotePlayer: PlayerSnapshotV1,
    tipSnap: GameSnapshotV1,
    predIntra: number,
  ): PlayerSnapshotV1 {
    const predictedRemote = tipSnap.players.find((player) => player.id === remotePlayer.id);
    if (!predictedRemote || !predictedRemote.alive) {
      this.visualOffsets.delete(remotePlayer.id);
      const lastPresented = this.lastPresentedPositions.get(remotePlayer.id);
      if (lastPresented) {
        // Hold last AntiPing pose instead of popping to delayed interpolator snap.
        return {
          ...remotePlayer,
          physics: {
            ...remotePlayer.physics,
            position: cloneVec2(lastPresented),
          },
        };
      }
      if (predictedRemote) {
        this.lastPresentedPositions.set(remotePlayer.id, cloneVec2(predictedRemote.physics.position));
      } else {
        this.lastPresentedPositions.delete(remotePlayer.id);
      }
      return remotePlayer;
    }

    const t = Math.min(1, Math.max(0, predIntra));
    const prior = this.previousTipSnapshot?.players.find((player) => player.id === remotePlayer.id);
    const body = prior
      ? lerpVec2(prior.physics.position, predictedRemote.physics.position, t)
      : predictedRemote.physics.position;
    const attached = predictedRemote.physics.hook.phase === 'attached';
    const hook = attached
      ? predictedRemote.physics.hook.position
      : prior
        ? lerpVec2(prior.physics.hook.position, predictedRemote.physics.hook.position, t)
        : predictedRemote.physics.hook.position;
    const velocity = prior
      ? lerpVec2(prior.physics.velocity, predictedRemote.physics.velocity, t)
      : predictedRemote.physics.velocity;
    const aimDirection = prior
      ? lerpVec2(prior.aimDirection, predictedRemote.aimDirection, t)
      : predictedRemote.aimDirection;

    const offset = this.visualOffsets.get(remotePlayer.id) ?? { x: 0, y: 0 };
    const presentedPosition = this.constrainPresentedPosition(body, offset);
    this.lastPresentedPositions.set(remotePlayer.id, cloneVec2(presentedPosition));

    return {
      ...remotePlayer,
      physics: {
        ...remotePlayer.physics,
        position: presentedPosition,
        velocity: cloneVec2(velocity),
        hook: {
          ...remotePlayer.physics.hook,
          ...predictedRemote.physics.hook,
          position: cloneVec2(hook),
          direction: cloneVec2(predictedRemote.physics.hook.direction),
        },
      },
      aimDirection: cloneVec2(aimDirection),
    };
  }

  private advanceRemoteGrenade(grenade: GrenadeSnapshotV1, timeAdvance: number): GrenadeSnapshotV1 {
    if (timeAdvance <= 0) {
      return {
        ...grenade,
        position: cloneVec2(grenade.position),
        velocity: cloneVec2(grenade.velocity),
      };
    }
    const gravity = TUNING.grenade.gravity;
    return {
      ...grenade,
      position: {
        x: grenade.position.x + grenade.velocity.x * timeAdvance,
        y: grenade.position.y
          + grenade.velocity.y * timeAdvance
          + 0.5 * gravity * timeAdvance * timeAdvance,
      },
      velocity: {
        x: grenade.velocity.x,
        y: grenade.velocity.y + gravity * timeAdvance,
      },
      age: grenade.age + timeAdvance,
    };
  }

  private updateRemoteVisualOffsets(): void {
    if (!this.antiPingPlayers || !this.prediction || !this.tipSnapshot) return;
    const liveIds = new Set<number>();
    const t = Math.min(1, Math.max(0, this.lastRenderIntra));
    for (const tipPlayer of this.tipSnapshot.players) {
      if (tipPlayer.id === this.localPlayerId) continue;
      liveIds.add(tipPlayer.id);

      const beforePresented = this.lastPresentedPositions.get(tipPlayer.id);
      if (!beforePresented || !tipPlayer.alive) {
        this.visualOffsets.delete(tipPlayer.id);
        if (tipPlayer.alive) {
          this.lastPresentedPositions.set(tipPlayer.id, cloneVec2(tipPlayer.physics.position));
        } else {
          this.lastPresentedPositions.delete(tipPlayer.id);
        }
        continue;
      }

      const prior = this.previousTipSnapshot?.players.find((player) => player.id === tipPlayer.id);
      const correctedBase = prior
        ? lerpVec2(prior.physics.position, tipPlayer.physics.position, t)
        : tipPlayer.physics.position;
      const unclampedOffset = {
        x: beforePresented.x - correctedBase.x,
        y: beforePresented.y - correctedBase.y,
      };
      const correction = Math.hypot(unclampedOffset.x, unclampedOffset.y);
      if (correction < REMOTE_OFFSET_EPSILON) continue;
      if (correction > REMOTE_HARD_DISCONTINUITY) {
        this.visualOffsets.delete(tipPlayer.id);
        this.lastPresentedPositions.set(tipPlayer.id, cloneVec2(correctedBase));
        continue;
      }

      const newOffset = clampOffset(unclampedOffset, MAX_REMOTE_VISUAL_OFFSET);
      this.visualOffsets.set(tipPlayer.id, newOffset);
      this.lastPresentedPositions.set(
        tipPlayer.id,
        this.constrainPresentedPosition(correctedBase, newOffset),
      );
    }

    for (const id of [...this.visualOffsets.keys()]) {
      if (id === this.localPlayerId || liveIds.has(id)) continue;
      this.visualOffsets.delete(id);
      this.lastPresentedPositions.delete(id);
    }
    for (const id of [...this.lastPresentedPositions.keys()]) {
      if (id === this.localPlayerId || liveIds.has(id)) continue;
      this.lastPresentedPositions.delete(id);
    }
  }

  private localPosition(): Vec2 | null {
    const player = this.prediction?.players.find((candidate) => candidate.id === this.localPlayerId);
    return player ? cloneVec2(player.position) : null;
  }

  private interpolatedBodyPosition(intraTick: number): Vec2 | null {
    if (!this.currPos) return null;
    if (!this.prevPos) return cloneVec2(this.currPos);
    return lerpVec2(this.prevPos, this.currPos, Math.min(1, Math.max(0, intraTick)));
  }

  private presentedBodyPosition(intraTick: number): Vec2 | null {
    const body = this.interpolatedBodyPosition(intraTick);
    const offset = this.visualOffsets.get(this.localPlayerId) ?? { x: 0, y: 0 };
    return body ? this.constrainPresentedPosition(body, offset) : null;
  }

  private constrainPresentedPosition(body: Vec2, offset: Vec2): Vec2 {
    const collision = this.prediction?.arena.collision;
    if (!collision || (offset.x === 0 && offset.y === 0)) return cloneVec2(body);
    return collision.moveBox(
      body,
      offset,
      PHYSICS_TUNING.bodyHalfSize,
      1,
      { x: 0, y: 0 },
    ).position;
  }

  private resetVisualState(): void {
    this.visualOffsets.clear();
    this.lastPresentedPositions.clear();
    this.prevPos = null;
    this.prevHookPos = null;
    this.currPos = null;
    this.currHookPos = null;
    this.lastRenderIntra = 1;
    this.reconciliationTelemetry = null;
  }

  private clearRemotePresentationState(): void {
    for (const id of [...this.visualOffsets.keys()]) {
      if (id === this.localPlayerId) continue;
      this.visualOffsets.delete(id);
    }
    for (const id of [...this.lastPresentedPositions.keys()]) {
      if (id === this.localPlayerId) continue;
      this.lastPresentedPositions.delete(id);
    }
  }

  private resetCosmeticState(): void {
    this.pendingCosmetics = [];
    this.playedLocalBooms.length = 0;
    this.playedLocalActions.length = 0;
    this.detonatedLocalGrenades.length = 0;
  }

  private buildLocalRenderGrenades(
    tipSnapshot: GameSnapshotV1,
    intraTick: number,
  ): GrenadeSnapshotV1[] {
    const t = Math.min(1, Math.max(0, intraTick));
    const previous = this.previousTipSnapshot?.grenades ?? [];
    return tipSnapshot.grenades
      .filter((grenade) => grenade.ownerId === this.localPlayerId)
      .map((grenade) => {
        const prior = previous.find((candidate) => (
          candidate.ownerId === grenade.ownerId
          && candidate.spawnSequence === grenade.spawnSequence
        ) || (
          grenade.spawnSequence === 0 && candidate.id === grenade.id
        ));
        if (!prior) {
          return {
            ...grenade,
            position: cloneVec2(grenade.position),
            velocity: cloneVec2(grenade.velocity),
          };
        }
        return {
          ...grenade,
          position: lerpVec2(prior.position, grenade.position, t),
          velocity: lerpVec2(prior.velocity, grenade.velocity, t),
          age: lerp(prior.age, grenade.age, t),
        };
      });
  }

  private captureLocalGrenades(simulation: Simulation): Map<number, LocalGrenadePose> {
    const live = new Map<number, LocalGrenadePose>();
    for (const grenade of simulation.grenades) {
      if (grenade.ownerId !== this.localPlayerId) continue;
      live.set(grenade.id, {
        position: cloneVec2(grenade.position),
        spawnSequence: grenade.spawnSequence,
      });
    }
    return live;
  }

  private isPredictedLocalAction(event: GameEvent): event is PredictedLocalAction {
    return (event.type === 'fire'
      || event.type === 'jump'
      || event.type === 'hookLaunch'
      || event.type === 'hookAttach'
      || event.type === 'hookRelease')
      && event.playerId === this.localPlayerId;
  }

  private queueLocalActionCosmetics(events: readonly GameEvent[]): void {
    for (const event of events) {
      if (!this.isPredictedLocalAction(event)) continue;
      this.pendingCosmetics.push({ ...event, position: cloneVec2(event.position) });
    }
  }

  private queueDetonationsForMissingGrenades(
    before: Map<number, LocalGrenadePose>,
    after: Map<number, LocalGrenadePose>,
    stepEvents: readonly GameEvent[],
  ): void {
    if (this.localPlayerId === 0) return;
    const localBooms = stepEvents.filter(
      (event): event is Extract<GameEvent, { type: 'explosion' }> => (
        event.type === 'explosion' && event.ownerId === this.localPlayerId
      ),
    );

    for (const [grenadeId, previous] of before) {
      if (after.has(grenadeId)) continue;
      if (this.detonatedLocalGrenades.some((grenade) => grenade.id === grenadeId)) continue;

      // Removal by Simulation.step must have a same-step explosion. Cosmetic FX
      // comes from durable explosion snapshot state in drainPredictedCosmetics,
      // so reconcile cannot lose it between prediction and render.
      if (localBooms.length === 0) continue;

      this.detonatedLocalGrenades.push({
        id: grenadeId,
        spawnSequence: previous.spawnSequence,
      });
      while (this.detonatedLocalGrenades.length > MAX_DETONATED_GRENADE_IDS) {
        this.detonatedLocalGrenades.shift();
      }
    }
  }

  /**
   * Explosion state lives for several ticks. Recover local FX from that durable
   * state if reconcile timing ever bypassed the one-step cosmetic event.
   */
  private recoverExplosionCosmeticsFromState(): void {
    const snapshot = this.tipSnapshot;
    if (!snapshot || this.localPlayerId === 0) return;
    for (const explosion of snapshot.explosions) {
      if (explosion.ownerId !== this.localPlayerId) continue;
      const alreadyQueued = this.pendingCosmetics.some((event) => (
        event.type === 'explosion' && event.spawnSequence === explosion.spawnSequence
      ));
      const alreadyPlayed = this.playedLocalBooms.some((played) => (
        played.spawnSequence === explosion.spawnSequence
      ));
      if (alreadyQueued || alreadyPlayed) continue;
      this.pendingCosmetics.push({
        id: -explosion.id,
        tick: this.predTick,
        type: 'explosion',
        position: cloneVec2(explosion.position),
        ownerId: explosion.ownerId,
        spawnSequence: explosion.spawnSequence,
      });
    }
  }

  private wasLocallyDetonated(grenade: GrenadeSnapshotV1): boolean {
    return this.detonatedLocalGrenades.some((detonated) => (
      grenade.spawnSequence !== 0 && detonated.spawnSequence === grenade.spawnSequence
    ) || (
      grenade.spawnSequence === 0 && detonated.id === grenade.id
    ));
  }
}
