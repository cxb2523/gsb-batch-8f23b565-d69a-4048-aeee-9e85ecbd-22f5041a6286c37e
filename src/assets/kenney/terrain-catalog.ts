import type { KenneyTileFrameId } from './generated/tiles-double.frames';

/**
 * AI/authoring rule:
 * Do not manually select horizontal left/middle/right frames.
 * Author a platform / solidRect / verticalStrip primitive and let the terrain compiler choose frames.
 */

export type TerrainMaterial = 'dirt' | 'grass' | 'purple' | 'sand' | 'snow' | 'stone';

export type PlatformEdgeStyle = 'normal' | 'overhang';

export interface HorizontalTerrainSet {
  left: KenneyTileFrameId;
  middle: KenneyTileFrameId;
  right: KenneyTileFrameId;
  overhangLeft: KenneyTileFrameId;
  overhangRight: KenneyTileFrameId;
  /** Single-cell floating platform (no dedicated horizontal_single in pack). */
  single: KenneyTileFrameId;
}

export interface BlockTerrainSet {
  topLeft: KenneyTileFrameId;
  top: KenneyTileFrameId;
  topRight: KenneyTileFrameId;
  left: KenneyTileFrameId;
  center: KenneyTileFrameId;
  right: KenneyTileFrameId;
  bottomLeft: KenneyTileFrameId;
  bottom: KenneyTileFrameId;
  bottomRight: KenneyTileFrameId;
  /** Isolated 1×1 solid cell. */
  single: KenneyTileFrameId;
}

export interface VerticalTerrainSet {
  top: KenneyTileFrameId;
  middle: KenneyTileFrameId;
  bottom: KenneyTileFrameId;
}

export interface MaterialTerrainSet {
  horizontal: HorizontalTerrainSet;
  block: BlockTerrainSet;
  vertical: VerticalTerrainSet;
}

function materialSet(material: TerrainMaterial): MaterialTerrainSet {
  const p = `terrain_${material}`;
  // Frame names follow Kenney's pack naming; validated against the generated registry in tests.
  return {
    horizontal: {
      left: `${p}_horizontal_left` as KenneyTileFrameId,
      middle: `${p}_horizontal_middle` as KenneyTileFrameId,
      right: `${p}_horizontal_right` as KenneyTileFrameId,
      overhangLeft: `${p}_horizontal_overhang_left` as KenneyTileFrameId,
      overhangRight: `${p}_horizontal_overhang_right` as KenneyTileFrameId,
      single: `${p}_horizontal_middle` as KenneyTileFrameId,
    },
    block: {
      topLeft: `${p}_block_top_left` as KenneyTileFrameId,
      top: `${p}_block_top` as KenneyTileFrameId,
      topRight: `${p}_block_top_right` as KenneyTileFrameId,
      left: `${p}_block_left` as KenneyTileFrameId,
      center: `${p}_block_center` as KenneyTileFrameId,
      right: `${p}_block_right` as KenneyTileFrameId,
      bottomLeft: `${p}_block_bottom_left` as KenneyTileFrameId,
      bottom: `${p}_block_bottom` as KenneyTileFrameId,
      bottomRight: `${p}_block_bottom_right` as KenneyTileFrameId,
      single: `${p}_block` as KenneyTileFrameId,
    },
    vertical: {
      top: `${p}_vertical_top` as KenneyTileFrameId,
      middle: `${p}_vertical_middle` as KenneyTileFrameId,
      bottom: `${p}_vertical_bottom` as KenneyTileFrameId,
    },
  };
}

export const TERRAIN = {
  dirt: materialSet('dirt'),
  grass: materialSet('grass'),
  purple: materialSet('purple'),
  sand: materialSet('sand'),
  snow: materialSet('snow'),
  stone: materialSet('stone'),
} as const satisfies Record<TerrainMaterial, MaterialTerrainSet>;

export const LADDER_FRAMES = {
  top: 'ladder_top',
  middle: 'ladder_middle',
  bottom: 'ladder_bottom',
} as const satisfies Record<string, KenneyTileFrameId>;

export const LIQUID_FRAMES = {
  water: { body: 'water', top: 'water_top' },
  lava: { body: 'lava', top: 'lava_top' },
} as const satisfies Record<string, { body: KenneyTileFrameId; top: KenneyTileFrameId }>;

export function collectCatalogFrameIds(): KenneyTileFrameId[] {
  const ids = new Set<KenneyTileFrameId>();
  for (const material of Object.values(TERRAIN)) {
    for (const group of [material.horizontal, material.block, material.vertical]) {
      for (const id of Object.values(group)) ids.add(id);
    }
  }
  for (const id of Object.values(LADDER_FRAMES)) ids.add(id);
  for (const liquid of Object.values(LIQUID_FRAMES)) {
    ids.add(liquid.body);
    ids.add(liquid.top);
  }
  return [...ids].sort();
}
