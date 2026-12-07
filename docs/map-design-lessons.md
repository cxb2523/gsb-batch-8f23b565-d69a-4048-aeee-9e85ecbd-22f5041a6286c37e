# Map design lessons

Timeless guidelines for Hookblast arenas. Distilled while building semantic Kenney maps; apply to any new arena.

## Geometry

- Prefer **long horizontals** or **long verticals**. Avoid short stub pads (e.g. 2×2 bumps) glued onto a longer solid — they read as random protrusions and break the silhouette.
- A long pillar hanging from a runway (true T / inverted-T) is fine. A short bump off the side or underside is not.
- Solids are at least **2×2** tiles. No 1×1 / 2×1 / 1×2 collision.
- When two solids share an axis alignment, leave at least a **3-tile gap**. Touching (gap 0) is OK; 1–2 tile slits are not.
- Keep collision on the logical tile grid. Spawns sit just above a floor (`bodyHalf` clearance).
- `fallDeathY` sits below the lowest solid bottom. Use a full hook-recovery margin (~380) for open edges; use a tight margin under a death shaft so leaving the tunnel is instantly fatal.

## Connectivity and autotile

- Same-material `solidRect`s that share an **orthogonal** edge autotile as one mass. Design joins on purpose.
- **Diagonal-only** contact does not connect. Wall-to-floor and wall-to-roof need a real L: floor (or roof) cells under/over the wall column, or the wall extended into that row — not a near-miss corner.
- If a vertical pillar passes through a hole between horizontals, widen the hole so each side still has a ≥3-tile gap once they overlap in Y.
- Changing one solid’s length often forces neighbors to move to keep gaps legal. Adjust the band (roof → top → bridges → mid → floor) as a set.

## Movement and fight space

- Bias toward **continuous runways** so players can keep speed (nade boosts, hook swings, landing and running on).
- Prefer open traversals over fiddly ledges that kill momentum.
- Symmetry (mirror across the arena center) keeps spawns and routes fair in multiplayer.
- Density should feel comparable to sibling maps: enough layered routes for vertical play, not a sparse obstacle course.
- A center hole or shortened pillar that stops above a lower band gives intentional vertical travel without sealing the lane.

## Theme and materials

- Pick materials that match the fantasy (dungeon → stone; sky islands → cooler tones). Don’t default to grass on floating sky pads.
- One dominant material plus at most one accent reads cleaner than many competing terrains.
- Shell pieces (side walls, floor, optional roof) should feel like one structure when they meet.

## Roof vs closed room

- A **roof** spans wall-to-wall above a playable top runway; sides of that runway can stay open.
- A **closed room** seals sides at the top as well. Only use that when you truly want no escape upward/sideways.
- Roof underside to the platform below still needs the ≥3-tile gap — raise clearance by dropping the platform band, not by inventing illegal slits.

## Decorations

- Props are non-solid 1×1 tiles unless collision is intentional.
- Keep them sparse and on-theme. Skip “interactive-looking” clutter (levers, exit signs, button-like blocks) unless they do something.
- Hanging props (chains, ropes) should span the **full** vertical gap between the solids they hang from/to — a single dangling tile looks broken.
- Place props on platform tops (`y = platformTop - 1`), mirrored when the layout is symmetric.

## Naming and presentation

- Arena id and display name should match the fantasy (avoid leftover theme names after a retheme).
- Backdrop colors should support the materials, not fight them.

## Authoring checklist

1. Silhouette: only long H / long V solids?
2. Gaps: every aligned pair ≥3 tiles or touching?
3. Joins: every intended L/T has orthogonal shared edges and matching material?
4. Routes: can you hold speed across the main runways and still change height on purpose?
5. Symmetry: mirror check on solids, spawns, and props?
6. Props: thematic, sparse, full-span hangers, non-solid?
7. Compile (`npm run compile:maps`) and fix assert failures before tuning art.
