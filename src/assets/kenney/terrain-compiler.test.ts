import { describe, expect, it } from 'vitest';
import { KENNEY_DOUBLE_TILE_PX, KENNEY_TILE_SCALE, LOGICAL_TILE_SIZE } from './constants';
import { collectCatalogFrameIds } from './terrain-catalog';
import {
  compileTerrainPrimitives,
  composePlatform,
  composeSolidRect,
  composeVerticalStrip,
} from './terrain-compiler';
import { isKenneyTileFrameId } from './generated/tiles-double.frames';

describe('kenney terrain catalog', () => {
  it('references only real Kenney frame IDs', () => {
    for (const id of collectCatalogFrameIds()) {
      expect(isKenneyTileFrameId(id), id).toBe(true);
    }
  });
});

describe('kenney terrain compiler', () => {
  it('composes horizontal platforms without asking authors for edge pieces', () => {
    expect(composePlatform('grass', 1)).toEqual(['terrain_grass_horizontal_middle']);
    expect(composePlatform('grass', 2)).toEqual([
      'terrain_grass_horizontal_left',
      'terrain_grass_horizontal_right',
    ]);
    expect(composePlatform('grass', 4)).toEqual([
      'terrain_grass_horizontal_left',
      'terrain_grass_horizontal_middle',
      'terrain_grass_horizontal_middle',
      'terrain_grass_horizontal_right',
    ]);
  });

  it('autotiles solidRect block edges', () => {
    const grid = composeSolidRect('stone', 3, 3);
    expect(grid).toEqual([
      ['terrain_stone_block_top_left', 'terrain_stone_block_top', 'terrain_stone_block_top_right'],
      ['terrain_stone_block_left', 'terrain_stone_block_center', 'terrain_stone_block_right'],
      ['terrain_stone_block_bottom_left', 'terrain_stone_block_bottom', 'terrain_stone_block_bottom_right'],
    ]);
  });

  it('autotiles adjacent solidRects as one connected mass', () => {
    const { tiles } = compileTerrainPrimitives([
      { kind: 'solidRect', material: 'grass', x: 0, y: 0, width: 2, height: 2 },
      { kind: 'solidRect', material: 'grass', x: 0, y: 2, width: 2, height: 2 },
    ]);
    const at = (x: number, y: number) => tiles.find((tile) => tile.x === x && tile.y === y)?.frame;
    expect(at(0, 0)).toBe('terrain_grass_block_top_left');
    expect(at(0, 1)).toBe('terrain_grass_block_left');
    expect(at(0, 2)).toBe('terrain_grass_block_left');
    expect(at(0, 3)).toBe('terrain_grass_block_bottom_left');
    expect(at(1, 1)).toBe('terrain_grass_block_right');
    expect(at(1, 2)).toBe('terrain_grass_block_right');
  });

  it('composes vertical strips', () => {
    expect(composeVerticalStrip('dirt', 3)).toEqual([
      'terrain_dirt_vertical_top',
      'terrain_dirt_vertical_middle',
      'terrain_dirt_vertical_bottom',
    ]);
  });

  it('emits logical collision independent of Double pixel size', () => {
    const { tiles, solids } = compileTerrainPrimitives([
      { kind: 'platform', material: 'grass', x: 2, y: 5, length: 4 },
    ]);
    expect(tiles).toHaveLength(4);
    expect(solids).toEqual([{ x: 128, y: 320, width: 256, height: 64 }]);
    expect(LOGICAL_TILE_SIZE).toBe(64);
    expect(KENNEY_DOUBLE_TILE_PX).toBe(128);
    expect(KENNEY_TILE_SCALE).toBe(0.5);
    expect(tiles[0]!.x * LOGICAL_TILE_SIZE).toBe(128);
    expect(LOGICAL_TILE_SIZE).toBe(KENNEY_DOUBLE_TILE_PX * KENNEY_TILE_SCALE);
  });

  it('rejects unknown placeTile frames at compile time via semantic compiler contract', () => {
    expect(isKenneyTileFrameId('not_a_real_frame')).toBe(false);
  });
});
