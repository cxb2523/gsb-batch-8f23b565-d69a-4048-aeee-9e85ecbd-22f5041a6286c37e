/** @vitest-environment happy-dom */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { Arena, getArenaDefinition } from '@hookblast/game-core';
import { Container, Texture, TilingSprite } from 'pixi.js';
import {
  ArenaBackdrop,
  createHookcryptStonePattern,
  HOOKCRYPT_STONE_CELL_SIZE,
  HOOKCRYPT_STONE_FRAME,
  HOOKCRYPT_STONE_PATTERN_SIZE,
  HOOKCRYPT_STONE_TRANSFORMS,
} from './ArenaBackdrop';

describe('Hookcrypt stone backdrop', () => {
  it('uses the center stone frame and a deterministic varied 4x4 mosaic', () => {
    expect(HOOKCRYPT_STONE_FRAME).toBe('terrain_stone_block_center');
    expect(HOOKCRYPT_STONE_PATTERN_SIZE).toBe(512);
    expect(HOOKCRYPT_STONE_CELL_SIZE).toBe(128);
    expect(HOOKCRYPT_STONE_TRANSFORMS).toHaveLength(16);
    expect(new Set(HOOKCRYPT_STONE_TRANSFORMS.map((cell) => cell.quarterTurns)).size).toBe(4);
    expect(HOOKCRYPT_STONE_TRANSFORMS.some((cell) => cell.flipX === -1)).toBe(true);
    expect(HOOKCRYPT_STONE_TRANSFORMS.some((cell) => cell.flipY === -1)).toBe(true);
    const source = readFileSync('src/game/render/ArenaBackdrop.ts', 'utf8');
    expect(source).not.toContain('Math.random');
  });

  it('bakes sixteen atlas sprites once without destroying shared source texture', () => {
    const generated = new Texture();
    const generateTexture = vi.fn((options: { target: Container }) => {
      expect(options.target.children).toHaveLength(16);
      expect(options.target.children.map((child) => child.rotation)).toContain(Math.PI / 2);
      return generated;
    });
    const source = new Texture();
    const pattern = createHookcryptStonePattern({ generateTexture } as never, source);

    expect(pattern).toBe(generated);
    expect(generateTexture).toHaveBeenCalledOnce();
    expect(source.destroyed).toBe(false);
    source.destroy();
    generated.destroy();
  });

  it('renders one dungeon-wall layer, reuses it across switches, and owns only generated output', () => {
    const generated = new Texture();
    const generateTexture = vi.fn(() => generated);
    const source = new Texture();
    const backdrop = new ArenaBackdrop();
    backdrop.init({ generateTexture } as never, { hookcryptStone: source });
    backdrop.sync(new Arena(getArenaDefinition('hookcrypt')));

    expect(backdrop.children).toHaveLength(2);
    const wall = backdrop.children[1] as TilingSprite;
    expect(wall.texture).toBe(generated);
    expect(wall.alpha).toBe(0.24);
    expect(wall.tint).toBe(0x4b5368);

    backdrop.sync(new Arena(getArenaDefinition('skyline')));
    expect(backdrop.children).toHaveLength(3);
    backdrop.sync(new Arena(getArenaDefinition('hookcrypt')));
    expect(backdrop.children).toHaveLength(2);
    expect((backdrop.children[1] as TilingSprite).texture).toBe(generated);
    expect(generateTexture).toHaveBeenCalledOnce();

    backdrop.destroy();
    expect(generated.destroyed).toBe(true);
    expect(source.destroyed).toBe(false);
    source.destroy();
  });
});
