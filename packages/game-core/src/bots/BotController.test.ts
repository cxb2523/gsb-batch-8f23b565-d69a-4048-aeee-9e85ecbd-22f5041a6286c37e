import { describe, expect, it } from 'vitest';
import { SeededRng } from '../rng';
import { Simulation } from '../Simulation';
import { BotController } from './BotController';

describe('bot controller', () => {
  it('produces same abstract input shape and aims toward an enemy', () => {
    const sim = new Simulation(); const bot = sim.addPlayer({ x: 300, y: 600 }, 'BOT'); sim.addPlayer({ x: 900, y: 600 }, 'TARGET');
    const value = new BotController(bot.id, new SeededRng(1)).read(sim, 1 / 60);
    expect(value.moveX).toBeGreaterThan(0);
    expect(value.aimDirection.x).toBeGreaterThan(0);
    expect(typeof value.jump).toBe('boolean');
    expect(typeof value.fire).toBe('boolean');
    expect(typeof value.hook).toBe('boolean');
  });

  it('jumps and turns away from an unsupported Skyline ledge', () => {
    const sim = new Simulation('skyline');
    const botPlayer = sim.addPlayer({ x: 2490, y: 836 }, 'BOT');
    sim.addPlayer({ x: 2900, y: 836 }, 'TARGET');
    botPlayer.physics.grounded = true;

    const value = new BotController(botPlayer.id, new SeededRng(1)).read(sim, 1 / 60);

    expect(value.moveX).toBeLessThan(0);
    expect(value.jump).toBe(true);
  });

  it('same seed produces identical bot decisions', () => {
    const run = (seed: number) => {
      const sim = new Simulation({ arenaId: 'foundry', seed });
      const bot = sim.addPlayer({ x: 300, y: 600 }, 'BOT');
      sim.addPlayer({ x: 900, y: 600 }, 'TARGET');
      const controller = new BotController(bot.id, new SeededRng(seed));
      return Array.from({ length: 40 }, () => controller.read(sim, 1 / 60));
    };

    expect(run(42)).toEqual(run(42));
    expect(run(42)).not.toEqual(run(43));
  });
});
