# `@hookblast/game-core`

Headless, deterministic Hookblast simulation package shared by the browser shell and future server hosts.

## Boundary

Allowed dependencies:

- `@hookblast/physics`
- other modules inside this package

Must not import:

- DOM / `window` / `document` / `navigator` storage APIs
- PixiJS, Web Audio, Cloudflare APIs
- browser controllers, renderer, HUD, settings, or `GameApp`

Automated coverage lives in `boundary.test.ts`.

## Responsibilities

- Arenas and fall rules
- Players, grenades, explosions, entity IDs
- Validated tick-addressed inputs
- Combat, scoring, deathmatch completion
- Authoritative fixed ticks and seeded RNG
- Versioned snapshots and stable simulation events
- Optional bot adapters (`BotController`) that emit the same `PlayerInput` as humans

## Browser / match-server split

```text
Browser shell
  input devices ─┐
  bots ──────────┼──> @hookblast/game-core ──> snapshots + events
  menus/settings ┘              │
                                └──> @hookblast/physics

Node match server (@hookblast/server)
  network inputs ─────> RoomAuthority (@hookblast/game-core) ─────> snapshots/events
  (JSON room protocol helpers in `src/net/protocol.ts`)
```

## Core API

```ts
const simulation = new Simulation({ arenaId: 'skyline', killTarget: 15, seed: 1 });
simulation.addPlayer({ id: 1, name: 'YOU', color: 0x6cf6ff, spawnIndex: 0 });
simulation.start(new DeathmatchMode(15));

const result = simulation.step(inputFrames);
const snapshot = simulation.createSnapshot();
const restored = Simulation.fromSnapshot(snapshot);
simulation.removePlayer(1);
```

## Input policy

- One resolved input per alive player per tick
- Newest valid sequence for the target tick wins; stale/duplicate sequences are ignored
- Continuous controls reused when a frame is missing: `moveX`, aim, `hook`
- Action controls cleared when missing: `fire`, `jump`
- Hook is held state; fire remains hold-to-shoot with weapon cooldown; jump edges are handled by physics `previousJump`

## Roster removal policy

- `removePlayer` does not award a kill or emit death
- Owned grenades remain and can still damage living players
- Kill credit is not awarded when the grenade owner has already been removed
- Removed players leave standings and no longer collide, receive input, or respawn
