# Kenney New Platformer Pack — tiles

Main tile pack for Hookblast. Source: [Kenney New Platformer Pack](https://kenney.nl/assets/new-platformer-pack) (CC0).

## Runtime source

- Atlas: `/assets/kenney-new-platformer-pack/spritesheet-tiles-double.json` (+ `.png`)
- Built from `assets/packs/kenney-new-platformer-pack/Spritesheets/spritesheet-tiles-double.{png,xml}`
- Command: `npm run build:kenney-tiles` (also runs via `compile:maps`)

Do **not** load individual `Sprites/Tiles/Double/*.png` at runtime.

## Logical scale

| Constant | Value |
|---|---|
| `LOGICAL_TILE_SIZE` | 64 world units |
| `KENNEY_DOUBLE_TILE_PX` | 128 |
| `KENNEY_TILE_SCALE` | 0.5 |
| `KENNEY_TILE_SEAM_OVERLAP` | 1 world unit |

Physics and map geometry use logical units. Double art is scaled to fill one logical tile. Neighboring sprites overlap by `KENNEY_TILE_SEAM_OVERLAP`, and atlas UVs are inset 1px, so linear filtering does not open hairline seams at tile edges.

## Materials

`dirt`, `grass`, `purple`, `sand`, `snow`, `stone`

Each material has:

- `horizontal` — floating platforms (`left` / `middle` / `right`, overhang variants, `single` = middle)
- `block` — filled rect autotile (3×3 + `single`)
- `vertical` — columns (`top` / `middle` / `bottom`)

## Authoring API (do this)

Author intent in `maps/kenney/*.json`:

```json
{ "kind": "platform", "material": "grass", "x": 10, "y": 8, "length": 6 }
{ "kind": "solidRect", "material": "stone", "x": 0, "y": 12, "width": 8, "height": 3 }
{ "kind": "verticalStrip", "material": "stone", "x": 20, "y": 4, "length": 5 }
{ "kind": "ladder", "x": 12, "y": 4, "length": 7 }
{ "kind": "liquid", "type": "water", "x": 14, "y": 20, "width": 6, "height": 2 }
{ "kind": "tile", "frame": "sign_exit", "x": 18, "y": 7 }
```

Then `npm run compile:maps`.

## Do not

- Hand-pick `terrain_*_horizontal_left/middle/right` sequences in maps
- Use Tiled GIDs or atlas X/Y as durable IDs
- Infer collision from PNG alpha
- Scatter `0.5` scale factors outside `src/assets/kenney/constants.ts`
- Edit files under `src/assets/kenney/generated/`

## Collision

| Primitive | Collision |
|---|---|
| `platform` | Full tile-height AABB along the strip |
| `solidRect` | Full filled AABB |
| `verticalStrip` | Full column AABB |
| `ladder` / `liquid` / decorative `tile` | None (unless `tile.solid: true`) |

## Showcase arena

`hookcrypt` — dense symmetric dungeon speed arena (all-stone solidRect ≥2×2, ≥3-tile gaps). Wall-to-wall roof over the top runway, side walls, mid runways, side bridges, a long center pillar, and a short center death pit in the bottom floor (vertical shaft walls into fall death). Sparse props: torches, rocks, hanging chain strips.
