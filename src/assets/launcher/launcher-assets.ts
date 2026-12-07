import { Assets, type Texture } from 'pixi.js';

export const LAUNCHER_ASSET_URL = '/assets/launcher/blaster-gun.svg';
export const LAUNCHER_ASSET_ALIAS = 'launcher-blaster-gun';

let loadPromise: Promise<Texture> | null = null;

export async function loadLauncherTexture(): Promise<Texture> {
  if (!loadPromise) {
    loadPromise = Assets.load<Texture>({
      alias: LAUNCHER_ASSET_ALIAS,
      src: LAUNCHER_ASSET_URL,
      data: { resolution: 4, autoGenerateMipmaps: true },
    }).then((texture) => {
      texture.source.scaleMode = 'linear';
      return texture;
    });
  }
  return loadPromise;
}
