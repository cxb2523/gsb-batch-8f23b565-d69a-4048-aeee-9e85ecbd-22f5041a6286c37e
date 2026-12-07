import { TEE_PHYSICS_TUNING, type PhysicsTuning } from '@hookblast/physics';

export const TUNING = {
  tickRate: 60,
  player: {
    radius: 22,
  },
  grenade: {
    radius: 9,
    playerImpactRadius: 6,
    speed: 1000,
    gravity: 1400,
    fuse: 2,
    reload: 0.5,
    explosionInnerRadius: 48,
    explosionRadius: 135,
    impulse: 600,
    selfImpulseMultiplier: 1.28,
    maxDamage: 112,
    minDamage: 12,
  },
  combat: {
    maxHealth: 100,
    respawnDelay: 1.25,
    spawnProtection: 0.75,
  },
  match: {
    defaultTarget: 15,
  },
} as const;

export const PHYSICS_TUNING: PhysicsTuning = {
  ...TEE_PHYSICS_TUNING,
  maxFallSpeed: 1200,
};

export const DT = 1 / TUNING.tickRate;
