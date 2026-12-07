import type { ArenaId } from './Arena';
import { TUNING } from './config';
import type { Vec2 } from './math';
import type { PlayerAppearance } from './appearance';

export type EntityId = number;
export type SimulationTick = number;

export interface MatchConfig {
  readonly arenaId: ArenaId;
  readonly killTarget: number;
  readonly tickRate: 60;
  readonly seed: number;
}

export interface MatchConfigInput {
  arenaId?: ArenaId;
  killTarget?: number;
  tickRate?: 60;
  seed?: number;
}

export interface PlayerDescriptor {
  id?: EntityId;
  name: string;
  color: number;
  position?: Vec2;
  spawnIndex?: number;
  appearance?: PlayerAppearance;
}

export function createMatchConfig(input: MatchConfigInput = {}): MatchConfig {
  return {
    arenaId: input.arenaId ?? 'hookcrypt',
    killTarget: input.killTarget ?? TUNING.match.defaultTarget,
    tickRate: 60,
    seed: input.seed ?? 1,
  };
}
