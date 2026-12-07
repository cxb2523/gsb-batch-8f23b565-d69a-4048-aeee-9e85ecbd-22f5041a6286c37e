import { describe, expect, it } from 'vitest';
import { CHARACTER_THEMES } from '@hookblast/game-core';
import { localThemeRosterFor } from './playerThemes';

describe('local character themes', () => {
  it.each(CHARACTER_THEMES)('puts selected $id theme on human and gives bots remaining unique themes', (theme) => {
    const roster = localThemeRosterFor(theme.id);
    expect(roster[0]).toBe(theme);
    expect(roster).toHaveLength(4);
    expect(new Set(roster.map((entry) => entry.id)).size).toBe(4);
  });
});
