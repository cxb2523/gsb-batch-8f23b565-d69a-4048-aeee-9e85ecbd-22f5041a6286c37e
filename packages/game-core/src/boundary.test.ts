import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  ARENA_LIST,
  DeathmatchMode,
  DT,
  EMPTY_INPUT,
  Simulation,
} from '@hookblast/game-core';
import { step } from './testStep';

const BANNED_IMPORT_PATTERN =
  /from\s+['"](?:pixi\.js|pixi-filters|.*\/(?:GameApp|Renderer|AudioSystem|Hud|settings|KeyboardMouseController|GamepadController|viewMath|render\/)[^'"]*)['"]/;

const BROWSER_GLOBALS = ['window', 'document', 'navigator', 'AudioContext', 'localStorage'] as const;

function listSourceFiles(dir: string): string[] {
  const entries = readdirSync(dir);
  const files: string[] = [];
  for (const entry of entries) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) files.push(...listSourceFiles(path));
    else if (entry.endsWith('.ts') && !entry.endsWith('.test.ts')) files.push(path);
  }
  return files;
}

describe('game-core package boundary', () => {
  it('imports and steps in Node without relying on browser globals', () => {
    const host = globalThis as Record<string, unknown>;
    const saved: Record<string, unknown> = {};
    for (const name of BROWSER_GLOBALS) {
      saved[name] = host[name];
      try {
        delete host[name];
      } catch {
        host[name] = undefined;
      }
    }

    try {
      for (const name of BROWSER_GLOBALS) {
        expect(host[name]).toBeUndefined();
      }

      const sim = new Simulation(ARENA_LIST[0].id);
      const player = sim.addPlayer(ARENA_LIST[0].spawnPoints[0], 'Solo');
      sim.start(new DeathmatchMode(15));
      step(sim, new Map([[player.id, { ...EMPTY_INPUT }]]), DT);
      expect(player.alive).toBe(true);
      expect(sim.drainEvents().length).toBeGreaterThanOrEqual(0);
    } finally {
      for (const name of BROWSER_GLOBALS) {
        if (saved[name] !== undefined) host[name] = saved[name];
        else {
          try {
            delete host[name];
          } catch {
            host[name] = undefined;
          }
        }
      }
    }
  });

  it('source does not import browser, render, audio, or input-device modules', () => {
    const srcRoot = dirname(fileURLToPath(import.meta.url));
    const offenders: string[] = [];
    for (const file of listSourceFiles(srcRoot)) {
      const source = readFileSync(file, 'utf8');
      if (BANNED_IMPORT_PATTERN.test(source)) offenders.push(file);
      if (/\b(?:window|document|navigator|AudioContext|localStorage)\b/.test(source)) {
        offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });
});
