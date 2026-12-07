import { Avatar, Style } from '@dicebear/core';
import crittersDefinition from '@dicebear/styles/critters.json' with { type: 'json' };
import { Assets, type Texture } from 'pixi.js';
import {
  CHARACTER_THEMES,
  DEFAULT_AVATAR_STYLE,
  type AvatarStyleId,
  type CharacterTheme,
  type CharacterThemeId,
  type PlayerAppearance,
} from '@hookblast/game-core';

// Guardrail: raster size = AVATAR_OUTPUT_SIZE × load resolution (4) = 512px.
// If you change this size, adjust the load resolution below to keep ≥512px —
// the smooth in-game rim depends on that supersampling + mipmaps.
export const AVATAR_OUTPUT_SIZE = 128;
/** 0.85 zooms the critter so its full body (drawn to y=106 on the 100-unit
 * canvas) plus the ink stroke fits — at 1.0 the bottom edge was cropped. */
export const AVATAR_SCALE = 0.85;
/**
 * Guardrail: keep in sync with PALETTE.ink (render/palette.ts) — same value
 * as 0x07111f. Style rule: dark charcoal-navy contour, never pure black.
 */
export const AVATAR_OUTLINE_COLOR = '#07111F';
export const AVATAR_OUTLINE_OPACITY = 1;
/**
 * Visible rim width in viewBox units (canvas is 100). Painted as a centered
 * vector stroke twice this width underneath the fill via
 * `paint-order="stroke fill"`, so the browser's path rasterizer keeps the
 * contour perfectly anti-aliased at every size — no filter kernel artifacts.
 * At the AVATAR_SCALE 0.85 zoom the effective rim is 5.0 × 0.85 ≈ 4.25 units,
 * ~6.6% of the ~64-unit scaled body — inside the 4–7% bold-cartoon guideline.
 *
 * Guardrail: tune the rim ONLY via this constant. SILHOUETTE_STROKE_ATTRIBUTES
 * paints stroke-width = 2× it because paint-order centers the stroke on the
 * path (half hides under the fill); avatar.test.ts pins that invariant.
 */
export const AVATAR_OUTLINE_WIDTH = 5;
/** 512px rasters + mipmaps ≈ 1.3MB GPU per avatar; 16 entries caps it ≈ 21MB. */
const MAX_CACHE_ENTRIES = 16;

const SILHOUETTE_STROKE_ATTRIBUTES = {
  stroke: AVATAR_OUTLINE_COLOR,
  'stroke-width': `${AVATAR_OUTLINE_WIDTH * 2}`,
  'stroke-linejoin': 'round',
  'stroke-linecap': 'round',
  'stroke-opacity': `${AVATAR_OUTLINE_OPACITY}`,
  'paint-order': 'stroke fill',
} as const;

interface DefinitionElement {
  name?: string;
  attributes?: Record<string, unknown>;
  children?: DefinitionElement[];
}

function strokeSilhouettePaths(
  variants: Record<string, { elements?: DefinitionElement[] }>,
  fillName: string,
): void {
  const visit = (element: DefinitionElement): void => {
    const fill = element.attributes?.fill;
    if (element.name === 'path' && typeof fill === 'object' && fill !== null
      && (fill as { name?: string }).name === fillName) {
      Object.assign(element.attributes as Record<string, unknown>, SILHOUETTE_STROKE_ATTRIBUTES);
    }
    element.children?.forEach(visit);
  };
  for (const variant of Object.values(variants)) variant.elements?.forEach(visit);
}

/**
 * Fork the Critters style with a true vector outline: body silhouette paths
 * (fill = bodyColor) and top silhouette paths (fill = accentColor) get an ink
 * stroke under their fill. Shadow/overlay sub-paths use ink/opacity fills, so
 * they stay untouched. Top renders behind the body, hiding stroke seams.
 *
 * Guardrail: do NOT replace this with an SVG filter outline
 * (feMorphology/feGaussianBlur/feColorMatrix) — kernel rasterization
 * artifacts were the original jaggedness. Vector strokes + mipmapped texture
 * downscaling is the smooth pipeline; both halves are pinned by tests.
 */
function cssHex(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

function withCharacterTheme(
  definition: typeof crittersDefinition,
  theme: CharacterTheme,
): typeof crittersDefinition {
  const clone = structuredClone(definition);
  const colors = clone.colors as unknown as {
    body: { values: string[] };
    accent: { values: string[] };
  };
  colors.body.values = [cssHex(theme.primary)];
  colors.accent.values = [cssHex(theme.highlight)];
  strokeSilhouettePaths(clone.components.body.variants, 'body');
  strokeSilhouettePaths(clone.components.top.variants, 'accent');
  return clone;
}

const CRITTER_THEME_STYLES = Object.fromEntries(CHARACTER_THEMES.map((theme) => [
  theme.id,
  new Style(withCharacterTheme(crittersDefinition, theme)),
])) as Record<CharacterThemeId, Style>;

const DICEBEAR_STYLES: Record<AvatarStyleId, Record<CharacterThemeId, Style>> = {
  critters: CRITTER_THEME_STYLES,
};

export function avatarCacheKey(appearance: PlayerAppearance): string {
  return `avatar:${appearance.avatarStyle}:${appearance.themeId}:${appearance.avatarSeed}`;
}

export function createAvatarSvg(appearance: PlayerAppearance): string {
  const styles = DICEBEAR_STYLES[appearance.avatarStyle] ?? DICEBEAR_STYLES[DEFAULT_AVATAR_STYLE];
  const style = styles[appearance.themeId] ?? CRITTER_THEME_STYLES.blue;
  return new Avatar(style, {
    seed: appearance.avatarSeed,
    size: AVATAR_OUTPUT_SIZE,
    scale: AVATAR_SCALE,
    backgroundColor: [],
    // Guardrail: borderRadius stays 0 (no circular crop) on purpose. The
    // vector ink outline defines the silhouette; a circular clip used to
    // guillotine ears/tufts near the canvas edge (and the old filter painted
    // a dark band along that crop). Re-crop only if the whole avatar design
    // intentionally returns to a circular framing.
    borderRadius: 0,
  }).toString();
}

export function createAvatarDataUri(appearance: PlayerAppearance): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(createAvatarSvg(appearance))}`;
}

interface AvatarTextureEntry {
  refs: number;
  usedAt: number;
  promise: Promise<Texture>;
}

export interface AvatarTextureProvider {
  acquire(appearance: PlayerAppearance): { key: string; texture: Promise<Texture> };
  release(key: string): void;
}

export class AvatarTextureCache implements AvatarTextureProvider {
  private readonly entries = new Map<string, AvatarTextureEntry>();
  private clock = 0;

  acquire(appearance: PlayerAppearance): { key: string; texture: Promise<Texture> } {
    const key = avatarCacheKey(appearance);
    let entry = this.entries.get(key);
    if (!entry) {
      const src = createAvatarDataUri(appearance);
      entry = {
        refs: 0,
        usedAt: ++this.clock,
        // Guardrail — jagged-outline regression: BOTH data options are
        // load-bearing, and avatar.test.ts pins them:
        //   • resolution 4 → the SVG is rasterized to a 512px canvas.
        //   • autoGenerateMipmaps → the GPU samples mip levels when the rig
        //     draws the avatar at 64 units (~8× downscale). Without it,
        //     bilinear-only filtering stair-steps the rim — that was the
        //     jagged-edge bug. Pixi auto-computes mipLevelCount and the
        //     mipmap filters, so no other setup is needed (or allowed).
        promise: Assets.load({
          alias: key,
          src,
          data: { resolution: 4, autoGenerateMipmaps: true },
        }) as Promise<Texture>,
      };
      this.entries.set(key, entry);
    }
    entry.refs += 1;
    entry.usedAt = ++this.clock;
    this.trim();
    return { key, texture: entry.promise };
  }

  release(key: string): void {
    const entry = this.entries.get(key);
    if (!entry) return;
    entry.refs = Math.max(0, entry.refs - 1);
    entry.usedAt = ++this.clock;
    this.trim();
  }

  private trim(): void {
    if (this.entries.size <= MAX_CACHE_ENTRIES) return;
    const removable = [...this.entries.entries()]
      .filter(([, entry]) => entry.refs === 0)
      .sort((a, b) => a[1].usedAt - b[1].usedAt);
    while (this.entries.size > MAX_CACHE_ENTRIES && removable.length > 0) {
      const [key] = removable.shift()!;
      this.entries.delete(key);
      void Assets.unload(key);
    }
  }
}
