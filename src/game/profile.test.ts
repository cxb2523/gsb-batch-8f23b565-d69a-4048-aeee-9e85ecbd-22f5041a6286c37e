/** @vitest-environment happy-dom */
import { describe, expect, it, vi } from 'vitest';
import {
  AVATAR_SEED_PATTERN,
  DEFAULT_AVATAR_STYLE,
  DEFAULT_CHARACTER_THEME_ID,
  playerAppearance,
} from '@hookblast/game-core';
import {
  PROFILE_STORAGE_KEY,
  generateAvatarSeed,
  generateGuestName,
  loadProfile,
  sanitizeProfileName,
  saveProfile,
  type ProfileStorage,
} from './profile';

function memoryStorage(initial: string | null = null): ProfileStorage & { value: string | null } {
  return {
    value: initial,
    getItem() { return this.value; },
    setItem(_key, value) { this.value = value; },
  };
}

describe('player profile', () => {
  it('generates deterministic four-digit guest names', () => {
    expect(generateGuestName(() => 0)).toBe('Guest 0000');
    expect(generateGuestName(() => 0.0042)).toBe('Guest 0042');
    expect(generateGuestName(() => 0.99999)).toBe('Guest 9999');
  });

  it('generates valid random seeds', () => {
    const first = generateAvatarSeed();
    const second = generateAvatarSeed();
    expect(AVATAR_SEED_PATTERN.test(first)).toBe(true);
    expect(second).not.toBe(first);
  });

  it('loads and saves appearance separately from settings', () => {
    const storage = memoryStorage();
    const saved = saveProfile({ name: 'ACE', appearance: playerAppearance('saved_Face-1') }, storage);
    expect(saved.name).toBe('ACE');
    expect(saved.appearance.avatarSeed).toBe('saved_Face-1');
    expect(JSON.parse(storage.value!).appearance).toEqual(saved.appearance);
    expect(PROFILE_STORAGE_KEY).toBe('hookblast.profile.v1');
  });

  it('recovers corrupt and invalid stored data with safe random appearance', () => {
    for (const raw of ['{broken', JSON.stringify({ appearance: { avatarStyle: 'bad', avatarSeed: 'not valid!' } })]) {
      const storage = memoryStorage(raw);
      const loaded = loadProfile(storage);
      expect(loaded.appearance.avatarStyle).toBe(DEFAULT_AVATAR_STYLE);
      expect(AVATAR_SEED_PATTERN.test(loaded.appearance.avatarSeed)).toBe(true);
      expect(JSON.parse(storage.value!).appearance).toEqual(loaded.appearance);
    }
  });

  it('sanitizes persisted display names', () => {
    const storage = memoryStorage();
    expect(saveProfile({ name: '  A VERY LONG PLAYER NAME  ', appearance: playerAppearance('face') }, storage).name)
      .toBe('A VERY LONG PLAY');
    expect(saveProfile(
      { name: '   ', appearance: playerAppearance('face') },
      storage,
      () => 'Guest 0042',
    ).name).toBe('Guest 0042');
    expect(sanitizeProfileName('  Ace  ')).toBe('Ace');
  });

  it('fills a missing name without replacing appearance', () => {
    const storage = memoryStorage(JSON.stringify({
      appearance: { avatarStyle: DEFAULT_AVATAR_STYLE, avatarSeed: 'saved-face' },
    }));
    const loaded = loadProfile(storage, () => 'Guest 0042');
    expect(loaded.appearance).toEqual({
      avatarStyle: DEFAULT_AVATAR_STYLE,
      avatarSeed: 'saved-face',
      themeId: DEFAULT_CHARACTER_THEME_ID,
    });
    expect(loaded.name).toBe('Guest 0042');
  });

  it('persists generated guest name across reloads', () => {
    const storage = memoryStorage(JSON.stringify({
      appearance: { avatarStyle: DEFAULT_AVATAR_STYLE, avatarSeed: 'legacy-face' },
    }));
    const guestNameFactory = vi.fn(() => 'Guest 0042');
    expect(loadProfile(storage, guestNameFactory).name).toBe('Guest 0042');
    expect(loadProfile(storage, guestNameFactory).name).toBe('Guest 0042');
    expect(guestNameFactory).toHaveBeenCalledOnce();
    expect(PROFILE_STORAGE_KEY).toBe('hookblast.profile.v1');
  });
});
