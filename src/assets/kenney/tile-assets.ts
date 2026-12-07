import { Assets, type Spritesheet, type Texture } from 'pixi.js';
import { KENNEY_TILES_ASSET_ALIAS, KENNEY_TILES_ATLAS_URL } from './constants';
import type { KenneyTileFrameId } from './generated/tiles-double.frames';

let loadPromise: Promise<Spritesheet> | null = null;

export async function loadKenneyTilesSheet(): Promise<Spritesheet> {
  if (!loadPromise) {
    loadPromise = Assets.load<Spritesheet>({
      alias: KENNEY_TILES_ASSET_ALIAS,
      src: KENNEY_TILES_ATLAS_URL,
    }).then((sheet) => {
      sheet.textureSource.scaleMode = 'linear';
      return sheet;
    });
  }
  return loadPromise;
}

export function getKenneyTileTexture(sheet: Spritesheet, frame: KenneyTileFrameId): Texture {
  const texture = sheet.textures[frame];
  if (!texture) throw new Error(`[kenney] missing frame "${frame}" in spritesheet`);
  return texture;
}
