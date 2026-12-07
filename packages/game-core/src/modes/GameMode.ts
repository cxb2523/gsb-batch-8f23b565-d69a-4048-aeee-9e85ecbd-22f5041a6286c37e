import type { Player } from '../entities';
import type { EntityId } from '../match';

export interface MatchResult {
  winnerId?: number;
  durationMs: number;
  standings: Array<{ id: number; name: string; kills: number; deaths: number; bestStreak: number }>;
}

export interface GameModeContext {
  readonly players: readonly Player[];
}

export interface GameMode<TSnapshot = unknown> {
  readonly target: number;
  onMatchStart(context: GameModeContext): void;
  onPlayerKilled(context: GameModeContext, victimId: EntityId, killerId?: EntityId): void;
  isMatchOver(): boolean;
  getResults(context: GameModeContext): MatchResult;
  createSnapshot(): TSnapshot;
  restoreSnapshot(snapshot: TSnapshot): void;
}
