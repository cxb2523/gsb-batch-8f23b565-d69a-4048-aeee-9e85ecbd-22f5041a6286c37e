import { PHYSICS_TUNING, TUNING } from '../config';
import type { PlayerInput } from '../input';
import { clamp, length, normalize, sub } from '../math';
import { SeededRng } from '../rng';
import type { Simulation } from '../Simulation';

export function hasGroundAhead(sim: Simulation, position: { x: number; y: number }, direction: number): boolean {
  if (direction === 0) return true;
  const probeX = position.x + Math.sign(direction) * (PHYSICS_TUNING.bodyHalfSize.x + 34);
  const probeStart = { x: probeX, y: position.y + PHYSICS_TUNING.bodyHalfSize.y - 2 };
  return sim.arena.collision.castSegment(probeStart, { x: probeX, y: probeStart.y + 90 }) !== undefined;
}

export class BotController {
  private decisionTimer = 0;
  private jumpTimer = 0;
  private jumpCooldown = 0;
  private hookTimer = 0;
  private hookCooldown: number;
  private strafeBias: number;
  private readonly rng: SeededRng;

  constructor(readonly playerId: number, rng: SeededRng = new SeededRng(1)) {
    this.rng = rng;
    this.hookCooldown = this.rng.nextFloat() * 2;
    this.strafeBias = this.rng.nextFloat() > 0.5 ? 1 : -1;
  }

  read(sim: Simulation, dt: number): PlayerInput {
    const self = sim.players.find((p) => p.id === this.playerId);
    if (!self?.alive) return { moveX: 0, aimDirection: { x: 1, y: 0 }, jump: false, fire: false, hook: false };
    const enemies = sim.players.filter((p) => p.alive && p.id !== self.id);
    const target = enemies.sort((a, b) => length(sub(a.position, self.position)) - length(sub(b.position, self.position)))[0];
    if (!target) return { moveX: 0, aimDirection: self.aimDirection, jump: false, fire: false, hook: false };

    this.decisionTimer -= dt; this.jumpTimer -= dt; this.jumpCooldown -= dt; this.hookTimer -= dt; this.hookCooldown -= dt;
    if (this.decisionTimer <= 0) {
      this.decisionTimer = 0.35 + this.rng.nextFloat() * 0.65;
      if (this.rng.chance(0.35)) this.strafeBias *= -1;
    }
    const directToTarget = sub(target.position, self.position);
    const distance = length(directToTarget);
    const flightTime = clamp(distance / TUNING.grenade.speed, 0.05, 0.8);
    const future = {
      x: target.position.x + target.velocity.x * flightTime,
      y: target.position.y + target.velocity.y * flightTime - 0.5 * TUNING.grenade.gravity * flightTime * flightTime,
    };
    const grenadeAim = sub(future, self.position);
    const danger = sim.grenades.find((g) => g.ownerId !== self.id
      && length(sub(g.position, self.position)) < TUNING.grenade.explosionRadius + 20);
    let moveX = clamp(directToTarget.x / 120, -1, 1);
    if (distance < 260) moveX = -Math.sign(directToTarget.x || this.strafeBias);
    if (danger) moveX = Math.sign(self.position.x - danger.position.x);
    if (Math.abs(directToTarget.x) < 100) moveX = this.strafeBias;

    const needsJump = target.position.y < self.position.y - 80 || danger !== undefined;
    if (needsJump && this.jumpTimer <= 0 && this.jumpCooldown <= 0) {
      this.jumpTimer = 0.08;
      this.jumpCooldown = 0.28;
    }
    if (self.grounded && Math.abs(moveX) > 0.1 && !hasGroundAhead(sim, self.position, moveX)) {
      moveX = -Math.sign(moveX);
      this.jumpTimer = Math.max(this.jumpTimer, 0.08);
      this.jumpCooldown = Math.max(this.jumpCooldown, 0.28);
    }
    if (this.hookCooldown <= 0 && distance > PHYSICS_TUNING.hookLength * 0.6 && this.rng.chance(0.035)) {
      this.hookTimer = 0.4 + this.rng.nextFloat() * 0.6; this.hookCooldown = 2 + this.rng.nextFloat() * 3;
    }
    let aimDirection = normalize(grenadeAim);
    if (this.hookTimer > 0) aimDirection = normalize({ x: directToTarget.x * 0.45, y: -Math.abs(directToTarget.y) - 220 });
    const canFire = distance < 900 && this.rng.chance(distance < TUNING.grenade.explosionRadius * 2.8 ? 0.18 : 0.075);
    return { moveX, aimDirection, jump: this.jumpTimer > 0, fire: canFire, hook: this.hookTimer > 0 };
  }
}
