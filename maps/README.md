# Hookblast maps

Kenney showcase arenas use semantic JSON under [`maps/kenney/`](kenney/). Author terrain with high-level primitives (`platform`, `solidRect`, `verticalStrip`, …); never hand-pick left/middle/right edge frames.

Design lessons (shape, gaps, joins, props): [`docs/map-design-lessons.md`](../docs/map-design-lessons.md). Product pillars: [`docs/DESIGN.md`](../docs/DESIGN.md).

```text
maps/kenney/*.json
        |
        +-- npm run build:kenney-tiles --> Pixi spritesheet JSON + typed frame IDs
        |
        +-- npm run compile:maps --> server-safe collision/spawn constants
                                 --> client visual tile list
```

## Semantic map conventions

- `tileSize` must be `64` (logical world units). Kenney Double art is 128px and is drawn at scale `0.5`.
- `width` / `height` are tile counts; compiled world size is `width * 64` by `height * 64`.
- `terrain` is an array of construction primitives. The compiler expands them to Kenney frame IDs and merged solid AABBs.
- `spawns` are world-pixel points (not tile cells), sitting just above a solid floor.
- Map fields: `arenaId`, `arenaName`, `fallDeathY`.
- Solids must stay on the 64px grid, must be at least 2×2 tiles, must not overlap, and must leave at least a three-tile gap when axes align.
- `fallDeathY` must sit below the lowest solid bottom (margin `1..400`). Open edge maps usually use `380..400` for hook recovery; death pits may use a tight margin so exiting a shaft kills immediately.

Runtime tiles load from `/assets/kenney-new-platformer-pack/spritesheet-tiles-double.json` (generated from Kenney XML). See [`docs/assets/kenney-new-platformer-tiles.md`](../docs/assets/kenney-new-platformer-tiles.md).

Procedural arenas (`skyline`, `foundry`) stay hardcoded in `packages/game-core/src/Arena.ts` and do not use this pipeline.

Run `npm run compile:maps` after editing semantic maps or the Kenney pack. It also runs during production build.
