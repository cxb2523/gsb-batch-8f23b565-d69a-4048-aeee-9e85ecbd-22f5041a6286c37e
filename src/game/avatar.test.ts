import { describe, expect, it, vi } from 'vitest';
import { Assets, Texture } from 'pixi.js';
import { AVATAR_CREDIT, DEFAULT_AVATAR_STYLE, playerAppearance } from '@hookblast/game-core';
import {
  AVATAR_OUTLINE_COLOR,
  AVATAR_OUTLINE_OPACITY,
  AVATAR_OUTLINE_WIDTH,
  AVATAR_OUTPUT_SIZE,
  AVATAR_SCALE,
  avatarCacheKey,
  AvatarTextureCache,
  createAvatarSvg,
} from './avatar';

const face = playerAppearance('face-one');

describe('local DiceBear avatars', () => {
  it('is deterministic for style and seed', () => {
    expect(createAvatarSvg(face)).toBe(createAvatarSvg(face));
    expect(avatarCacheKey(face)).toBe(avatarCacheKey(face));
  });

  it('changes artwork and cache key for another seed', () => {
    const other = playerAppearance('face-two');
    expect(createAvatarSvg(face)).not.toBe(createAvatarSvg(other));
    expect(avatarCacheKey(face)).not.toBe(avatarCacheKey(other));
  });

  it('binds body, accent, and cache identity to selected Kenney theme', () => {
    const blue = playerAppearance('same-face', DEFAULT_AVATAR_STYLE, 'blue');
    const red = playerAppearance('same-face', DEFAULT_AVATAR_STYLE, 'red');
    expect(createAvatarSvg(blue)).toContain('#419fdd');
    expect(createAvatarSvg(blue)).toContain('#8fcaf0');
    expect(createAvatarSvg(red)).toContain('#e54341');
    expect(createAvatarSvg(red)).toContain('#f17575');
    expect(avatarCacheKey(blue)).not.toBe(avatarCacheKey(red));
  });

  it('uses fixed size with transparent circular artwork and a smooth vector outline', () => {
    const svg = createAvatarSvg(face);
    expect(AVATAR_OUTPUT_SIZE).toBe(128);
    // Zoomed out so the full body (critters draw to y=106 on the 100-unit
    // canvas) plus stroke fits — scale 1.0 cropped the bottom edge.
    expect(AVATAR_SCALE).toBeLessThan(1);
    // Style rule: outlines are dark charcoal-navy, never pure black.
    expect(AVATAR_OUTLINE_COLOR).not.toBe('#000000');
    expect(svg).toContain('width="128"');
    expect(svg).toContain(`<dc:title>${AVATAR_CREDIT.title}</dc:title>`);
    // No circular crop: the vector ink outline defines the silhouette, and a
    // clip would guillotine ears/tufts. See the Guardrail in createAvatarSvg.
    expect(svg).toContain('<rect width="100" height="100" rx="0" ry="0"/>');
    expect(svg).not.toMatch(/rx="50"/);
    // True vector strokes on silhouette paths — no filter-based outline hacks.
    expect(svg).toContain(`stroke="${AVATAR_OUTLINE_COLOR}"`);
    expect(svg).toContain(`stroke-width="${AVATAR_OUTLINE_WIDTH * 2}"`);
    expect(svg).toContain(`stroke-opacity="${AVATAR_OUTLINE_OPACITY}"`);
    expect(svg).toContain('paint-order="stroke fill"');
    expect(svg).not.toContain('hb-avatar-outline');
    expect(svg).not.toContain('feMorphology');
  });

  // Regression guard for the jagged-rim bug: removing either load option
  // below must fail this test. See the Guardrail comment in avatar.ts.
  it('loads avatar textures supersampled with mipmaps for smooth downscaling', () => {
    const load = vi.spyOn(Assets, 'load').mockResolvedValue(Texture.WHITE as never);
    try {
      const cache = new AvatarTextureCache();
      cache.acquire(face);
      expect(load).toHaveBeenCalledWith(expect.objectContaining({
        // 512px raster + mipmaps: the rig downscales avatars ~8x, and
        // bilinear-only sampling would stair-step the vector outline.
        data: expect.objectContaining({ resolution: 4, autoGenerateMipmaps: true }),
      }));
    } finally {
      load.mockRestore();
    }
  });
});
