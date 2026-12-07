import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { Assets, Texture } from 'pixi.js';
import { LIMB_ASSET_URLS, loadLimbArtTextures } from './limb-assets';

describe('limb art assets', () => {
  it('uses simple circle hands and capsule feet', () => {
    const hand = readFileSync(new URL('../../../public/assets/limbs/mitten-outline.svg', import.meta.url), 'utf8');
    const boot = readFileSync(new URL('../../../public/assets/limbs/boot-outline.svg', import.meta.url), 'utf8');
    expect(hand).toContain('<circle');
    expect(hand).not.toContain('<path');
    expect(boot).toContain('<rect');
    expect(boot).toContain('rx="16"');
    expect(boot).not.toContain('<path');
  });

  it('loads every SVG supersampled with mipmaps and linear sampling', async () => {
    const textures = Object.fromEntries(
      Object.keys(LIMB_ASSET_URLS).map((key) => [key, new Texture({ source: Texture.WHITE.source })]),
    ) as Record<keyof typeof LIMB_ASSET_URLS, Texture>;
    let index = 0;
    const load = vi.spyOn(Assets, 'load').mockImplementation(() => (
      Promise.resolve(Object.values(textures)[index++] as never)
    ));
    try {
      const result = await loadLimbArtTextures();
      expect(load).toHaveBeenCalledTimes(Object.keys(LIMB_ASSET_URLS).length);
      for (const call of load.mock.calls) {
        expect(call[0]).toEqual(expect.objectContaining({
          src: expect.stringMatching(/\.svg$/),
          data: expect.objectContaining({ resolution: 4, autoGenerateMipmaps: true }),
        }));
      }
      expect(result.handOutline.source.scaleMode).toBe('linear');
      expect(result.bootFill.source.scaleMode).toBe('linear');
    } finally {
      load.mockRestore();
      for (const texture of Object.values(textures)) texture.destroy(false);
    }
  });
});
