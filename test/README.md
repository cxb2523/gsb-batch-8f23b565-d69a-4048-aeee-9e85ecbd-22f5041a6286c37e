# Raycast door acceptance

Executable, dependency-free local acceptance for the door open/close progress
work in `src/raycast/Door.js` and `src/raycast/World.js`.

## Run

```bash
npm run acceptance
# or directly:
node test/run-acceptance.cjs
```

Only Node.js (no `npm install`, Electron, network or DOM) is required. The
runner loads the real ES5 sources from `../src` in the same script order as
`bin-debug/index.html`, using small browser/DOM stubs in
`test/support/rune-harness.cjs`. Exit code `0` means all cases passed; any
failure prints the failing assertion and exits `1`.

The suite is intentionally white-box where the acceptance rubric asks to set
progress directly (`door.m_openness = 0.4 | 0.5 | 0.6`) and black-box where the
animation path matters (`door.open()` + `door.update(ms)`, or
`world.update(ms)` through the display hierarchy).

## Scenarios

| File | Rubric | Covered behavior |
| --- | --- | --- |
| `acceptance/01-half-open-threshold.cjs` | A1 | `Door.PASS_THRESHOLD = 0.5`; inclusive boundary; `isBlocked`/`cast` block below 0.5 and pass at/above 0.5 for vertical and horizontal doors; a 500 ms speed-1 step reaches exactly 0.5. |
| `acceptance/02-unified-queries.cjs` | A2 | `trace` reaches a billboard behind a 0.6 door and stops at a 0.4 door; `pick` keeps the doorway selectable at every progress (so it can be closed) while wall occlusion still applies; `hasLineOfSight`, `canOccupy` and `move` share the threshold; `getPath` routes through a corridor only once the door reaches 0.5. |
| `acceptance/03-cast-view-projection.cjs` | A3 | `castView` projects the leaf at its actual openness-driven plane and texture offset (`u = localPosition - openness`) at 0.6/0.5/0.9 for both orientations; rays at the vacated half miss the leaf; the render path never consults the 0.5 threshold. |
| `acceptance/04-removal-disposal.cjs` | A4 | `removeChild`, `removeChild(door, true)`, direct `door.dispose()` and `world.dispose()` stop the single motion, freeze progress, detach the door, and restore the cell to an ordinary empty space immediately; no property of the door/motion graph references the World; re-adding re-arms the same motion. |
| `acceptance/05-repeated-trigger.cjs` | A5 | Repeated `open`/`close`/`toggle` bursts reuse one `Door.Motion` instance (counting constructor spy), never multiply the per-step rate, and clamp progress to `[0, 1]`; hierarchy ticks advance each door once; rapid reversal converges to the latest target. |
| `acceptance/06-demo-scenario.cjs` | A6 | Headless simulation of `demo/scene/Scene005.js` against the shipped `demo/asset/json/demo_raycast_map.json`: `Camera.pick` -> `Door.toggle` -> `world.update` frames -> `Camera.move`; the player waits at the cell edge until progress crosses 0.5, walks through past the door, then turns, closes the door and is stopped by the below-0.5 cell on the way back. |

## How the rule is implemented

- `rune.raycast.Door.PASS_THRESHOLD` is the single threshold (`0.5`).
- `World.isBlocked()` is the one blocking chokepoint: a door cell blocks iff
  `door.openness < PASS_THRESHOLD`. `cast`/`trace`/`pick` (via `cast`),
  `hasLineOfSight` (via `cast`), `canOccupy`/`move` (via `m_overlapsWall` ->
  `isBlocked`) and `getPath` (via the `isBlocked` callback) all inherit it.
- `World.castView()` keeps its own plane pass and `Door.getRayDistance` /
  `Door.getTextureOffset` geometry, so rendering follows the real sliding leaf.
- Each `Door` owns exactly one `rune.raycast.Door.Motion`; triggers only change
  `m_target`, every step clamps to `[0, 1]`, and `fini()`/`dispose()` stop the
  motion. The door and its motion hold no World reference.
