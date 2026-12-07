import type { EntityId } from '../match';
import type { DeathmatchSnapshotV1 } from '../snapshot';
import type { GameMode, GameModeContext, MatchResult } from './GameMode';

export class DeathmatchMode implements GameMode<DeathmatchSnapshotV1> {
  private winnerId?: number;
  constructor(readonly target: number) {}

  onMatchStart(context: GameModeContext): void {
    this.winnerId = undefined;
    for (const player of context.players) {
      player.kills = 0;
      player.deaths = 0;
      player.streak = 0;
      player.bestStreak = 0;
    }
  }

  onPlayerKilled(context: GameModeContext, victimId: EntityId, killerId?: EntityId): void {
    const victim = context.players.find((player) => player.id === victimId);
    if (!victim) return;
    victim.deaths++;
    victim.streak = 0;
    if (killerId === undefined || killerId === victimId) return;
    const killer = context.players.find((player) => player.id === killerId);
    if (!killer) return;
    killer.kills++;
    killer.streak++;
    killer.bestStreak = Math.max(killer.bestStreak, killer.streak);
    if (killer.kills >= this.target) this.winnerId = killer.id;
  }

  isMatchOver(): boolean {
    return this.winnerId !== undefined;
  }

  getResults(context: GameModeContext): MatchResult {
    return {
      winnerId: this.winnerId,
      durationMs: 0,
      standings: context.players
        .map((p) => ({ id: p.id, name: p.name, kills: p.kills, deaths: p.deaths, bestStreak: p.bestStreak }))
        .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths),
    };
  }

  createSnapshot(): DeathmatchSnapshotV1 {
    return { winnerId: this.winnerId };
  }

  restoreSnapshot(snapshot: DeathmatchSnapshotV1): void {
    this.winnerId = snapshot.winnerId;
  }
}
