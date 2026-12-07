import {
  CHARACTER_THEMES,
  characterThemeFor,
  type CharacterTheme,
  type CharacterThemeId,
} from '@hookblast/game-core';

/** Human preference first, then every remaining theme in stable Kenney order. */
export function localThemeRosterFor(preferredId: CharacterThemeId): CharacterTheme[] {
  const preferred = characterThemeFor(preferredId);
  return [preferred, ...CHARACTER_THEMES.filter((theme) => theme.id !== preferred.id)];
}
