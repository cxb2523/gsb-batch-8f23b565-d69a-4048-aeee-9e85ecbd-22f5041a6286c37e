import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  compileSemanticMap,
  loadSemanticMapFile,
  resolveMapsKenneyDir,
  type SemanticMapDocument,
} from './semantic-compiler.ts';

describe('semantic map compiler', () => {
  it('compiles hookcrypt end to end', () => {
    const doc = loadSemanticMapFile(path.join(resolveMapsKenneyDir(), 'hookcrypt.json'));
    const compiled = compileSemanticMap(doc);
    expect(compiled.gameplay.id).toBe('hookcrypt');
    expect(compiled.gameplay.width).toBe(2688);
    expect(compiled.gameplay.height).toBe(1984);
    expect(compiled.gameplay.solids).toHaveLength(13);
    expect(compiled.visual.kind).toBe('kenney-tiles');
    expect(compiled.visual.tileSize).toBe(64);
    expect(compiled.visual.tiles.length).toBeGreaterThan(20);
    expect(compiled.visual.tiles.some((tile) => tile.frame === 'terrain_stone_block_top_left')).toBe(true);
    expect(compiled.visual.tiles.some((tile) => tile.frame === 'torch_on_a')).toBe(true);
    expect(compiled.visual.tiles.some((tile) => tile.frame === 'chain')).toBe(true);
    expect(compiled.visual.tiles.every((tile) => !tile.frame.startsWith('terrain_grass_'))).toBe(true);
    expect(compiled.visual.tiles.every((tile) => !tile.frame.startsWith('terrain_purple_'))).toBe(true);
  });

  it('rejects unknown semantic frame IDs', () => {
    const doc: SemanticMapDocument = {
      version: 1,
      arenaId: 'bad',
      arenaName: 'BAD',
      tileSize: 64,
      width: 10,
      height: 10,
      fallDeathY: 700,
      terrain: [
        { kind: 'solidRect', material: 'grass', x: 1, y: 4, width: 4, height: 2 },
        { kind: 'tile', frame: 'totally_missing_frame' as never, x: 2, y: 3 },
      ],
      spawns: [{ x: 160, y: 242 }],
    };
    expect(() => compileSemanticMap(doc)).toThrow('unknown Kenney frame');
  });

  it('rejects thin solids under the 2x2 minimum', () => {
    const doc: SemanticMapDocument = {
      version: 1,
      arenaId: 'thin',
      arenaName: 'THIN',
      tileSize: 64,
      width: 20,
      height: 16,
      fallDeathY: 1020,
      terrain: [
        { kind: 'platform', material: 'grass', x: 2, y: 8, length: 6 },
      ],
      spawns: [{ x: 256, y: 498 }],
    };
    expect(() => compileSemanticMap(doc)).toThrow('at least 128x128');
  });
});
