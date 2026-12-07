import { describe, expect, it } from 'vitest';
import { CHARACTER_THEMES, LocalInputSource, Simulation } from '@hookblast/game-core';
import { resolveRenderEvent, SimulationRenderAdapter } from './presentation';

describe('SimulationRenderAdapter', () => {
  it('resolves explosion ownership color for local and snapshot-backed presentation', () => {
    const simulation = new Simulation({ arenaId: 'foundry', seed: 1 });
    const theme = CHARACTER_THEMES[1];
    const player = simulation.addPlayer({ x: 700, y: 800 }, 'P', theme.primary, 1);
    player.streak = 8;
    const resolved = resolveRenderEvent({
      id: 1,
      tick: 1,
      type: 'explosion',
      ownerId: player.id,
      spawnSequence: 1,
      position: { x: 710, y: 800 },
    }, simulation);
    expect(resolved.playerId).toBe(player.id);
    expect(resolved.playerColor).toBe(theme.primary);
    expect(resolved.playerStreak).toBe(8);

    const frame = new SimulationRenderAdapter().sampleSnapshot(
      simulation,
      simulation.createSnapshot(),
      player.id,
      [resolved],
    ).frame;
    expect(frame.events[0]?.playerColor).toBe(theme.primary);
  });

  it('interpolates continuous local presentation without rebuilding Simulation', () => {
    const simulation = new Simulation({ arenaId: 'foundry', seed: 1 });
    const player = simulation.addPlayer({ x: 700, y: 800 }, 'P', 0xffffff, 1);
    const adapter = new SimulationRenderAdapter();
    adapter.captureBeforeTick(simulation);
    const source = new LocalInputSource();
    simulation.step(source.next(new Map([[player.id, {
      moveX: 1,
      aimDirection: { x: 1, y: 0 },
      jump: false,
      fire: false,
      hook: false,
    }]]), 1));
    const previousX = 700;
    const currentX = player.position.x;
    const sampled = adapter.sample(simulation, player.id, [], { alpha: 0.5, selfId: player.id }).frame.players[0]!;
    expect(sampled.position.x).toBeCloseTo(previousX + (currentX - previousX) * 0.5, 8);
    expect(sampled).not.toBe(player);
  });

  it('uses raw local aim on every display sample', () => {
    const simulation = new Simulation({ arenaId: 'foundry', seed: 1 });
    const player = simulation.addPlayer({ x: 700, y: 800 }, 'P', 0xffffff, 1);
    const frame = new SimulationRenderAdapter().sample(simulation, player.id, [], {
      alpha: 0.5,
      selfId: player.id,
      rawAim: { moveX: 0, aimDirection: { x: 0, y: -1 }, aimDistance: 123, jump: false, fire: false, hook: false },
    }).frame;
    expect(frame.players[0]?.aimDirection).toEqual({ x: 0, y: -1 });
    expect(frame.players[0]?.aimDistance).toBe(123);
  });
});
