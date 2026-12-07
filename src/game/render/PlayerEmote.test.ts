import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { PLAYER_EMOTE_IDS, PLAYER_EMOTES, PlayerEmoteView, playerEmotePose, randomPlayerEmote } from './PlayerEmote';

describe('player emotes', () => {
  it('randomly chooses among all registered emotes', () => {
    expect(PLAYER_EMOTE_IDS).toEqual(['happy', 'grin', 'laugh']);
    expect(randomPlayerEmote(() => 0)).toBe('happy');
    expect(randomPlayerEmote(() => 0.34)).toBe('grin');
    expect(randomPlayerEmote(() => 0.99)).toBe('laugh');
  });

  it('keeps kill confirmation shorter than one second and fades it out', () => {
    for (const emote of Object.values(PLAYER_EMOTES)) {
      expect(emote.duration).toBeLessThan(1);
      expect(playerEmotePose(0.2, emote.duration).visible).toBe(true);
      expect(playerEmotePose(emote.duration - 0.04, emote.duration).alpha).toBeLessThan(0.5);
      expect(playerEmotePose(emote.duration, emote.duration).visible).toBe(false);
    }
  });

  it('squash-pops, settles, then drifts upward during its late fade', () => {
    const start = playerEmotePose(0, PLAYER_EMOTES.happy.duration);
    const settled = playerEmotePose(0.2, PLAYER_EMOTES.happy.duration);
    const ending = playerEmotePose(PLAYER_EMOTES.happy.duration - 0.04, PLAYER_EMOTES.happy.duration);

    expect(start.scaleX).toBeGreaterThan(start.scaleY);
    expect(start.rotation).toBeLessThan(0);
    expect(settled.scaleX).toBeCloseTo(1);
    expect(settled.scaleY).toBeCloseTo(1);
    expect(settled.rotation).toBe(0);
    expect(ending.y).toBeLessThan(settled.y);
    expect(ending.alpha).toBeLessThan(0.5);
  });

  it('reuses one sticker and switches among prebuilt face variants', () => {
    const view = new PlayerEmoteView();
    const happy = view.getChildByLabel('emote-face-happy');
    const grin = view.getChildByLabel('emote-face-grin');

    expect(view.getChildByLabel('emote-sticker')).toBeDefined();
    expect(view.getChildByLabel('emote-sticker-shadow')).toBeDefined();
    view.show('happy');
    expect(happy?.visible).toBe(true);
    view.show('grin');
    expect(happy?.visible).toBe(false);
    expect(grin?.visible).toBe(true);
    view.reset();
    expect(view.visible).toBe(false);
    expect(grin?.visible).toBe(false);
  });

  it('keeps sticker art stable, normal-rendered, and free of DOM or filters', () => {
    const source = readFileSync(new URL('./PlayerEmote.ts', import.meta.url), 'utf8');
    expect(source).toContain('GraphicsContext');
    expect(source).toContain('PALETTE.cartoonCream');
    expect(source).toContain('PALETTE.cartoonInk');
    expect(source).toContain('PALETTE.cartoonSmoke');
    expect(source).not.toMatch(/\.clear\(\)|\.filters\s*=|document\.|new Sprite/);
  });
});
