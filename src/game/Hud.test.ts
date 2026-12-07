/** @vitest-environment happy-dom */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  Hud,
  MAX_AUTO_HUD_SCALE,
  MIN_AUTO_HUD_SCALE,
  hudScaleForViewport,
  type HudState,
} from './Hud';
import { CHARACTER_THEMES } from '@hookblast/game-core';

const state = (overrides: Partial<HudState> = {}): HudState => ({
  score: 0,
  target: 15,
  streak: 0,
  health: 100,
  playerColor: 0x6cf6ff,
  leaderboard: [],
  gamepadConnected: false,
  pointerLockNotice: '',
  alive: true,
  respawnTimer: 0,
  feed: [],
  qualityLabel: 'GRAPHICS HIGH',
  qualityDetails: 'DPR 2.0 · BLOOM 4 @ 75% · FX 600',
  qualityDowngraded: false,
  pingMs: null,
  ...overrides,
});

describe('Kenney HUD structure', () => {
  it('creates one static outlined HUD tree with existing Kenney icons', () => {
    const hud = new Hud();
    const markup = hud.element.innerHTML;
    expect(hud.element.querySelectorAll('.hud-panel, .hud-vitals-panel')).toHaveLength(2);
    expect(hud.element.querySelectorAll('.hud-vital')).toHaveLength(1);
    expect(hud.element.querySelectorAll('.leaderboard-row')).toHaveLength(5);
    expect(hud.element.querySelectorAll('.feed-item')).toHaveLength(4);
    expect(markup).toContain('heart.png');
    expect(markup).not.toContain('bomb.png');
    expect(markup).toContain('hud-streak-star');
    expect(markup).not.toContain('star.png');

    const scoreNode = hud.element.querySelector('[data-ref="score"]');
    hud.update(state({ score: 4 }));
    hud.update(state({ score: 5 }));
    expect(hud.element.querySelector('[data-ref="score"]')).toBe(scoreNode);
    hud.destroy();
  });

  it('keeps safe-area and compact responsive rules in HUD CSS', () => {
    const css = readFileSync('src/style.css', 'utf8');
    expect(css).toContain('env(safe-area-inset-top)');
    expect(css).toContain('@media (max-width: 800px), (max-height: 600px)');
    expect(css).toContain('.leaderboard-row:nth-child(n + 4)');
    expect(css).toContain('.quality-indicator small, .hud-device { display: none; }');
    expect(css).toContain('@media (prefers-reduced-motion: reduce)');
  });
});

describe('Hud player status', () => {
  it('shows exact health with player, warning, and danger fills', () => {
    const hud = new Hud();
    const health = hud.element.querySelector<HTMLElement>('[data-ref="health"]')!;
    const value = hud.element.querySelector<HTMLElement>('[data-ref="health-value"]')!;
    const fill = hud.element.querySelector<HTMLElement>('[data-ref="health-fill"]')!;

    hud.update(state({ health: 76.4, playerColor: 0x12abef }));
    expect(value.textContent).toBe('76');
    expect(health.dataset.health).toBe('healthy');
    expect(health.style.getPropertyValue('--player-color')).toBe('#12abef');
    expect(fill.style.transform).toBe('scaleX(0.764)');

    hud.update(state({ health: 49 }));
    expect(health.dataset.health).toBe('warning');
    hud.update(state({ health: 49, playerColor: CHARACTER_THEMES[3].primary }));
    expect(health.style.getPropertyValue('--health-color')).toBe('#f07a4e');
    hud.update(state({ health: 24 }));
    expect(health.dataset.health).toBe('danger');
    hud.destroy();
  });

  it('only shows meaningful streaks', () => {
    const hud = new Hud();
    const streak = hud.element.querySelector<HTMLElement>('[data-ref="streak"]')!;

    hud.update(state({ streak: 1 }));
    expect(streak.hidden).toBe(true);

    hud.update(state({ streak: 3 }));
    expect(streak.hidden).toBe(false);
    expect(streak.textContent).toContain('×3');
    expect(streak.dataset.tier).toBe('1');
    expect(streak.style.getPropertyValue('--streak-color')).toBe('#8fcaf0');
    const star = streak.querySelector('.hud-streak-star');
    hud.update(state({ streak: 10 }));
    expect(streak.dataset.tier).toBe('3');
    expect(streak.style.getPropertyValue('--streak-color')).toBe('#ffd751');
    expect(streak.querySelector('.hud-streak-star')).toBe(star);
    hud.destroy();
  });
});

describe('Hud match information', () => {
  it('updates score, target, leaderboard ownership, feed, and respawn without rebuilding nodes', () => {
    const hud = new Hud();
    const firstFeed = hud.element.querySelector<HTMLElement>('.feed-item')!;
    const firstRow = hud.element.querySelector<HTMLElement>('.leaderboard-row')!;
    hud.update(state({
      score: 8,
      target: 20,
      alive: false,
      respawnTimer: 1.26,
      pointerLockNotice: 'ABSOLUTE AIM ACTIVE',
      leaderboard: [{ name: 'YOU', kills: 8, color: 0x6cf6ff, isSelf: true }],
      feed: [{ text: 'YOU blasted BOT', expires: 10 }],
    }));

    expect(hud.element.querySelector('[data-ref="score"]')?.textContent).toBe('8');
    expect(hud.element.querySelector('[data-ref="target"]')?.textContent).toBe('20');
    expect(firstRow.classList.contains('self')).toBe(true);
    expect(firstRow.style.getPropertyValue('--player-color')).toBe('');
    expect(firstRow.querySelector<HTMLElement>('.leaderboard-color')?.style.getPropertyValue('--player-color')).toBe('#6cf6ff');
    expect(firstFeed.textContent).toBe('YOU blasted BOT');
    expect(hud.element.querySelector('[data-ref="respawn-timer"]')?.textContent).toBe('1.3');
    expect((hud.element.querySelector('[data-ref="notice"]') as HTMLElement).hidden).toBe(false);

    hud.update(state());
    expect(hud.element.querySelector('.feed-item')).toBe(firstFeed);
    expect(hud.element.querySelector('.leaderboard-row')).toBe(firstRow);
    hud.destroy();
  });
});

describe('Hud diagnostics', () => {
  it('stays hidden offline and grades online RTT', () => {
    const hud = new Hud();
    const indicator = hud.element.querySelector<HTMLElement>('[data-ref="ping"]')!;
    hud.update(state());
    expect(indicator.hidden).toBe(true);
    hud.update(state({ pingMs: 42.4 }));
    expect(indicator.textContent).toBe('PING 42 MS');
    expect(indicator.dataset.quality).toBe('good');
    hud.update(state({ pingMs: 85 }));
    expect(indicator.dataset.quality).toBe('warning');
    hud.update(state({ pingMs: 145 }));
    expect(indicator.dataset.quality).toBe('poor');
    hud.destroy();
  });

  it('clearly marks automatic graphics downgrade', () => {
    const hud = new Hud();
    hud.update(state({ qualityLabel: 'GRAPHICS BALANCED · AUTO DOWNGRADE', qualityDowngraded: true }));
    const indicator = hud.element.querySelector<HTMLElement>('[data-ref="quality"]')!;
    expect(indicator.textContent).toContain('AUTO DOWNGRADE');
    expect(indicator.dataset.tier).toBe('downgraded');
    hud.destroy();
  });
});

describe('HUD scaling', () => {
  it('clamps automatic scaling and multiplies user preference', () => {
    expect(hudScaleForViewport(320, 240, 1)).toBe(MIN_AUTO_HUD_SCALE);
    expect(hudScaleForViewport(3840, 2160, 1)).toBe(MAX_AUTO_HUD_SCALE);
    expect(hudScaleForViewport(1280, 720, 1.5)).toBe(1.5);
    expect(hudScaleForViewport(1280, 720, 0.75)).toBe(0.75);
    expect(hudScaleForViewport(1280, 720, 5)).toBe(1.5);
    expect(hudScaleForViewport(1280, 720, -1)).toBe(0.75);
  });

  it('applies scale live without rebuilding HUD', () => {
    const hud = new Hud();
    const score = hud.element.querySelector('.hud-score');
    hud.setScale(1.25);
    expect(Number(hud.element.style.getPropertyValue('--hud-scale'))).toBeGreaterThan(0);
    expect(hud.element.querySelector('.hud-score')).toBe(score);
    hud.destroy();
  });
});
