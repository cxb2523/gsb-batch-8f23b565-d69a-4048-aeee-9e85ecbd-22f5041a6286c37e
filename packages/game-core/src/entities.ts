import { createCharacterState, type CharacterState, type HookState } from '@hookblast/physics';
import type { Vec2 } from './math';
import { vec } from './math';
import { fallbackPlayerAppearance, sanitizePlayerAppearance, type PlayerAppearance } from './appearance';

export class Player {
  readonly id: number;
  physics: CharacterState;
  aimDirection = vec(1, 0);
  aimDistance = 0;
  fireCooldown = 0;
  name: string;
  color: number;
  appearance: PlayerAppearance;
  health = 100;
  alive = true;
  respawnTimer = 0;
  invulnerability = 0;
  kills = 0;
  deaths = 0;
  streak = 0;
  bestStreak = 0;

  constructor(id: number, position: Vec2, name: string, color: number, appearance?: PlayerAppearance) {
    this.id = id; this.physics = createCharacterState(position); this.name = name; this.color = color;
    this.appearance = sanitizePlayerAppearance(appearance, fallbackPlayerAppearance(id, name));
  }

  get position(): Vec2 { return this.physics.position; }
  set position(value: Vec2) { this.physics.position = { ...value }; }
  get velocity(): Vec2 { return this.physics.velocity; }
  set velocity(value: Vec2) { this.physics.velocity = { ...value }; }
  get grounded(): boolean { return this.physics.grounded; }
  get airJumpsUsed(): number { return this.physics.airJumpsUsed; }
  get hook(): HookState | undefined { return this.physics.hook.phase === 'idle' ? undefined : this.physics.hook; }
}

export class Grenade {
  readonly id: number;
  readonly ownerId: number;
  readonly spawnSequence: number;
  position: Vec2;
  velocity: Vec2;
  age = 0;
  lifetime: number;

  constructor(id: number, ownerId: number, position: Vec2, velocity: Vec2, fuse: number, spawnSequence = 0) {
    this.id = id; this.ownerId = ownerId; this.spawnSequence = spawnSequence; this.position = { ...position }; this.velocity = { ...velocity }; this.lifetime = fuse;
  }

  get fuse(): number { return Math.max(0, this.lifetime - this.age); }
  set fuse(value: number) { this.lifetime = this.age + Math.max(0, value); }
}

export interface Explosion {
  id: number;
  ownerId: number;
  spawnSequence: number;
  position: Vec2;
  age: number;
  radius: number;
}
