import { describe, expect, it } from 'vitest';
import { CHARACTER_THEMES, PHYSICS_TUNING, PLAYER_COLORS } from '@hookblast/game-core';
import { mixColor } from './colorMath';
import {
  grenadeColorsFor,
  healthColorFor,
  hookColorFor,
  jumpFeetColorFor,
  rememberOwnerColor,
  themeEffectPaletteFor,
} from './equipmentColors';
import { PALETTE } from './palette';

describe('equipment colors', () => {
  it('mixes RGB channels and clamps blend amount', () => {
    expect(mixColor(0x000000, 0xffffff, 0.5)).toBe(0x808080);
    expect(mixColor(0x123456, 0xffffff, -1)).toBe(0x123456);
    expect(mixColor(0x123456, 0xffffff, 2)).toBe(0xffffff);
  });

  it.each(CHARACTER_THEMES)('uses exact $id theme colors across hook states', (theme) => {
    expect(themeEffectPaletteFor(theme.primary)).toBe(theme);
    expect(hookColorFor(theme.primary, 'flying')).toBe(theme.primary);
    expect(hookColorFor(theme.primary, 'attached')).toBe(theme.highlight);
    expect(hookColorFor(theme.primary, 'retracting')).toBe(theme.shade);
  });

  it('uses shared warm fallback palette for unresolved owners', () => {
    expect(themeEffectPaletteFor(undefined)).toEqual({
      primary: PALETTE.cartoonOrange,
      highlight: PALETTE.cartoonYellow,
      shade: PALETTE.explosionFill,
    });
    expect(themeEffectPaletteFor(0x123456)).toBe(themeEffectPaletteFor(undefined));
  });

  it('darkens feet only after all air jumps are spent', () => {
    const playerColor = PLAYER_COLORS[0];
    expect(jumpFeetColorFor(playerColor, 0, PHYSICS_TUNING.allowedAirJumps)).toBe(playerColor);
    expect(jumpFeetColorFor(playerColor, PHYSICS_TUNING.allowedAirJumps, PHYSICS_TUNING.allowedAirJumps))
      .toBe(mixColor(playerColor, PALETTE.ink, 0.58));
  });

  it('keeps warning visible for yellow theme', () => {
    expect(healthColorFor(CHARACTER_THEMES[0].primary, 49)).toBe(PALETTE.cartoonYellow);
    expect(healthColorFor(CHARACTER_THEMES[3].primary, 49)).toBe(PALETTE.cartoonOrange);
    expect(healthColorFor(CHARACTER_THEMES[3].primary, 24)).toBe(PALETTE.cartoonDanger);
  });

  it('uses owner color for the grenade badge', () => {
    const ownerColor = PLAYER_COLORS[1];
    expect(grenadeColorsFor(ownerColor, false)).toEqual({
      accent: ownerColor,
      marker: PALETTE.ink,
    });
    expect(grenadeColorsFor(ownerColor, true).marker).toBe(PALETTE.selfMarker);
  });

  it('retains disconnected owner color and falls back when never resolved', () => {
    const ownerColor = PLAYER_COLORS[2];
    expect(rememberOwnerColor(ownerColor, undefined)).toBe(ownerColor);
    expect(rememberOwnerColor(ownerColor, PLAYER_COLORS[3])).toBe(PLAYER_COLORS[3]);
    expect(grenadeColorsFor(rememberOwnerColor(undefined, undefined), false)).toEqual({
      accent: PALETTE.cartoonOrange,
      marker: PALETTE.ink,
    });
  });
});
