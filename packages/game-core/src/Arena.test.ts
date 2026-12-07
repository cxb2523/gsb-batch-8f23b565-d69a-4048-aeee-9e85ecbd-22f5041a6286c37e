import { describe, expect, it } from 'vitest';
import { PHYSICS_TUNING } from './config';
import { ARENA_DEFINITIONS, ARENA_LIST, Arena, getArenaDefinition } from './Arena';

describe('arena registry', () => {
  it('exposes stable selectable arena IDs with Hookcrypt first', () => {
    expect(Object.keys(ARENA_DEFINITIONS).sort()).toEqual(['foundry', 'hookcrypt', 'skyline']);
    expect(ARENA_LIST.map((arena) => arena.id)).toEqual(['hookcrypt', 'skyline', 'foundry']);
    expect(getArenaDefinition('skyline').name).toBe('SKYLINE');
    expect(getArenaDefinition('hookcrypt').name).toBe('HOOKCRYPT');
  });

  it.each(ARENA_LIST)('$name geometry stays inside its declared world', (definition) => {
    expect(definition.solids.length).toBeGreaterThan(0);
    for (const solid of definition.solids) {
      expect(solid.x).toBeGreaterThanOrEqual(0);
      expect(solid.y).toBeGreaterThanOrEqual(0);
      expect(solid.x + solid.width).toBeLessThanOrEqual(definition.width);
      expect(solid.y + solid.height).toBeLessThan(definition.fallDeathY);
    }
  });

  it('places every Skyline spawn safely above supporting terrain', () => {
    const arena = new Arena(getArenaDefinition('skyline'));
    for (const spawn of arena.spawnPoints) {
      expect(spawn.x).toBeGreaterThan(0);
      expect(spawn.x).toBeLessThan(arena.width);
      expect(spawn.y).toBeLessThan(arena.fallDeathY);
      expect(arena.collision.overlapsBox(spawn, PHYSICS_TUNING.bodyHalfSize)).toBe(false);
      expect(arena.collision.castSegment(
        { x: spawn.x, y: spawn.y + PHYSICS_TUNING.bodyHalfSize.y - 1 },
        { x: spawn.x, y: spawn.y + PHYSICS_TUNING.bodyHalfSize.y + 8 },
      )).toBeDefined();
    }
  });

  it('keeps Skyline compact but organized into three open runways', () => {
    const skyline = getArenaDefinition('skyline');
    expect(skyline.width).toBe(2700);
    expect(skyline.height).toBe(1870);
    expect(skyline.solids.filter((solid) => solid.y === 380).map((solid) => solid.width)).toEqual([1620]);
    expect(skyline.solids.filter((solid) => solid.y === 850).map((solid) => solid.width)).toEqual([2340]);
    expect(skyline.solids.filter((solid) => solid.y === 1320).map((solid) => solid.width)).toEqual([1530]);
    expect(850 - 380).toBe(470);
    expect(1320 - 850).toBe(470);
    expect(skyline.solids.filter((solid) => solid.y < 1320 && solid.y + solid.height === 1320)).toEqual([]);
  });

  it('keeps Foundry ceiling and sides open with big rooms', () => {
    const foundry = getArenaDefinition('foundry');
    expect(foundry.width).toBe(2800);
    expect(foundry.height).toBe(1680);
    expect(foundry.solids.some((solid) => solid.y === 0 && solid.width === foundry.width)).toBe(false);
    expect(foundry.solids.some((solid) => solid.x === 0 && solid.height === foundry.height)).toBe(false);
    expect(foundry.solids.some((solid) => solid.x + solid.width === foundry.width && solid.height === foundry.height)).toBe(false);
    const lowerPads = foundry.solids.filter((solid) => solid.y === 1180);
    expect(lowerPads).toHaveLength(2);
    expect(lowerPads[1]!.x - (lowerPads[0]!.x + lowerPads[0]!.width)).toBeGreaterThanOrEqual(700);
    expect(1180 - 860).toBeGreaterThanOrEqual(300);
    expect(860 - 540).toBeGreaterThanOrEqual(300);
  });

  it('places every Foundry spawn safely above supporting terrain', () => {
    const arena = new Arena(getArenaDefinition('foundry'));
    for (const spawn of arena.spawnPoints) {
      expect(spawn.x).toBeGreaterThan(0);
      expect(spawn.x).toBeLessThan(arena.width);
      expect(spawn.y).toBeLessThan(arena.fallDeathY);
      expect(arena.collision.overlapsBox(spawn, PHYSICS_TUNING.bodyHalfSize)).toBe(false);
      expect(arena.collision.castSegment(
        { x: spawn.x, y: spawn.y + PHYSICS_TUNING.bodyHalfSize.y - 1 },
        { x: spawn.x, y: spawn.y + PHYSICS_TUNING.bodyHalfSize.y + 8 },
      )).toBeDefined();
    }
  });

  it.each(['foundry', 'skyline'] as const)('%s starts fall death only after lowest terrain leaves hook range', (arenaId) => {
    const arena = getArenaDefinition(arenaId);
    const lowestTerrain = Math.max(...arena.solids.map((solid) => solid.y + solid.height));
    const recoveryMargin = arena.fallDeathY - lowestTerrain;
    expect(recoveryMargin).toBeGreaterThanOrEqual(PHYSICS_TUNING.hookLength);
    expect(recoveryMargin).toBeLessThanOrEqual(PHYSICS_TUNING.hookLength + 20);
  });

  it('Hookcrypt kill pit starts fall death immediately under the shaft', () => {
    const arena = getArenaDefinition('hookcrypt');
    const lowestTerrain = Math.max(...arena.solids.map((solid) => solid.y + solid.height));
    const recoveryMargin = arena.fallDeathY - lowestTerrain;
    expect(recoveryMargin).toBeGreaterThan(0);
    expect(recoveryMargin).toBeLessThanOrEqual(16);
  });

  it('places every Kenney Garden spawn safely above supporting terrain', () => {
    const arena = new Arena(getArenaDefinition('hookcrypt'));
    expect(arena.spawnPoints.length).toBeGreaterThanOrEqual(6);
    for (const spawn of arena.spawnPoints) {
      expect(spawn.x).toBeGreaterThan(0);
      expect(spawn.x).toBeLessThan(arena.width);
      expect(spawn.y).toBeLessThan(arena.fallDeathY);
      expect(arena.collision.overlapsBox(spawn, PHYSICS_TUNING.bodyHalfSize)).toBe(false);
      expect(arena.collision.castSegment(
        { x: spawn.x, y: spawn.y + PHYSICS_TUNING.bodyHalfSize.y - 1 },
        { x: spawn.x, y: spawn.y + PHYSICS_TUNING.bodyHalfSize.y + 8 },
      )).toBeDefined();
    }
  });

  it('keeps Hookcrypt symmetric on the 64px grid with a wall-to-wall roof', () => {
    const crypt = getArenaDefinition('hookcrypt');
    expect(crypt.width).toBe(2688);
    expect(crypt.height).toBe(1984);
    expect(crypt.solids).toHaveLength(13);
    expect(crypt.solids.some((solid) => solid.y === 0 && solid.width === crypt.width)).toBe(true);
    const bottomPads = crypt.solids.filter((solid) => solid.y === 1408);
    expect(bottomPads).toHaveLength(2);
    expect(bottomPads.map((solid) => solid.width).sort((a, b) => a - b)).toEqual([1216, 1216]);
    const pitWalls = crypt.solids.filter((solid) => solid.y === 1536);
    expect(pitWalls).toHaveLength(2);
    expect(pitWalls.every((solid) => solid.width === 128 && solid.height === 192)).toBe(true);
    expect(crypt.solids.some((solid) => solid.x === 0 && solid.height === crypt.height)).toBe(false);
    for (const solid of crypt.solids) {
      expect(solid.x % 64).toBe(0);
      expect(solid.y % 64).toBe(0);
      expect(solid.width % 64).toBe(0);
      expect(solid.height % 64).toBe(0);
      expect(solid.width).toBeGreaterThanOrEqual(128);
      expect(solid.height).toBeGreaterThanOrEqual(128);
      const mirrorX = crypt.width - solid.x - solid.width;
      expect(crypt.solids.some((other) => (
        other.x === mirrorX
        && other.y === solid.y
        && other.width === solid.width
        && other.height === solid.height
      ))).toBe(true);
    }
  });
});
