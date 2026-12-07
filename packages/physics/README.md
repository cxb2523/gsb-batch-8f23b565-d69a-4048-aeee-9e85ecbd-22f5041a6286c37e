# @hookblast/physics

Dependency-free fixed-step 2D movement primitives for browser games. Package contains no rendering, DOM, input-device, combat, audio, or game-mode code.

## Public API

```ts
import {
  RectCollisionWorld,
  TEE_PHYSICS_TUNING,
  applyImpulse,
  createCharacterState,
  stepBallistic,
  stepCharacter,
  stepCharacterWorld,
} from '@hookblast/physics';

const collision = new RectCollisionWorld(rectangles);
const character = createCharacterState({ x: 100, y: 100 });

stepCharacter(character, input, collision, TEE_PHYSICS_TUNING, 1 / 60);
stepCharacterWorld(characterEntries, collision, TEE_PHYSICS_TUNING, 1 / 60);
applyImpulse(character, { x: 300, y: -500 });
```

Main contracts:

- `CollisionWorld`: box overlap, ground probe, segment cast, and swept box movement.
- `CharacterState`: plain serializable position, velocity, jump, and hook state.
- `CharacterInput`: horizontal direction, aim, jump, and hook; independent from physical devices.
- `PhysicsTuning`: all character and hook tuning in world units and seconds.
- `stepCharacter`: ground/air control, jumping, flying terrain hook, velocity ramp, and collision.
- `CharacterWorldEntry` / `stepCharacterWorld`: stable-order character stepping, swept character blocking, and close-range contact push. Set `enabled: false` to exclude a body.
- `DynamicCircleCollider`: generic ID, position, and radius used by projectile sweeps.
- `stepBallistic`: analytic constant-gravity movement, point-swept terrain/dynamic collision, lifetime, and optional velocity limiting. Result identifies earliest terrain or dynamic impact.
- `applyImpulse`: always adds an impulse to current momentum.

## Units and update order

- Positions and sizes use world units.
- Velocities use world units per second.
- Accelerations use world units per second squared.
- Durations and `dt` use seconds.
- Call functions from a fixed simulation step. Hookblast uses 60 Hz.
- `stepCharacter` probes ground, applies gravity/jump/control, advances hook state, applies velocity ramp for displacement, then resolves terrain collision.
- `stepCharacterWorld` runs those individual steps, continuously checks relative character paths, clamps crossings, then applies close-range push. Input array order defines deterministic processing order.
- `stepBallistic` evaluates `position + velocity * dt + 0.5 * gravity * dt²`, sweeps from old to new position, and reports earliest impact.
- Velocity ramp changes horizontal displacement, not stored momentum.

Friction values describe retention per `referenceTickRate` tick. Runtime normalizes them with `friction ** (dt * referenceTickRate)`, preserving similar behavior at other fixed rates.

## Feel / inspiration

Movement is **TeeWorlds-inspired** — same genre of snappy ground/air control, flying terrain hook, and momentum-friendly knockback — implemented as original TypeScript for Hookblast. It is not a source port or bit-exact clone.

`TEE_PHYSICS_TUNING` is the default preset used by the game (control speeds, jumps, gravity, hook range/drag, body size, grenade ballistics, contact push). Tune or replace it per project; Hookblast also diverges deliberately on combat rules and arenas.

Package remains private and unpublished.
