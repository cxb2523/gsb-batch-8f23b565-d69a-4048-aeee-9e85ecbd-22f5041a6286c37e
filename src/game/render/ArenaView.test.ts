/** @vitest-environment happy-dom */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Arena, getArenaDefinition } from '@hookblast/game-core';
import { Texture, TilingSprite } from 'pixi.js';
import { ArenaView } from './ArenaView';
import { calculateWorldAnchoredTileOffset } from './backdropMath';
import { KENNEY_TILE_SEAM_OVERLAP } from '../../assets/kenney/constants';

function childrenByLabel(view: ArenaView): Map<string, TilingSprite> {
  return new Map(view.deathOverlayLayer.children.map((child) => [child.label, child as TilingSprite]));
}

describe('Kenney lava death floor', () => {
  it('reuses two shared atlas textures without old sci-fi markers', () => {
    const top = new Texture();
    const body = new Texture();
    const view = new ArenaView();
    view.init({ deathTextures: { top, body } });

    const sprites = childrenByLabel(view);
    expect(sprites.size).toBe(2);
    expect(sprites.get('death-lava-surface')?.texture).toBe(top);
    expect(sprites.get('death-lava-body')?.texture).toBe(body);
    expect(sprites.get('death-lava-surface')?.alpha).toBe(1);
    expect(sprites.get('death-lava-body')?.tint).toBe(0xffffff);
    expect(sprites.get('death-lava-body')?.alpha).toBe(1);
    expect(sprites.get('death-lava-surface')?.roundPixels).toBe(false);
    expect(sprites.get('death-lava-body')?.roundPixels).toBe(false);

    const source = readFileSync('src/game/render/ArenaView.ts', 'utf8');
    expect(source).not.toContain('deathDashes');
    expect(source).not.toContain('deathChevrons');
    expect(source).not.toContain('deathLine');
    expect(source).not.toContain('deathBackground');
    expect(source).not.toContain('roundPixels');
    expect(KENNEY_TILE_SEAM_OVERLAP).toBe(1);

    view.deathOverlayLayer.destroy({ children: true });
    view.destroy({ children: true });
    expect(top.destroyed).toBe(false);
    expect(body.destroyed).toBe(false);
    top.destroy();
    body.destroy();
  });

  it('places full-bright surface at exact fallDeathY and body below it', () => {
    const top = new Texture();
    const body = new Texture();
    const view = new ArenaView();
    const arena = new Arena(getArenaDefinition('skyline'));
    view.init({ deathTextures: { top, body } });
    view.sync(arena);
    view.updateCamera(
      { centerX: 625, centerY: 380, pivotX: 1344, pivotY: arena.fallDeathY, scale: 1, rotation: 0 },
      { x: 1250, y: 760 },
      0,
    );

    const sprites = childrenByLabel(view);
    const surface = sprites.get('death-lava-surface')!;
    const lavaBody = sprites.get('death-lava-body')!;
    expect(view.deathOverlayLayer.visible).toBe(true);
    expect(surface.y).toBe(arena.fallDeathY);
    expect(surface.height).toBe(64);
    expect(lavaBody.y).toBe(arena.fallDeathY + 64);
    expect(lavaBody.height).toBeGreaterThanOrEqual(256);
    expect(surface.tilePosition.x).toBe(calculateWorldAnchoredTileOffset(surface.x, 64));
    expect(lavaBody.tilePosition.x).toBe(surface.tilePosition.x);

    view.deathOverlayLayer.destroy({ children: true });
    view.destroy({ children: true });
    top.destroy();
    body.destroy();
  });
});
