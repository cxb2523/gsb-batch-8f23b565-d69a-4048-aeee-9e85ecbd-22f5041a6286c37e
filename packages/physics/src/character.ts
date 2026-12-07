import { add, clamp, clampLength, distance, dot, length, lengthSquared, normalizeOrZero, scale, sub } from './math';
import type { CharacterInput, CharacterState, CharacterWorldEntry, CollisionWorld, PhysicsEvent, PhysicsTuning } from './types';

function saturatingAdd(current: number, modifier: number, maximumMagnitude: number): number {
  if (modifier < 0) {
    if (current < -maximumMagnitude) return current;
    return Math.max(-maximumMagnitude, current + modifier);
  }
  if (current > maximumMagnitude) return current;
  return Math.min(maximumMagnitude, current + modifier);
}

function velocityRamp(speed: number, tuning: PhysicsTuning): number {
  if (speed < tuning.velocityRampStart) return 1;
  return 1 / Math.pow(
    tuning.velocityRampCurvature,
    (speed - tuning.velocityRampStart) / tuning.velocityRampRange,
  );
}

export function applyImpulse(state: CharacterState, impulse: { x: number; y: number }): void {
  state.velocity.x += impulse.x;
  state.velocity.y += impulse.y;
}

export function resetHook(state: CharacterState): void {
  state.hook = {
    phase: 'idle',
    position: { ...state.position },
    direction: { x: 0, y: 0 },
    travelled: 0,
    retractTicks: 0,
  };
  state.previousHook = false;
}

function updateHook(
  state: CharacterState,
  input: CharacterInput,
  collision: CollisionWorld,
  tuning: PhysicsTuning,
  dt: number,
  events: PhysicsEvent[],
): void {
  if (!input.hook) {
    if (state.hook.phase !== 'idle') events.push({ type: 'hook-release' });
    resetHook(state);
    return;
  }

  if (state.hook.phase === 'idle') {
    const direction = normalizeOrZero(input.aimDirection);
    if (lengthSquared(direction) < 1e-8) return;
    state.hook = {
      phase: 'flying',
      position: add(state.position, scale(direction, tuning.hookLaunchOffset)),
      direction,
      travelled: tuning.hookLaunchOffset,
      retractTicks: 0,
    };
    events.push({ type: 'hook-launch' });
  }

  if (state.hook.phase === 'flying') {
    const unrestrictedTarget = add(state.hook.position, scale(state.hook.direction, tuning.hookFireSpeed * dt));
    const fromCharacter = sub(unrestrictedTarget, state.position);
    const reachedRange = lengthSquared(fromCharacter) >= tuning.hookLength * tuning.hookLength;
    const target = reachedRange
      ? add(state.position, scale(normalizeOrZero(fromCharacter), tuning.hookLength))
      : unrestrictedTarget;
    const hit = collision.castSegment(state.hook.position, target);
    if (hit) {
      state.hook.position = hit.point;
      state.hook.travelled = distance(state.position, hit.point);
      state.hook.phase = 'attached';
      events.push({ type: 'hook-attach' });
    } else {
      state.hook.position = target;
      state.hook.travelled = distance(state.position, target);
      if (reachedRange) {
        state.hook.phase = 'retracting';
        state.hook.retractTicks = 0;
        events.push({ type: 'hook-retract' });
      }
    }
  } else if (state.hook.phase === 'retracting') {
    state.hook.retractTicks = Math.min(tuning.hookRetractTicks, state.hook.retractTicks + 1);
    const towardPlayer = sub(state.position, state.hook.position);
    const retractDistance = Math.min(length(towardPlayer), tuning.hookFireSpeed * dt * 0.5);
    state.hook.position = add(state.hook.position, scale(normalizeOrZero(towardPlayer), retractDistance));
  } else if (state.hook.phase === 'attached') {
    const towardHook = sub(state.hook.position, state.position);
    if (length(towardHook) > tuning.hookDragMinDistance) {
      const direction = normalizeOrZero(towardHook);
      const hookAcceleration = { ...scale(direction, tuning.hookDragAcceleration * dt) };
      if (hookAcceleration.y > 0) hookAcceleration.y *= 0.3;
      const sameHorizontalDirection = input.direction !== 0 && Math.sign(hookAcceleration.x) === Math.sign(input.direction);
      hookAcceleration.x *= sameHorizontalDirection ? 0.95 : 0.75;
      const candidate = add(state.velocity, hookAcceleration);
      if (length(candidate) < tuning.hookDragSpeed || length(candidate) < length(state.velocity)) {
        state.velocity = candidate;
      }
    }
  }
}

interface MotionSnapshot {
  start: { x: number; y: number };
  end: { x: number; y: number };
}

function movingCircleContact(a: MotionSnapshot, b: MotionSnapshot, minimumDistance: number): number | undefined {
  const relativeStart = sub(a.start, b.start);
  const relativeMove = sub(sub(a.end, a.start), sub(b.end, b.start));
  const c = lengthSquared(relativeStart) - minimumDistance * minimumDistance;
  if (c <= 0) {
    const relativeEnd = add(relativeStart, relativeMove);
    return lengthSquared(relativeEnd) > lengthSquared(relativeStart) ? undefined : 0;
  }
  const quadraticA = lengthSquared(relativeMove);
  if (quadraticA < 1e-8) return undefined;
  const quadraticB = 2 * dot(relativeStart, relativeMove);
  const discriminant = quadraticB * quadraticB - 4 * quadraticA * c;
  if (discriminant < 0) return undefined;
  const contact = (-quadraticB - Math.sqrt(discriminant)) / (2 * quadraticA);
  return contact >= 0 && contact <= 1 ? contact : undefined;
}

function mixPosition(from: { x: number; y: number }, to: { x: number; y: number }, amount: number): { x: number; y: number } {
  return { x: from.x + (to.x - from.x) * amount, y: from.y + (to.y - from.y) * amount };
}

function pushCharacterAway(
  state: CharacterState,
  other: CharacterState,
  fallbackDirection: number,
  tuning: PhysicsTuning,
  dt: number,
): void {
  const difference = sub(state.position, other.position);
  const separation = length(difference);
  if (separation >= tuning.characterCollisionSoftRange) return;
  const direction = separation > 1e-8 ? scale(difference, 1 / separation) : { x: fallbackDirection, y: 0 };
  let velocityFactor = 0.5;
  const speed = length(state.velocity);
  if (speed > 0.0001) velocityFactor = 1 - (dot(scale(state.velocity, 1 / speed), direction) + 1) / 2;
  const penetrationForce = Math.max(0, tuning.characterCollisionPushRange - separation);
  const acceleration = penetrationForce * velocityFactor * tuning.characterCollisionPushStrength
    * tuning.referenceTickRate * tuning.referenceTickRate;
  state.velocity = add(state.velocity, scale(direction, acceleration * dt));
  state.velocity = scale(state.velocity, Math.pow(tuning.characterCollisionVelocityRetention, dt * tuning.referenceTickRate));
}

export function stepCharacterWorld(
  entries: readonly CharacterWorldEntry[],
  collision: CollisionWorld,
  tuning: PhysicsTuning,
  dt: number,
): PhysicsEvent[][] {
  const events = entries.map((): PhysicsEvent[] => []);
  const motions: MotionSnapshot[] = entries.map((entry) => ({
    start: { ...entry.state.position },
    end: { ...entry.state.position },
  }));

  entries.forEach((entry, index) => {
    if (entry.enabled === false) return;
    events[index] = stepCharacter(entry.state, entry.input, collision, tuning, dt);
    motions[index].end = { ...entry.state.position };
  });

  for (let first = 0; first < entries.length; first += 1) {
    if (entries[first].enabled === false) continue;
    for (let second = first + 1; second < entries.length; second += 1) {
      if (entries[second].enabled === false) continue;
      const contact = movingCircleContact(motions[first], motions[second], tuning.characterCollisionSize);
      if (contact !== undefined) {
        const safeContact = Math.max(0, contact - 1e-5);
        entries[first].state.position = mixPosition(motions[first].start, motions[first].end, safeContact);
        entries[second].state.position = mixPosition(motions[second].start, motions[second].end, safeContact);
        motions[first].end = { ...entries[first].state.position };
        motions[second].end = { ...entries[second].state.position };
      }
      pushCharacterAway(entries[first].state, entries[second].state, -1, tuning, dt);
      pushCharacterAway(entries[second].state, entries[first].state, 1, tuning, dt);
    }
  }

  return events;
}

export function stepCharacter(
  state: CharacterState,
  input: CharacterInput,
  collision: CollisionWorld,
  tuning: PhysicsTuning,
  dt: number,
): PhysicsEvent[] {
  const events: PhysicsEvent[] = [];
  const groundedAtStart = collision.isGrounded(state.position, tuning.bodyHalfSize, 5);
  state.grounded = groundedAtStart;
  if (groundedAtStart) state.airJumpsUsed = 0;

  state.velocity.y = Math.min(tuning.maxFallSpeed, state.velocity.y + tuning.gravity * dt);

  const pressedJump = input.jump && !state.previousJump;
  if (pressedJump) {
    if (groundedAtStart) {
      state.velocity.y = -tuning.groundJumpImpulse;
      state.grounded = false;
      events.push({ type: 'ground-jump' });
    } else if (state.airJumpsUsed < tuning.allowedAirJumps) {
      state.velocity.y = -tuning.airJumpImpulse;
      state.airJumpsUsed += 1;
      events.push({ type: 'air-jump' });
    }
  }
  state.previousJump = input.jump;

  const controlSpeed = groundedAtStart ? tuning.groundControlSpeed : tuning.airControlSpeed;
  const controlAcceleration = groundedAtStart ? tuning.groundControlAcceleration : tuning.airControlAcceleration;
  const friction = groundedAtStart ? tuning.groundFriction : tuning.airFriction;
  const direction = clamp(input.direction, -1, 1);
  if (Math.abs(direction) > 0.001) {
    state.velocity.x = saturatingAdd(
      state.velocity.x,
      Math.sign(direction) * controlAcceleration * Math.abs(direction) * dt,
      controlSpeed,
    );
  } else {
    state.velocity.x *= Math.pow(friction, dt * tuning.referenceTickRate);
    if (Math.abs(state.velocity.x) < 0.001) state.velocity.x = 0;
  }

  updateHook(state, input, collision, tuning, dt, events);

  state.velocity = clampLength(state.velocity, tuning.maxVelocity);
  const ramp = velocityRamp(length(state.velocity), tuning);
  const movementVelocity = { x: state.velocity.x * ramp, y: state.velocity.y };
  const moved = collision.moveBox(
    state.position,
    movementVelocity,
    tuning.bodyHalfSize,
    dt,
    tuning.groundElasticity,
  );

  state.position = moved.position;
  state.velocity = {
    x: ramp > 0 ? moved.velocity.x / ramp : moved.velocity.x,
    y: moved.velocity.y,
  };
  state.grounded = moved.grounded || collision.isGrounded(state.position, tuning.bodyHalfSize, 2);
  if (state.grounded) state.airJumpsUsed = 0;
  if (state.hook.phase === 'idle') state.hook.position = { ...state.position };
  state.previousHook = input.hook;

  return events;
}
