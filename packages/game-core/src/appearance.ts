export const AVATAR_STYLE_IDS = ['critters'] as const;
export type AvatarStyleId = typeof AVATAR_STYLE_IDS[number];

export const CHARACTER_THEMES = [
  { id: 'blue', label: 'Blue', primary: 0x419fdd, highlight: 0x8fcaf0, shade: 0x366fbf },
  { id: 'red', label: 'Red', primary: 0xe54341, highlight: 0xf17575, shade: 0xbc2423 },
  { id: 'green', label: 'Green', primary: 0x2cc987, highlight: 0x59f0b0, shade: 0x1aa074 },
  { id: 'yellow', label: 'Yellow', primary: 0xfaba2d, highlight: 0xffd751, shade: 0xe28f2b },
] as const;

export type CharacterTheme = typeof CHARACTER_THEMES[number];
export type CharacterThemeId = CharacterTheme['id'];
export const DEFAULT_CHARACTER_THEME_ID: CharacterThemeId = 'blue';

export function characterThemeFor(themeId: CharacterThemeId): CharacterTheme {
  return CHARACTER_THEMES.find((theme) => theme.id === themeId) ?? CHARACTER_THEMES[0];
}

export function isCharacterThemeId(value: unknown): value is CharacterThemeId {
  return typeof value === 'string' && CHARACTER_THEMES.some((theme) => theme.id === value);
}

export interface PlayerAppearance {
  avatarStyle: AvatarStyleId;
  avatarSeed: string;
  themeId: CharacterThemeId;
}

export const DEFAULT_AVATAR_STYLE: AvatarStyleId = AVATAR_STYLE_IDS[0];
export const MAX_AVATAR_SEED_LENGTH = 64;
export const AVATAR_SEED_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** Keep public/assets/ATTRIBUTION.md in sync when changing these fields. */
export const AVATAR_CREDIT = {
  title: 'Critters',
  creator: 'DiceBear',
  styleUrl: 'https://www.dicebear.com/styles/critters/',
  licenseLabel: 'CC0 1.0',
  licenseUrl: 'https://creativecommons.org/publicdomain/zero/1.0/',
} as const;

export function playerAppearance(
  avatarSeed: string,
  avatarStyle = DEFAULT_AVATAR_STYLE,
  themeId: CharacterThemeId = DEFAULT_CHARACTER_THEME_ID,
): PlayerAppearance {
  return { avatarStyle, avatarSeed, themeId };
}

export function fallbackPlayerAppearance(id: number, name = 'player'): PlayerAppearance {
  const safeName = name.replace(/[^A-Za-z0-9_-]/g, '-').replace(/-+/g, '-').slice(0, 40) || 'player';
  return playerAppearance(`${safeName}-${Math.max(0, Math.floor(id))}`);
}

export function sanitizePlayerAppearance(value: unknown, fallback: PlayerAppearance): PlayerAppearance {
  if (!value || typeof value !== 'object') return { ...fallback };
  const candidate = value as Partial<PlayerAppearance>;
  const avatarStyle = AVATAR_STYLE_IDS.includes(candidate.avatarStyle as AvatarStyleId)
    ? candidate.avatarStyle as AvatarStyleId
    : fallback.avatarStyle;
  const avatarSeed = typeof candidate.avatarSeed === 'string' && AVATAR_SEED_PATTERN.test(candidate.avatarSeed)
    ? candidate.avatarSeed
    : fallback.avatarSeed;
  const themeId = isCharacterThemeId(candidate.themeId) ? candidate.themeId : fallback.themeId;
  return { avatarStyle, avatarSeed, themeId };
}
