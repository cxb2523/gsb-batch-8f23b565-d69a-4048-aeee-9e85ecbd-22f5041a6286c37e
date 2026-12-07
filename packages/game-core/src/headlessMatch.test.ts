import { describe, expect, it } from 'vitest';
import { BotController } from './bots/BotController';
import { DT } from './config';
import { LocalInputSource } from './LocalInputSource';
import { DeathmatchMode } from './modes/DeathmatchMode';
import { SeededRng } from './rng';
import { Simulation } from './Simulation';

function runBotFfa(seed: number, killTarget: number): Simulation {
  const sim = new Simulation({ arenaId: 'skyline', seed, killTarget });
  const matchRng = new SeededRng(seed);
  const bots: BotController[] = [];
  for (let i = 0; i < 4; i++) {
    const player = sim.addPlayer({
      id: i + 1,
      name: `BOT ${i + 1}`,
      color: 0xffffff,
      spawnIndex: i,
    });
    bots.push(new BotController(player.id, matchRng.fork(i + 1)));
  }
  sim.start(new DeathmatchMode(killTarget));
  const inputSource = new LocalInputSource();
  const maxTicks = 60 * 60 * 8;
  for (let tick = 0; tick < maxTicks && !sim.mode?.isMatchOver(); tick++) {
    const inputs = new Map(bots.map((bot) => [bot.playerId, bot.read(sim, DT)]));
    sim.step(inputSource.next(inputs, sim.currentTick + 1));
  }
  return sim;
}

describe('headless match harness', () => {
  it('completes a full FFA and multiple rematches without DOM globals', () => {
    expect((globalThis as { document?: unknown }).document).toBeUndefined();
    expect((globalThis as { window?: unknown }).window).toBeUndefined();

    const winners: Array<number | undefined> = [];
    for (let rematch = 0; rematch < 3; rematch++) {
      const sim = runBotFfa(2_000 + rematch * 17, 3);
      expect(sim.mode?.isMatchOver()).toBe(true);
      const results = sim.mode!.getResults(sim.modeContext());
      expect(results.winnerId).toBeDefined();
      expect(results.standings).toHaveLength(4);
      expect(results.standings.some((entry) => entry.kills >= 3)).toBe(true);
      winners.push(results.winnerId);

      const snapshot = sim.createSnapshot();
      const restored = Simulation.fromSnapshot(JSON.parse(JSON.stringify(snapshot)));
      expect(restored.mode?.isMatchOver()).toBe(true);
      expect(restored.mode?.getResults(restored.modeContext()).winnerId).toBe(results.winnerId);
    }

    expect(winners.every((winner) => winner !== undefined)).toBe(true);
  });
});
