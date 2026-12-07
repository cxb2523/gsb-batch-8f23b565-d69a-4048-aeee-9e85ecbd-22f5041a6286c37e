# Hookblast design notes

Evergreen product and architecture notes. For maps see [`map-design-lessons.md`](map-design-lessons.md) and [`maps/README.md`](../maps/README.md). For package boundaries see [`packages/game-core/README.md`](../packages/game-core/README.md) and [`packages/physics/README.md`](../packages/physics/README.md).

## Feel

Fast 2D arena combat around grenades, grappling, and preserved momentum.

> Easy to understand in seconds. Satisfying within minutes. Hard to master after hundreds of matches.

Players should immediately get: **Move fast. Hook things. Blast people.**

Depth comes from timing, aim, momentum, and geometry — not ability wheels or builds.

## Pillars

1. **Movement is the game** — An empty arena should still be fun (nade jumps, hook swings, chaining).
2. **Simple inputs, deep outcomes** — Move, jump, aim, fire, hook. That’s the set.
3. **Momentum is preserved** — Impulses add and redirect; they should not reset speed.
4. **Fast death, fast respawn** — Almost no downtime. Spawn → fight → die spectacularly → repeat.
5. **Readable chaos** — Chaotic is fine; identity, grenades, hooks, and streak status must stay clear.

Sessions aim for short matches (~2–4 minutes) and “one more” rematches with almost no lobby friction.

## Core mechanics

- **Grenades** are combat and movement. Self-blasts chain with existing velocity.
- **Hooks** attach to terrain, pull with momentum mattering, and preserve velocity on release.
- **Kill streaks** are visual status (“that player is cooking”), not power-ups. No damage/health/speed bonuses for streak in the default mode — avoids runaway snowballs.
- **Bots and humans** share the same abstract `PlayerInput`. Controllers and bot AI only produce inputs.

## Modes

Default: FFA deathmatch (first to kill target). Architecture should stay mode-pluggable.

Backlog ideas (not commitments): team deathmatch, last player standing, Rounds-style modifier parties, bounty-on-streak, CTF / KOTH, movement challenges.

## Architecture

- Simulation must not import PixiJS, DOM, or audio. Render and UI sit outside `@hookblast/game-core`.
- Custom kinematic movement for feel; don’t hand player control to a general rigid-body solver.
- Fixed-step simulation (60 Hz). Presentation can interpolate; it must not drive gameplay rules.
- Online uses Colyseus + shared `RoomAuthority`; offline/bots use the same simulation package.
