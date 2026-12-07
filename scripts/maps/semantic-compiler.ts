import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOGICAL_TILE_SIZE } from '../../src/assets/kenney/constants.ts';
import { isKenneyTileFrameId } from '../../src/assets/kenney/generated/tiles-double.frames.ts';
import {
  compileTerrainPrimitives,
  type TerrainPrimitive,
} from '../../src/assets/kenney/terrain-compiler.ts';
import { assertGameplayGeometry, fail } from './gameplay-assert.mjs';

export interface SemanticMapDocument {
  version: number;
  arenaId: string;
  arenaName: string;
  tileSize: number;
  width: number;
  height: number;
  fallDeathY: number;
  terrain: TerrainPrimitive[];
  spawns: Array<{ x: number; y: number }>;
}

export interface CompiledSemanticMap {
  gameplay: {
    id: string;
    name: string;
    width: number;
    height: number;
    fallDeathY: number;
    solids: Array<{ x: number; y: number; width: number; height: number }>;
    spawnPoints: Array<{ x: number; y: number }>;
  };
  visual: {
    kind: 'kenney-tiles';
    tileSize: number;
    atlasUrl: string;
    tiles: Array<{ frame: string; x: number; y: number }>;
  };
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const atlasUrl = '/assets/kenney-new-platformer-pack/spritesheet-tiles-double.json';

function assertFrameIds(tiles: Array<{ frame: string }>, arenaId: string): void {
  for (const tile of tiles) {
    if (!isKenneyTileFrameId(tile.frame)) {
      fail(`${arenaId}: unknown Kenney frame "${tile.frame}"`);
    }
  }
}

export function compileSemanticMap(doc: SemanticMapDocument): CompiledSemanticMap {
  if (doc.version !== 1) fail(`unsupported semantic map version ${doc.version}`);
  if (!doc.arenaId || !doc.arenaName) fail('arenaId and arenaName are required');
  if (doc.tileSize !== LOGICAL_TILE_SIZE) {
    fail(`tileSize must be ${LOGICAL_TILE_SIZE} (got ${doc.tileSize})`);
  }
  if (!Number.isInteger(doc.width) || doc.width <= 0 || !Number.isInteger(doc.height) || doc.height <= 0) {
    fail('width/height must be positive integers (tile counts)');
  }

  const { tiles, solids } = compileTerrainPrimitives(doc.terrain, doc.tileSize);
  assertFrameIds(tiles, doc.arenaId);

  const worldWidth = doc.width * doc.tileSize;
  const worldHeight = doc.height * doc.tileSize;
  const spawnPoints = doc.spawns.map((spawn, index) => {
    if (typeof spawn.x !== 'number' || typeof spawn.y !== 'number') fail(`spawn[${index}] invalid`);
    return { x: spawn.x, y: spawn.y };
  });

  const gameplay = {
    id: doc.arenaId,
    name: doc.arenaName,
    width: worldWidth,
    height: worldHeight,
    fallDeathY: doc.fallDeathY,
    solids,
    spawnPoints,
  };
  assertGameplayGeometry(gameplay, doc.tileSize);

  return {
    gameplay,
    visual: {
      kind: 'kenney-tiles',
      tileSize: doc.tileSize,
      atlasUrl,
      tiles: tiles.map((tile) => ({ frame: tile.frame, x: tile.x, y: tile.y })),
    },
  };
}

export function loadSemanticMapFile(filePath: string): SemanticMapDocument {
  return JSON.parse(readFileSync(filePath, 'utf8')) as SemanticMapDocument;
}

export function resolveMapsKenneyDir(): string {
  return path.join(root, 'maps', 'kenney');
}
