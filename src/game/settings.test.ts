import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GAME_SETTINGS,
  SETTINGS_STORAGE_KEY,
  clampCameraZoom,
  clampAudioVolume,
  clampHudScale,
  clampMouseSensitivity,
  loadSettings,
  saveSettings,
  type SettingsStorage,
} from './settings';

class MemoryStorage implements SettingsStorage {
  value: string | null = null;
  getItem(): string | null { return this.value; }
  setItem(_key: string, value: string): void { this.value = value; }
}

describe('game settings', () => {
  it('uses defaults when storage is empty or malformed', () => {
    const storage = new MemoryStorage();
    expect(loadSettings(storage)).toEqual(DEFAULT_GAME_SETTINGS);
    expect(loadSettings(storage).cameraShake).toBe(true);
    storage.value = '{broken';
    expect(loadSettings(storage)).toEqual(DEFAULT_GAME_SETTINGS);
  });

  it('loads valid fields and defaults invalid fields', () => {
    const storage = new MemoryStorage();
    storage.value = JSON.stringify({ cameraShake: false, mouseSensitivity: 'fast' });
    expect(loadSettings(storage)).toEqual({ cameraShake: false, cameraZoom: 0.75, speedZoom: true, antiPingPlayers: false, mouseSensitivity: 1, masterVolume: 0.8, sfxVolume: 1, killConfirmationSound: false, hudScale: 1 });
  });

  it('defaults antiPingPlayers to false and accepts explicit true', () => {
    const storage = new MemoryStorage();
    expect(loadSettings(storage).antiPingPlayers).toBe(false);
    storage.value = JSON.stringify({ antiPingPlayers: true });
    expect(loadSettings(storage).antiPingPlayers).toBe(true);
  });

  it('clamps and rounds camera zoom while preserving reasonable view limits', () => {
    expect(clampCameraZoom(0.2)).toBe(0.75);
    expect(clampCameraZoom(0.88)).toBe(0.9);
    expect(clampCameraZoom(2)).toBe(1);
    expect(clampCameraZoom('wide')).toBe(0.75);
  });

  it('clamps and rounds audio volumes', () => {
    expect(clampAudioVolume(-1, 0.8)).toBe(0);
    expect(clampAudioVolume(0.77, 0.8)).toBe(0.75);
    expect(clampAudioVolume(2, 0.8)).toBe(1);
    expect(clampAudioVolume('loud', 0.8)).toBe(0.8);
  });

  it('clamps and rounds mouse sensitivity to slider steps', () => {
    expect(clampMouseSensitivity(0.1)).toBe(0.25);
    expect(clampMouseSensitivity(1.234)).toBe(1.25);
    expect(clampMouseSensitivity(3)).toBe(3);
    expect(clampMouseSensitivity(8)).toBe(4);
  });

  it('clamps HUD scale while defaulting older saved settings', () => {
    expect(clampHudScale(0.2)).toBe(0.75);
    expect(clampHudScale(1.234)).toBe(1.25);
    expect(clampHudScale(2)).toBe(1.5);
    expect(clampHudScale('large')).toBe(1);
  });

  it('persists sanitized settings under versioned key', () => {
    const writes: Array<[string, string]> = [];
    const storage: SettingsStorage = { getItem: () => null, setItem: (key, value) => writes.push([key, value]) };
    const settings = { cameraShake: false, cameraZoom: 0.1, speedZoom: false, antiPingPlayers: false, mouseSensitivity: 8, masterVolume: 2, sfxVolume: -1, killConfirmationSound: false, hudScale: 2 };
    const expected = { cameraShake: false, cameraZoom: 0.75, speedZoom: false, antiPingPlayers: false, mouseSensitivity: 4, masterVolume: 1, sfxVolume: 0, killConfirmationSound: false, hudScale: 1.5 };
    expect(saveSettings(settings, storage)).toEqual(expected);
    expect(writes).toEqual([[SETTINGS_STORAGE_KEY, JSON.stringify(expected)]]);
  });
});
