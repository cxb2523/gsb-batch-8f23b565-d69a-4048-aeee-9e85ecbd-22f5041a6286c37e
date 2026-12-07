/** @vitest-environment happy-dom */
import { CanvasSource, Graphics, Rectangle, Texture } from 'pixi.js';
import { CHARACTER_THEMES, Simulation, type Player } from '@hookblast/game-core';
import { describe, expect, it } from 'vitest';
import type { RenderPlayer } from '../presentation';
import { EffectsLayer } from './EffectsLayer';
import {
  createHookRopeTexture,
  HookView,
  KENNEY_ATLAS_UV_INSET,
  KENNEY_HOOK_ROPE_FRAME,
  KENNEY_ROPE_CROP,
} from './HookView';
import { PALETTE } from './palette';

function playerWithHook(
  phase: 'flying' | 'attached' | 'retracting',
  hookX = 300,
  hookY = 100,
  color: number = CHARACTER_THEMES[2].primary,
): RenderPlayer {
  const simulation = new Simulation({ arenaId: 'hookcrypt', seed: 1 });
  const player = simulation.addPlayer({ x: 100, y: 100 }, 'Hooker', color, 1);
  player.physics.hook = {
    phase,
    position: { x: hookX, y: hookY },
    direction: { x: 1, y: 0 },
    travelled: Math.hypot(hookX - 100, hookY - 100),
    retractTicks: phase === 'retracting' ? 2 : 0,
  };
  return player as Player as RenderPlayer;
}

describe('Kenney hook presentation', () => {
  it('uses expected atlas frame and creates one precise shared rope crop', () => {
    expect(KENNEY_HOOK_ROPE_FRAME).toBe('rope');
    expect(KENNEY_ROPE_CROP).toEqual({ x: 48, y: 0, width: 32, height: 128 });
    expect(KENNEY_ATLAS_UV_INSET).toBe(1);
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const source = new CanvasSource({ resource: canvas });
    const atlasFrame = new Texture({ source, frame: new Rectangle(101, 121, 126, 126) });
    const cropped = createHookRopeTexture(atlasFrame);
    expect(cropped.frame).toMatchObject({ x: 148, y: 120, width: 32, height: 128 });
    cropped.destroy(false);
    expect(atlasFrame.destroyed).toBe(false);
    expect(source.destroyed).toBe(false);
    atlasFrame.destroy(true);
  });

  it('runs a straight repeated rope from hand to hook without stretching its tile', () => {
    const view = new HookView({ rope: Texture.WHITE }, false);
    const tileScale = { x: view.rope.tileScale.x, y: view.rope.tileScale.y };
    const hand = { x: 18, y: -4 };
    const player = playerWithHook('flying');
    view.update(player, hand, 0);
    const endpoint = { x: player.hook!.position.x - player.position.x, y: player.hook!.position.y - player.position.y };
    const expectedDistance = Math.hypot(endpoint.x - hand.x, endpoint.y - hand.y);
    const expectedRotation = Math.atan2(endpoint.y - hand.y, endpoint.x - hand.x);
    expect(view.container.visible).toBe(true);
    expect(view.rope.position).toMatchObject(hand);
    expect(view.rope.height).toBeCloseTo(expectedDistance);
    expect(view.rope.rotation).toBeCloseTo(expectedRotation - Math.PI / 2);
    expect(view.head.position).toMatchObject(endpoint);

    view.update(playerWithHook('flying', 450, 180), hand, 16);
    expect(view.rope.tileScale).toMatchObject(tileScale);
    view.destroy();
    expect(Texture.WHITE.destroyed).toBe(false);
  });

  it('keeps outlined owner badge and visible head through every active phase', () => {
    const view = new HookView({ rope: Texture.WHITE }, true);
    const hand = { x: 20, y: 0 };
    const flying = playerWithHook('flying');
    view.update(flying, hand, 0);
    expect(view.head.visible).toBe(true);
    expect((view.head.children[1] as Graphics).tint).toBe(CHARACTER_THEMES[2].primary);
    expect((view.head.children[3] as Graphics).tint).toBe(CHARACTER_THEMES[2].highlight);
    expect((view.badge.children[0] as Graphics).tint).toBe(PALETTE.cartoonInk);
    expect((view.badge.children[1] as Graphics).tint).toBe(flying.color);
    expect(view.badge.children[2]!.visible).toBe(true);

    view.update(playerWithHook('attached'), hand, 200);
    expect(view.head.visible).toBe(true);
    expect((view.head.children[1] as Graphics).tint).toBe(CHARACTER_THEMES[2].highlight);
    expect(view.head.scale.x).toBeGreaterThan(1);
    expect(view.head.scale.y).toBeLessThan(1);

    view.update(playerWithHook('retracting'), hand, 400);
    expect(view.head.visible).toBe(true);
    expect((view.head.children[1] as Graphics).tint).toBe(CHARACTER_THEMES[2].shade);
    expect((view.head.children[3] as Graphics).tint).toBe(CHARACTER_THEMES[2].primary);
    expect(view.head.rotation).toBeCloseTo(Math.PI);

    const idle = playerWithHook('flying');
    idle.hook!.phase = 'idle';
    view.update(idle, hand, 500);
    expect(view.container.visible).toBe(false);
    view.destroy();
  });

  it.each(CHARACTER_THEMES)('colors hook head with exact $id palette while rope stays neutral', (theme) => {
    const view = new HookView({ rope: Texture.WHITE }, false);
    view.update(playerWithHook('flying', 300, 100, theme.primary), { x: 20, y: 0 }, 0);
    expect((view.head.children[1] as Graphics).tint).toBe(theme.primary);
    expect((view.head.children[3] as Graphics).tint).toBe(theme.highlight);
    expect(view.rope.tint).toBe(0xffffff);
    view.destroy();
  });

  it('pools attach ring and three outlined chips, then returns them', () => {
    const effects = new EffectsLayer();
    const theme = CHARACTER_THEMES[2];
    const poolSize = effects.cartoonLayer.children.length;
    effects.handleEvent({
      event: { id: 1, tick: 1, type: 'hookAttach', playerId: 1, position: { x: 300, y: 100 } },
      playerColor: theme.primary,
    });
    const active = effects.cartoonLayer.children.filter((child) => child.visible) as import('pixi.js').Container[];
    expect(active).toHaveLength(4);
    const ring = active.find((child) => child.label === 'cartoon-shockwave')!;
    const chips = active.filter((child) => child.label === 'cartoon-debris');
    expect((ring.children[1] as Graphics).tint).toBe(theme.highlight);
    expect(chips.map((chip) => (chip.children[1] as Graphics).tint)).toContain(theme.shade);
    effects.update(0.4);
    expect(effects.cartoonLayer.children.every((child) => !child.visible)).toBe(true);
    effects.handleEvent({
      event: { id: 2, tick: 2, type: 'hookAttach', playerId: 1, position: { x: 320, y: 100 } },
      playerColor: theme.primary,
    });
    expect(effects.cartoonLayer.children).toHaveLength(poolSize);
  });
});
