/** @vitest-environment happy-dom */
import { Graphics, Sprite, Text } from 'pixi.js';
import { CHARACTER_THEMES, Simulation, type Player } from '@hookblast/game-core';
import { describe, expect, it } from 'vitest';
import type { RenderPlayer } from '../presentation';
import { PALETTE } from './palette';
import { PlayerPlate, playerNameScaleFor } from './PlayerPlate';

function testPlayer(name = 'RemotePlayerName'): RenderPlayer {
  const simulation = new Simulation({ arenaId: 'hookcrypt', seed: 7 });
  return simulation.addPlayer({ x: 100, y: 100 }, name, 0x31c96b, 1) as Player as RenderPlayer;
}

describe('Kenney overhead player plate', () => {
  it('shows a fixed remote name pill, owner marker, and scales long names to fit', () => {
    const plate = new PlayerPlate();
    const player = testPlayer('SixteenCharName1');
    plate.update(player, { showName: true, shielded: false });

    const namePill = plate.getChildByLabel('player-nameplate')!;
    const nameText = plate.getChildByLabel('player-name', true) as Text;
    const marker = plate.getChildByLabel('player-name-color', true) as Graphics;
    expect(namePill.visible).toBe(true);
    expect(nameText.text).toBe('SixteenCharName1');
    expect(nameText.scale.x).toBe(playerNameScaleFor(player.name));
    expect(nameText.scale.x).toBeLessThan(1);
    expect(marker.tint).toBe(player.color);

    plate.update({ ...player, name: 'Amy' }, { showName: false, shielded: false });
    expect(namePill.visible).toBe(false);
    expect(nameText.text).toBe('Amy');
    expect(nameText.scale.x).toBe(1);
    plate.destroy({ children: true });
  });

  it('uses exact health width and Kenney warning thresholds', () => {
    const plate = new PlayerPlate();
    const player = testPlayer();
    const fill = plate.getChildByLabel('player-health-fill', true) as Sprite;

    plate.update({ ...player, health: 75 }, { showName: false, shielded: false });
    expect(fill.width).toBeCloseTo(46 * 0.75);
    expect(fill.tint).toBe(player.color);

    plate.update({ ...player, health: 49 }, { showName: false, shielded: false });
    expect(fill.tint).toBe(PALETTE.cartoonYellow);
    plate.update({ ...player, color: CHARACTER_THEMES[3].primary, health: 49 }, { showName: false, shielded: false });
    expect(fill.tint).toBe(PALETTE.cartoonOrange);
    plate.update({ ...player, health: 24 }, { showName: false, shielded: false });
    expect(fill.tint).toBe(PALETTE.cartoonDanger);
    plate.update({ ...player, health: 0 }, { showName: false, shielded: false });
    expect(fill.visible).toBe(false);
    expect(fill.width).toBe(0);
    plate.destroy({ children: true });
  });

  it('keeps shield status visible when the name is hidden', () => {
    const plate = new PlayerPlate();
    plate.update({ ...testPlayer(), streak: 3 }, { showName: false, shielded: true });
    expect(plate.getChildByLabel('player-nameplate')?.visible).toBe(false);
    expect(plate.getChildByLabel('player-shield-badge')?.visible).toBe(true);
    expect(plate.getChildByLabel('player-streak-badge')).toBeNull();
    plate.destroy({ children: true });
  });

  it('never adds streak status to the overhead plate', () => {
    const plate = new PlayerPlate();
    const player = testPlayer();
    plate.update({ ...player, streak: 8 }, { showName: true, shielded: false });
    expect(plate.getChildByLabel('player-streak-badge')).toBeNull();
    expect(plate.getChildByLabel('player-streak-star', true)).toBeNull();
    expect(plate.getChildByLabel('player-streak-text', true)).toBeNull();
    plate.destroy({ children: true });
  });

  it('shares plate geometry without coupling individual lifecycles', () => {
    const first = new PlayerPlate();
    const second = new PlayerPlate();
    const firstBackground = first.getChildByLabel('player-name-background', true) as Graphics;
    const secondBackground = second.getChildByLabel('player-name-background', true) as Graphics;
    expect(firstBackground.context).toBe(secondBackground.context);

    first.destroy({ children: true });
    second.update(testPlayer('Still Alive'), { showName: true, shielded: true });
    expect(second.getChildByLabel('player-name', true)).toBeInstanceOf(Text);
    expect(second.getChildByLabel('player-nameplate')?.visible).toBe(true);
    second.destroy({ children: true });
  });
});
