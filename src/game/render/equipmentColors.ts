import { CHARACTER_THEMES } from '@hookblast/game-core';
import { mixColor } from './colorMath';
import { PALETTE } from './palette';

export type ActiveHookPhase = 'flying' | 'attached' | 'retracting';

export interface GrenadeColors {
  accent: number;
  marker: number;
}

export interface ThemeEffectPalette {
  readonly primary: number;
  readonly highlight: number;
  readonly shade: number;
}

const FALLBACK_EFFECT_PALETTE: ThemeEffectPalette = Object.freeze({
  primary: PALETTE.cartoonOrange,
  highlight: PALETTE.cartoonYellow,
  shade: PALETTE.explosionFill,
});

/** Returns shared palette records only; safe for render hot paths. */
export function themeEffectPaletteFor(playerColor: number | undefined): ThemeEffectPalette {
  for (let i = 0; i < CHARACTER_THEMES.length; i += 1) {
    const theme = CHARACTER_THEMES[i]!;
    if (theme.primary === playerColor) return theme;
  }
  return FALLBACK_EFFECT_PALETTE;
}

export function hookColorFor(playerColor: number, phase: ActiveHookPhase): number {
  const palette = themeEffectPaletteFor(playerColor);
  if (phase === 'attached') return palette.highlight;
  if (phase === 'retracting') return palette.shade;
  return palette.primary;
}

export function jumpFeetColorFor(playerColor: number, airJumpsUsed: number, allowedAirJumps: number): number {
  const airJumpSpent = allowedAirJumps > 0 && airJumpsUsed >= allowedAirJumps;
  return airJumpSpent ? mixColor(playerColor, PALETTE.ink, 0.58) : playerColor;
}

export function grenadeColorsFor(ownerColor: number | undefined, isOwn: boolean): GrenadeColors {
  return {
    accent: ownerColor ?? PALETTE.cartoonOrange,
    marker: isOwn ? PALETTE.selfMarker : PALETTE.ink,
  };
}

export function healthColorFor(playerColor: number, health: number): number {
  if (health < 25) return PALETTE.cartoonDanger;
  if (health < 50) {
    return playerColor === CHARACTER_THEMES[3].primary ? PALETTE.cartoonOrange : PALETTE.cartoonYellow;
  }
  return playerColor;
}

export function rememberOwnerColor(cached: number | undefined, current: number | undefined): number | undefined {
  return current ?? cached;
}
