# BombKing

A Bomberman-style example game built on the shared ECS and system scheduler.

The original `examples/bombking.html` used a private array-based simulation, so
bombs could only ever clear their own tile: no fire rays, no chain reactions,
and no pushing. This plugin replaces that simulation with entities and systems:

* **Bombs**, **fire**, **crates**, **walls**, **floor markers**, and the
  **player** are all ECS entities. Their occupancy lives in `Loc`, so movement,
  pushing, blocking and blast propagation all read one spatial index.
* **Bombs** tick their fuse in `bombking.systems.bomb`.
* **Fire** ages and expires in `bombking.systems.fire` (runs after bombs).
* **Explosions** resolve inside a single bomb-system call.

## How an explosion resolves

1. A bomb whose fuse reaches zero is queued.
2. The queue is drained by a breadth-first loop in the same frame.
3. Each explosion removes the bomb, refunds the owner's bomb slot, and places
   fire on the bomb tile.
4. For each cardinal ray (up, right, down, left):
   * a wall stops the ray;
   * another bomb stops the ray, receives fire on its tile, and is queued at
     `depth + 1`;
   * a crate is pushed exactly one tile along the ray and the ray stops (if the
     push is blocked, the crate stays and fire stops before it);
   * otherwise fire is placed and the ray continues.
5. The loop continues until the queue is empty. No next-frame timer is involved.

The chain is aborted safely when the player dies, the world is reset, or the
active scene changes. Every queued-but-unexploded bomb is removed, and each
step re-checks the session token and scene name so an interrupted chain never
touches the new scene.

## Source layout

| File | Responsibility |
| --- | --- |
| `00-bombking.js` | Namespace, config, spatial helpers, chain lifecycle, system registration. |
| `types/bomb.js` | Bomb entity, fuse lighting. |
| `types/fire.js` | Fire entity and extinguishing. |
| `types/tiles.js` | Crate, wall and player entities; player movement and bomb placement. |
| `types/floor.js` | Non-solid floor marker. |
| `types/map.js` | ASCII map loader. |
| `systems/player.js` | Player cooldowns, movement, single-cell crate pushes. |
| `systems/bomb.js` | Fuse ticking and one-frame chain kick-off. |
| `systems/explosion.js` | Side-effect-free helpers for chain drain, blast cells, crate pushes, fire spawn. |
| `systems/fire.js` | Fire aging, hazards, and removal on expiry. |
| `render.js` | Read-only ECS rendering and HUD. |

## Using it

Load the engine, then the built plugin, then the game:

```html
<script src="../dist/b8.min.js"></script>
<script src="../dist/plugin.bombking.js"></script>
```

```javascript
bombking.configureWorld( width, height );   // bounds for blast/push checks
bombking.install();                          // registers bombkingBomb + bombkingFire
const { playerId } = bombking.types.map.fromText( mapLines, { maxBombs: 1 } );
b8.ECS.run( dt );                            // drive both systems
```

Only BombKing-owned entity types are removed by `bombking.reset()`, so a host
game can share the ECS with unrelated entities.

## Tests

`tests/bombking.test.js` covers breadth-first chain order, single detonation of
shared bombs, one-tile crate pushes, blocked pushes (wall, bound, bomb, fire),
fire expiry clearing the spatial index, and interruption by scene switch or
player death.

```bash
node --test tests/bombking.test.js
```
