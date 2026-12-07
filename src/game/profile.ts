import {
  DEFAULT_CHARACTER_THEME_ID,
  DEFAULT_AVATAR_STYLE,
  sanitizePlayerAppearance,
  type CharacterThemeId,
  type PlayerAppearance,
} from '@hookblast/game-core';

export interface PlayerProfile {
  name: string;
  appearance: PlayerAppearance;
}

export interface ProfileStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const PROFILE_STORAGE_KEY = 'hookblast.profile.v1';

function secureRandomFraction(): number {
  const value = new Uint32Array(1);
  crypto.getRandomValues(value);
  return value[0]! / 0x1_0000_0000;
}

export function generateGuestName(random: () => number = secureRandomFraction): string {
  const sample = random();
  const suffix = Math.min(9_999, Math.max(0, Math.floor(sample * 10_000)));
  return `Guest ${suffix.toString().padStart(4, '0')}`;
}

export function sanitizeProfileName(value: unknown, fallbackName?: string | (() => string)): string {
  if (typeof value === 'string') {
    const trimmed = value.trim().slice(0, 16);
    if (trimmed) return trimmed;
  }
  return typeof fallbackName === 'function' ? fallbackName() : (fallbackName ?? generateGuestName());
}

export function generateAvatarSeed(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
}

export function randomPlayerAppearance(themeId: CharacterThemeId = DEFAULT_CHARACTER_THEME_ID): PlayerAppearance {
  return { avatarStyle: DEFAULT_AVATAR_STYLE, avatarSeed: generateAvatarSeed(), themeId };
}

export function sanitizePlayerProfile(
  value: unknown,
  fallback = randomPlayerAppearance(),
  fallbackName?: string | (() => string),
): PlayerProfile {
  const candidate = value && typeof value === 'object' ? value as Partial<PlayerProfile> : {};
  return {
    name: sanitizeProfileName(candidate.name, fallbackName),
    appearance: sanitizePlayerAppearance(candidate.appearance, fallback),
  };
}

export function loadProfile(
  storage: ProfileStorage = localStorage,
  guestNameFactory: () => string = generateGuestName,
): PlayerProfile {
  const fallback = randomPlayerAppearance();
  try {
    const stored = storage.getItem(PROFILE_STORAGE_KEY);
    const profile = stored
      ? sanitizePlayerProfile(JSON.parse(stored), fallback, guestNameFactory)
      : { name: guestNameFactory(), appearance: fallback };
    return saveProfile(profile, storage, guestNameFactory);
  } catch {
    return saveProfile({ name: guestNameFactory(), appearance: fallback }, storage, guestNameFactory);
  }
}

export function saveProfile(
  profile: PlayerProfile,
  storage: ProfileStorage = localStorage,
  guestNameFactory: () => string = generateGuestName,
): PlayerProfile {
  const fallback = randomPlayerAppearance();
  const sanitized = {
    name: sanitizeProfileName(profile.name, guestNameFactory),
    appearance: sanitizePlayerAppearance(profile.appearance, fallback),
  };
  try {
    storage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Storage can be unavailable in private or restricted browser contexts.
  }
  return sanitized;
}
