import { LOGICAL_TILE_SIZE } from './constants';
import {
  LADDER_FRAMES,
  LIQUID_FRAMES,
  TERRAIN,
  type PlatformEdgeStyle,
  type TerrainMaterial,
} from './terrain-catalog';
import type { KenneyTileFrameId } from './generated/tiles-double.frames';

export interface CompiledTile {
  frame: KenneyTileFrameId;
  /** Tile-grid X (left). */
  x: number;
  /** Tile-grid Y (top). */
  y: number;
}

export interface CompiledSolid {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type TerrainPrimitive =
  | {
      kind: 'platform';
      material: TerrainMaterial;
      x: number;
      y: number;
      length: number;
      edgeStyle?: PlatformEdgeStyle;
    }
  | {
      kind: 'solidRect';
      material: TerrainMaterial;
      x: number;
      y: number;
      width: number;
      height: number;
    }
  | {
      kind: 'verticalStrip';
      material: TerrainMaterial;
      x: number;
      y: number;
      length: number;
    }
  | {
      kind: 'ladder';
      x: number;
      y: number;
      length: number;
    }
  | {
      kind: 'liquid';
      type: 'water' | 'lava';
      x: number;
      y: number;
      width: number;
      height: number;
    }
  | {
      kind: 'tile';
      frame: KenneyTileFrameId;
      x: number;
      y: number;
      solid?: boolean;
    };

function fail(message: string): never {
  throw new Error(`[terrain-compiler] ${message}`);
}

function assertPositiveInt(value: number, label: string): void {
  if (!Number.isInteger(value) || value <= 0) fail(`${label} must be a positive integer`);
}

function assertNonNegInt(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 0) fail(`${label} must be a non-negative integer`);
}

function cellKey(x: number, y: number): string {
  return `${x},${y}`;
}

function pickBlockFrame(
  material: TerrainMaterial,
  hasLeft: boolean,
  hasRight: boolean,
  hasUp: boolean,
  hasDown: boolean,
): KenneyTileFrameId {
  const block = TERRAIN[material].block;
  if (!hasLeft && !hasRight && !hasUp && !hasDown) return block.single;
  if (!hasUp && !hasDown && !hasLeft && hasRight) return block.left;
  if (!hasUp && !hasDown && hasLeft && !hasRight) return block.right;
  if (!hasUp && !hasDown && hasLeft && hasRight) return block.top;
  if (!hasLeft && !hasRight && !hasUp && hasDown) return block.top;
  if (!hasLeft && !hasRight && hasUp && !hasDown) return block.bottom;
  if (!hasLeft && !hasRight && hasUp && hasDown) return block.left;

  if (!hasUp && !hasLeft) return block.topLeft;
  if (!hasUp && !hasRight) return block.topRight;
  if (!hasUp) return block.top;
  if (!hasDown && !hasLeft) return block.bottomLeft;
  if (!hasDown && !hasRight) return block.bottomRight;
  if (!hasDown) return block.bottom;
  if (!hasLeft) return block.left;
  if (!hasRight) return block.right;
  return block.center;
}

export function composePlatform(
  material: TerrainMaterial,
  length: number,
  edgeStyle: PlatformEdgeStyle = 'normal',
): KenneyTileFrameId[] {
  assertPositiveInt(length, 'platform.length');
  const set = TERRAIN[material].horizontal;
  if (length === 1) return [set.single];
  if (length === 2) {
    if (edgeStyle === 'overhang') return [set.overhangLeft, set.overhangRight];
    return [set.left, set.right];
  }
  const left = edgeStyle === 'overhang' ? set.overhangLeft : set.left;
  const right = edgeStyle === 'overhang' ? set.overhangRight : set.right;
  return [left, ...Array.from({ length: length - 2 }, () => set.middle), right];
}

export function composeVerticalStrip(material: TerrainMaterial, length: number): KenneyTileFrameId[] {
  assertPositiveInt(length, 'verticalStrip.length');
  const set = TERRAIN[material].vertical;
  if (length === 1) return [set.middle];
  if (length === 2) return [set.top, set.bottom];
  return [set.top, ...Array.from({ length: length - 2 }, () => set.middle), set.bottom];
}

export function composeLadder(length: number): KenneyTileFrameId[] {
  assertPositiveInt(length, 'ladder.length');
  if (length === 1) return [LADDER_FRAMES.middle];
  if (length === 2) return [LADDER_FRAMES.top, LADDER_FRAMES.bottom];
  return [LADDER_FRAMES.top, ...Array.from({ length: length - 2 }, () => LADDER_FRAMES.middle), LADDER_FRAMES.bottom];
}

export function composeSolidRect(
  material: TerrainMaterial,
  width: number,
  height: number,
  occupied: ReadonlySet<string> = localOccupied(width, height),
  originX = 0,
  originY = 0,
): KenneyTileFrameId[][] {
  assertPositiveInt(width, 'solidRect.width');
  assertPositiveInt(height, 'solidRect.height');
  const rows: KenneyTileFrameId[][] = [];
  for (let y = 0; y < height; y += 1) {
    const row: KenneyTileFrameId[] = [];
    const worldY = originY + y;
    for (let x = 0; x < width; x += 1) {
      const worldX = originX + x;
      row.push(pickBlockFrame(
        material,
        occupied.has(cellKey(worldX - 1, worldY)),
        occupied.has(cellKey(worldX + 1, worldY)),
        occupied.has(cellKey(worldX, worldY - 1)),
        occupied.has(cellKey(worldX, worldY + 1)),
      ));
    }
    rows.push(row);
  }
  return rows;
}

function localOccupied(width: number, height: number): Set<string> {
  const occupied = new Set<string>();
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) occupied.add(cellKey(x, y));
  }
  return occupied;
}

/** Build per-material occupancy so adjacent solidRects autotile as one mass. */
export function collectSolidRectOccupancy(
  primitives: readonly TerrainPrimitive[],
): Map<TerrainMaterial, Set<string>> {
  const byMaterial = new Map<TerrainMaterial, Set<string>>();
  for (const primitive of primitives) {
    if (primitive.kind !== 'solidRect') continue;
    let occupied = byMaterial.get(primitive.material);
    if (!occupied) {
      occupied = new Set<string>();
      byMaterial.set(primitive.material, occupied);
    }
    for (let y = 0; y < primitive.height; y += 1) {
      for (let x = 0; x < primitive.width; x += 1) {
        occupied.add(cellKey(primitive.x + x, primitive.y + y));
      }
    }
  }
  return byMaterial;
}

export interface TerrainCompileResult {
  tiles: CompiledTile[];
  solids: CompiledSolid[];
}

/**
 * Compile semantic terrain primitives into visual tiles + merged collision rects.
 * Coordinates are tile-grid cells; solids are emitted in logical world units.
 */
export function compileTerrainPrimitives(
  primitives: readonly TerrainPrimitive[],
  tileSize: number = LOGICAL_TILE_SIZE,
): TerrainCompileResult {
  const tiles: CompiledTile[] = [];
  const solids: CompiledSolid[] = [];
  const solidOccupancy = collectSolidRectOccupancy(primitives);

  for (const [index, primitive] of primitives.entries()) {
    switch (primitive.kind) {
      case 'platform': {
        assertNonNegInt(primitive.x, `terrain[${index}].x`);
        assertNonNegInt(primitive.y, `terrain[${index}].y`);
        const frames = composePlatform(primitive.material, primitive.length, primitive.edgeStyle ?? 'normal');
        frames.forEach((frame, offset) => {
          tiles.push({ frame, x: primitive.x + offset, y: primitive.y });
        });
        solids.push({
          x: primitive.x * tileSize,
          y: primitive.y * tileSize,
          width: primitive.length * tileSize,
          height: tileSize,
        });
        break;
      }
      case 'solidRect': {
        assertNonNegInt(primitive.x, `terrain[${index}].x`);
        assertNonNegInt(primitive.y, `terrain[${index}].y`);
        const occupied = solidOccupancy.get(primitive.material) ?? localOccupied(primitive.width, primitive.height);
        const grid = composeSolidRect(
          primitive.material,
          primitive.width,
          primitive.height,
          occupied,
          primitive.x,
          primitive.y,
        );
        for (let row = 0; row < grid.length; row += 1) {
          for (let col = 0; col < grid[row]!.length; col += 1) {
            tiles.push({ frame: grid[row]![col]!, x: primitive.x + col, y: primitive.y + row });
          }
        }
        solids.push({
          x: primitive.x * tileSize,
          y: primitive.y * tileSize,
          width: primitive.width * tileSize,
          height: primitive.height * tileSize,
        });
        break;
      }
      case 'verticalStrip': {
        assertNonNegInt(primitive.x, `terrain[${index}].x`);
        assertNonNegInt(primitive.y, `terrain[${index}].y`);
        const frames = composeVerticalStrip(primitive.material, primitive.length);
        frames.forEach((frame, offset) => {
          tiles.push({ frame, x: primitive.x, y: primitive.y + offset });
        });
        solids.push({
          x: primitive.x * tileSize,
          y: primitive.y * tileSize,
          width: tileSize,
          height: primitive.length * tileSize,
        });
        break;
      }
      case 'ladder': {
        assertNonNegInt(primitive.x, `terrain[${index}].x`);
        assertNonNegInt(primitive.y, `terrain[${index}].y`);
        composeLadder(primitive.length).forEach((frame, offset) => {
          tiles.push({ frame, x: primitive.x, y: primitive.y + offset });
        });
        break;
      }
      case 'liquid': {
        assertNonNegInt(primitive.x, `terrain[${index}].x`);
        assertNonNegInt(primitive.y, `terrain[${index}].y`);
        assertPositiveInt(primitive.width, `terrain[${index}].width`);
        assertPositiveInt(primitive.height, `terrain[${index}].height`);
        const frames = LIQUID_FRAMES[primitive.type];
        for (let row = 0; row < primitive.height; row += 1) {
          const frame = row === 0 ? frames.top : frames.body;
          for (let col = 0; col < primitive.width; col += 1) {
            tiles.push({ frame, x: primitive.x + col, y: primitive.y + row });
          }
        }
        break;
      }
      case 'tile': {
        assertNonNegInt(primitive.x, `terrain[${index}].x`);
        assertNonNegInt(primitive.y, `terrain[${index}].y`);
        tiles.push({ frame: primitive.frame, x: primitive.x, y: primitive.y });
        if (primitive.solid) {
          solids.push({
            x: primitive.x * tileSize,
            y: primitive.y * tileSize,
            width: tileSize,
            height: tileSize,
          });
        }
        break;
      }
      default: {
        const _exhaustive: never = primitive;
        fail(`unknown primitive ${JSON.stringify(_exhaustive)}`);
      }
    }
  }

  return { tiles, solids };
}
