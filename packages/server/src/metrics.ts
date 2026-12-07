export interface ServerMetricsSnapshot {
  rooms: number;
  players: number;
  connections: number;
  ticks: number;
  lastTickDurationMs: number;
  maxTickDurationMs: number;
  tickLatenessMs: number;
  snapshotsSent: number;
  snapshotBytes: number;
  rejectedJoins: number;
  idleDisconnects: number;
  catchUpTicks: number;
  overloadRebases: number;
  coalescedSnapshots: number;
  maxBufferedAmount: number;
  waitingPublicRooms: number;
  publicHumans: number;
  activePublicMatches: number;
  publicBots: number;
  publicMatchesStarted: number;
  publicMidMatchJoins: number;
  publicBotReplacements: number;
  averagePublicWaitMs: number;
  startedAtMs: number;
  uptimeMs: number;
}

class Metrics {
  rooms = 0;
  players = 0;
  connections = 0;
  ticks = 0;
  lastTickDurationMs = 0;
  maxTickDurationMs = 0;
  tickLatenessMs = 0;
  snapshotsSent = 0;
  snapshotBytes = 0;
  rejectedJoins = 0;
  idleDisconnects = 0;
  catchUpTicks = 0;
  overloadRebases = 0;
  coalescedSnapshots = 0;
  maxBufferedAmount = 0;
  waitingPublicRooms = 0;
  publicHumans = 0;
  activePublicMatches = 0;
  publicBots = 0;
  publicMatchesStarted = 0;
  publicMidMatchJoins = 0;
  publicBotReplacements = 0;
  publicWaitMs = 0;
  readonly startedAtMs = Date.now();

  recordTick(durationMs: number, latenessMs: number, catchUpTicks = 0, overloadRebased = false): void {
    this.ticks += 1;
    this.lastTickDurationMs = durationMs;
    this.maxTickDurationMs = Math.max(this.maxTickDurationMs, durationMs);
    this.tickLatenessMs = latenessMs;
    this.catchUpTicks += catchUpTicks;
    if (overloadRebased) this.overloadRebases += 1;
  }

  recordSnapshot(bytes: number): void {
    this.snapshotsSent += 1;
    this.snapshotBytes += bytes;
  }

  snapshot(): ServerMetricsSnapshot {
    return {
      rooms: this.rooms,
      players: this.players,
      connections: this.connections,
      ticks: this.ticks,
      lastTickDurationMs: this.lastTickDurationMs,
      maxTickDurationMs: this.maxTickDurationMs,
      tickLatenessMs: this.tickLatenessMs,
      snapshotsSent: this.snapshotsSent,
      snapshotBytes: this.snapshotBytes,
      rejectedJoins: this.rejectedJoins,
      idleDisconnects: this.idleDisconnects,
      catchUpTicks: this.catchUpTicks,
      overloadRebases: this.overloadRebases,
      coalescedSnapshots: this.coalescedSnapshots,
      maxBufferedAmount: this.maxBufferedAmount,
      waitingPublicRooms: this.waitingPublicRooms,
      publicHumans: this.publicHumans,
      activePublicMatches: this.activePublicMatches,
      publicBots: this.publicBots,
      publicMatchesStarted: this.publicMatchesStarted,
      publicMidMatchJoins: this.publicMidMatchJoins,
      publicBotReplacements: this.publicBotReplacements,
      averagePublicWaitMs: this.publicMatchesStarted > 0 ? this.publicWaitMs / this.publicMatchesStarted : 0,
      startedAtMs: this.startedAtMs,
      uptimeMs: Date.now() - this.startedAtMs,
    };
  }
}

export const metrics = new Metrics();
