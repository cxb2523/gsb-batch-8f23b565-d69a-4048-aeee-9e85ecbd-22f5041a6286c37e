import { RectCollisionWorld, type Rect } from '@hookblast/physics';
import type { Vec2 } from './math';
import { GENERATED_ARENAS, type GeneratedArenaId } from './generated/arenas';

export type ArenaId = 'foundry' | 'skyline' | GeneratedArenaId;

export interface ArenaDefinition {
  readonly id: ArenaId;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly fallDeathY: number;
  readonly solids: readonly Rect[];
  readonly spawnPoints: readonly Vec2[];
}

const FOUNDRY: ArenaDefinition = {
  id: 'foundry',
  name: 'THE FOUNDRY',
  width: 2800,
  height: 1680,
  // Lowest pads end at 1220. Death begins only after full hook recovery is gone.
  fallDeathY: 1600,
  solids: [
    // Open ceiling and sides. No full bottom floor — drop voids under the pads.
    // Lower side pads with a wide central void between them.
    { x: 160, y: 1180, width: 820, height: 40 },
    { x: 1820, y: 1180, width: 820, height: 40 },
    // Mid fighting floor — long runway through the center.
    { x: 700, y: 860, width: 1400, height: 40 },
    // Upper side pads with generous space under and between.
    { x: 240, y: 540, width: 700, height: 36 },
    { x: 1860, y: 540, width: 700, height: 36 },
    // Top catwalk + central stack for vertical hook routes.
    { x: 980, y: 260, width: 840, height: 36 },
    { x: 1340, y: 296, width: 120, height: 340 },
  ],
  spawnPoints: [
    { x: 480, y: 1166 }, { x: 2320, y: 1166 },
    { x: 1000, y: 846 }, { x: 1800, y: 846 },
    { x: 480, y: 526 }, { x: 2320, y: 526 },
    { x: 1100, y: 246 }, { x: 1700, y: 246 },
  ],
};

const SKYLINE: ArenaDefinition = {
  id: 'skyline',
  name: 'SKYLINE',
  width: 2700,
  height: 1870,
  // Lowest terrain ends at 1364. Death begins only after 380 hook range is gone.
  fallDeathY: 1760,
  solids: [
    // Top line: long, quiet runway for building and releasing momentum.
    { x: 540, y: 380, width: 1620, height: 40 },
    { x: 540, y: 420, width: 36, height: 90 },
    { x: 2124, y: 420, width: 36, height: 90 },
    // Two pads form readable hook routes between main and top lines.
    { x: 390, y: 615, width: 110, height: 28 },
    { x: 2200, y: 615, width: 110, height: 28 },
    // Mid line: primary fighting floor, wide and deliberately uncluttered.
    { x: 180, y: 850, width: 2340, height: 44 },
    // Hanging edge hooks enable skilled swings into and out of bottom line.
    { x: 324, y: 894, width: 36, height: 166 },
    { x: 2340, y: 894, width: 36, height: 166 },
    // Bottom line: open momentum runway; entry comes from ceiling-hook swings.
    { x: 585, y: 1320, width: 1530, height: 44 },
  ],
  spawnPoints: [
    { x: 675, y: 836 }, { x: 1125, y: 836 },
    { x: 1575, y: 836 }, { x: 2025, y: 836 },
    { x: 810, y: 366 }, { x: 1890, y: 366 },
    { x: 900, y: 1306 }, { x: 1800, y: 1306 },
  ],
};

const HOOKCRYPT: ArenaDefinition = GENERATED_ARENAS.hookcrypt;

export const ARENA_DEFINITIONS: Readonly<Record<ArenaId, ArenaDefinition>> = {
  hookcrypt: HOOKCRYPT,
  foundry: FOUNDRY,
  skyline: SKYLINE,
};

export const ARENA_LIST: readonly ArenaDefinition[] = [HOOKCRYPT, SKYLINE, FOUNDRY];

export function getArenaDefinition(id: ArenaId): ArenaDefinition {
  return ARENA_DEFINITIONS[id];
}

export class Arena {
  readonly collision: RectCollisionWorld;

  constructor(readonly definition: ArenaDefinition = HOOKCRYPT) {
    this.collision = new RectCollisionWorld(definition.solids);
  }

  get id(): ArenaId { return this.definition.id; }
  get name(): string { return this.definition.name; }
  get width(): number { return this.definition.width; }
  get height(): number { return this.definition.height; }
  get fallDeathY(): number { return this.definition.fallDeathY; }
  get solids(): readonly Rect[] { return this.definition.solids; }
  get spawnPoints(): readonly Vec2[] { return this.definition.spawnPoints; }
}
