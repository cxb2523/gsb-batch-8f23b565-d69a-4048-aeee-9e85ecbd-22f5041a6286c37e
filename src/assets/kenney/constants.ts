/** Logical world units per map tile cell. Independent of Double source pixels. */
export const LOGICAL_TILE_SIZE = 64;

/** Native pixel size of Kenney Double tile frames. */
export const KENNEY_DOUBLE_TILE_PX = 128;

/** Double art scale so one frame fills one logical tile. */
export const KENNEY_TILE_SCALE = LOGICAL_TILE_SIZE / KENNEY_DOUBLE_TILE_PX;

/**
 * World-space overlap between neighboring tile sprites.
 * Kenney's sheet packs frames with a 1px transparent gutter; linear filtering
 * plus sub-pixel camera motion otherwise leave hairline seams.
 */
export const KENNEY_TILE_SEAM_OVERLAP = 1;

export const KENNEY_TILES_ATLAS_URL = '/assets/kenney-new-platformer-pack/spritesheet-tiles-double.json';
export const KENNEY_TILES_ASSET_ALIAS = 'kenney-tiles-double';
