import { Assets, type Texture } from 'pixi.js';

export interface LimbArtTextures {
  handOutline: Texture;
  handFill: Texture;
  handDetail: Texture;
  bootOutline: Texture;
  bootFill: Texture;
  bootDetail: Texture;
}

export const LIMB_ASSET_URLS = {
  handOutline: '/assets/limbs/mitten-outline.svg',
  handFill: '/assets/limbs/mitten-fill.svg',
  handDetail: '/assets/limbs/mitten-detail.svg',
  bootOutline: '/assets/limbs/boot-outline.svg',
  bootFill: '/assets/limbs/boot-fill.svg',
  bootDetail: '/assets/limbs/boot-detail.svg',
} as const;

let loadPromise: Promise<LimbArtTextures> | undefined;

export function loadLimbArtTextures(): Promise<LimbArtTextures> {
  if (!loadPromise) {
    const entries = Object.entries(LIMB_ASSET_URLS) as Array<[keyof LimbArtTextures, string]>;
    loadPromise = Promise.all(entries.map(async ([key, src]) => {
      const texture = await Assets.load<Texture>({
        alias: `limb-${key}`,
        src,
        data: { resolution: 4, autoGenerateMipmaps: true },
      });
      texture.source.scaleMode = 'linear';
      return [key, texture] as const;
    })).then((textures) => Object.fromEntries(textures) as unknown as LimbArtTextures);
  }
  return loadPromise;
}
