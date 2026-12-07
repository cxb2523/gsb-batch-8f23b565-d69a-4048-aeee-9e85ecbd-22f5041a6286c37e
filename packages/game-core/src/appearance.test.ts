import { describe, expect, it } from 'vitest';
import {
  AVATAR_SEED_PATTERN,
  CHARACTER_THEMES,
  DEFAULT_CHARACTER_THEME_ID,
  DEFAULT_AVATAR_STYLE,
  fallbackPlayerAppearance,
  playerAppearance,
  sanitizePlayerAppearance,
} from './appearance';

describe('player appearance', () => {
  it('accepts only the supported style and safe seed format', () => {
    const fallback = fallbackPlayerAppearance(7, 'Ace');
    expect(sanitizePlayerAppearance(playerAppearance('Face_7-ok'), fallback))
      .toEqual(playerAppearance('Face_7-ok'));
    expect(sanitizePlayerAppearance({ avatarStyle: 'other', avatarSeed: '<script>' }, fallback)).toEqual(fallback);
    expect(sanitizePlayerAppearance({ avatarStyle: DEFAULT_AVATAR_STYLE, avatarSeed: 'ok', themeId: 'neon' }, fallback))
      .toEqual({ avatarStyle: DEFAULT_AVATAR_STYLE, avatarSeed: 'ok', themeId: DEFAULT_CHARACTER_THEME_ID });
    expect(AVATAR_SEED_PATTERN.test('a'.repeat(64))).toBe(true);
    expect(AVATAR_SEED_PATTERN.test('a'.repeat(65))).toBe(false);
  });

  it('creates deterministic safe fallbacks from player identity', () => {
    expect(fallbackPlayerAppearance(3, 'Bot #1')).toEqual({
      avatarStyle: DEFAULT_AVATAR_STYLE,
      avatarSeed: 'Bot-1-3',
      themeId: DEFAULT_CHARACTER_THEME_ID,
    });
  });

  it('defines four unique themes sampled from Kenney blocks', () => {
    expect(CHARACTER_THEMES).toEqual([
      { id: 'blue', label: 'Blue', primary: 0x419fdd, highlight: 0x8fcaf0, shade: 0x366fbf },
      { id: 'red', label: 'Red', primary: 0xe54341, highlight: 0xf17575, shade: 0xbc2423 },
      { id: 'green', label: 'Green', primary: 0x2cc987, highlight: 0x59f0b0, shade: 0x1aa074 },
      { id: 'yellow', label: 'Yellow', primary: 0xfaba2d, highlight: 0xffd751, shade: 0xe28f2b },
    ]);
    expect(new Set(CHARACTER_THEMES.map((theme) => theme.primary)).size).toBe(4);
  });
});
