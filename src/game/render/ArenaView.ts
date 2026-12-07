import { Container, Graphics, Sprite, Texture, TilingSprite } from 'pixi.js';
import type { Arena, ArenaId } from '@hookblast/game-core';
import {
  KENNEY_DOUBLE_TILE_PX,
  KENNEY_TILE_SCALE,
  KENNEY_TILE_SEAM_OVERLAP,
  LOGICAL_TILE_SIZE,
} from '../../assets/kenney/constants';
import { getKenneyTileTexture, loadKenneyTilesSheet } from '../../assets/kenney/tile-assets';
import type { KenneyTileFrameId } from '../../assets/kenney/generated/tiles-double.frames';
import type { ViewTransform } from '../viewMath';
import { getVisualDefinition, type KenneyTilesVisualDefinition, type VisualDefinition } from '../maps/generated/visuals';
import {
  calculateDeathBandLayout,
  calculateVisibleWorldBounds,
  calculateWorldAnchoredTileOffset,
  type ViewportSize,
} from './backdropMath';

export interface ArenaDeathTextures {
  readonly top: Texture;
  readonly body: Texture;
}

export interface ArenaViewInitOptions {
  readonly deathTextures: ArenaDeathTextures;
}

interface ArenaTheme {
  terrainFill: number;
  terrainTop: number;
  terrainStroke: number;
}

const ARENA_THEMES: Partial<Record<ArenaId, ArenaTheme>> = {
  skyline: {
    terrainFill: 0x2a3a68,
    terrainTop: 0x38508c,
    terrainStroke: 0x6f8fd0,
  },
  foundry: {
    terrainFill: 0x452a20,
    terrainTop: 0x5f3a2a,
    terrainStroke: 0xc97b4a,
  },
};

export class ArenaView extends Container {
  private readonly worldLayer = new Container();
  readonly deathOverlayLayer = new Container({ label: 'death-lava-overlay' });
  private deathSurface?: TilingSprite;
  private deathBody?: TilingSprite;
  private arenaId: ArenaId | null = null;
  private fallDeathY = 0;
  private buildToken = 0;

  constructor() {
    super();
    this.eventMode = 'none';
    this.deathOverlayLayer.eventMode = 'none';
    this.addChild(this.worldLayer);
  }

  init({ deathTextures }: ArenaViewInitOptions): void {
    if (this.deathSurface && this.deathBody) {
      this.deathSurface.texture = deathTextures.top;
      this.deathBody.texture = deathTextures.body;
      this.syncDeathTileScale();
      return;
    }

    this.deathBody = new TilingSprite({
      texture: deathTextures.body,
      width: 1,
      height: 1,
      label: 'death-lava-body',
    });
    this.deathSurface = new TilingSprite({
      texture: deathTextures.top,
      width: 1,
      height: LOGICAL_TILE_SIZE,
      label: 'death-lava-surface',
    });
    this.syncDeathTileScale();
    this.deathOverlayLayer.addChild(this.deathBody, this.deathSurface);
  }

  sync(arena: Arena): void {
    if (arena.id === this.arenaId) return;
    this.arenaId = arena.id;
    this.fallDeathY = arena.fallDeathY;
    this.buildToken += 1;
    const token = this.buildToken;
    for (const child of this.worldLayer.removeChildren()) child.destroy();
    this.deathOverlayLayer.visible = false;

    const visual = getVisualDefinition(arena.id);
    if (visual) {
      void this.buildVisual(arena, visual, token);
      return;
    }

    this.buildProcedural(arena);
  }

  private buildProcedural(arena: Arena): void {
    const theme = ARENA_THEMES[arena.id];
    if (!theme) return;

    const terrain = new Graphics();
    for (const r of arena.solids) {
      terrain.roundRect(r.x, r.y, r.width, r.height, 6).fill(theme.terrainFill).stroke({ color: theme.terrainStroke, width: 3 });
      terrain
        .roundRect(r.x + 2, r.y + 2, r.width - 4, Math.min(8, r.height - 4), 3)
        .fill({ color: theme.terrainTop, alpha: 0.9 });
    }
    this.worldLayer.addChild(terrain);
  }

  updateCamera(transform: ViewTransform, viewport: ViewportSize, _timeSeconds: number): void {
    const bounds = calculateVisibleWorldBounds(viewport, transform);
    const layout = calculateDeathBandLayout(this.fallDeathY, bounds);
    this.deathOverlayLayer.visible = layout.visible && Boolean(this.deathSurface && this.deathBody);
    if (!layout.visible) return;

    const surface = this.deathSurface;
    const body = this.deathBody;
    if (!surface || !body) return;

    const bottom = layout.lineY + Math.max(layout.depth, LOGICAL_TILE_SIZE * 5);
    const tileOffsetX = calculateWorldAnchoredTileOffset(layout.left, LOGICAL_TILE_SIZE);
    surface.position.set(layout.left, layout.lineY);
    surface.setSize(layout.width, LOGICAL_TILE_SIZE);
    surface.tilePosition.set(tileOffsetX, 0);
    body.position.set(layout.left, layout.lineY + LOGICAL_TILE_SIZE);
    body.setSize(layout.width, Math.max(1, bottom - body.y));
    body.tilePosition.set(tileOffsetX, 0);
  }

  private syncDeathTileScale(): void {
    if (!this.deathSurface || !this.deathBody) return;
    this.deathSurface.tileScale.set(
      LOGICAL_TILE_SIZE / this.deathSurface.texture.width,
      LOGICAL_TILE_SIZE / this.deathSurface.texture.height,
    );
    this.deathBody.tileScale.set(
      LOGICAL_TILE_SIZE / this.deathBody.texture.width,
      LOGICAL_TILE_SIZE / this.deathBody.texture.height,
    );
  }

  private async buildVisual(arena: Arena, visual: VisualDefinition, token: number): Promise<void> {
    if (visual.kind !== 'kenney-tiles') {
      console.error('[ArenaView] unsupported visual kind', visual);
      if (token === this.buildToken) this.buildProceduralFallback(arena);
      return;
    }
    try {
      await this.buildKenneyTiles(visual, token);
    } catch (error) {
      console.error('[ArenaView] failed to load Kenney tiles', error);
      if (token !== this.buildToken) return;
      this.buildProceduralFallback(arena);
    }
  }

  private async buildKenneyTiles(visual: KenneyTilesVisualDefinition, token: number): Promise<void> {
    const sheet = await loadKenneyTilesSheet();
    if (token !== this.buildToken) return;

    const layer = new Container();
    const tileSize = visual.tileSize || LOGICAL_TILE_SIZE;
    if (tileSize !== LOGICAL_TILE_SIZE) {
      throw new Error(`[ArenaView] expected tileSize ${LOGICAL_TILE_SIZE}, got ${tileSize}`);
    }
    // KENNEY_TILE_SCALE = LOGICAL_TILE_SIZE / KENNEY_DOUBLE_TILE_PX
    if (tileSize / KENNEY_DOUBLE_TILE_PX !== KENNEY_TILE_SCALE) {
      throw new Error('[ArenaView] Kenney tile scale constant mismatch');
    }

    const drawSize = tileSize + KENNEY_TILE_SEAM_OVERLAP;
    const originPad = KENNEY_TILE_SEAM_OVERLAP / 2;
    for (const tile of visual.tiles) {
      const sprite = new Sprite(getKenneyTileTexture(sheet, tile.frame as KenneyTileFrameId));
      sprite.width = drawSize;
      sprite.height = drawSize;
      sprite.position.set(tile.x * tileSize - originPad, tile.y * tileSize - originPad);
      layer.addChild(sprite);
    }

    this.worldLayer.addChild(layer);
  }

  private buildProceduralFallback(arena: Arena): void {
    const terrain = new Graphics();
    for (const r of arena.solids) {
      terrain.rect(r.x, r.y, r.width, r.height).fill(0x4a5568).stroke({ color: 0x8aa0b8, width: 2 });
    }
    this.worldLayer.addChild(terrain);
  }
}
