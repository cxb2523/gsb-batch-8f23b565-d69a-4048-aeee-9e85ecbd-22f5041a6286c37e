export interface GameSettings {
  cameraShake: boolean;
  cameraZoom: number;
  speedZoom: boolean;
  antiPingPlayers: boolean;
  mouseSensitivity: number;
  masterVolume: number;
  sfxVolume: number;
  killConfirmationSound: boolean;
  hudScale: number;
}

export interface SettingsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const SETTINGS_STORAGE_KEY = 'hookblast.settings.v1';
export const MIN_MOUSE_SENSITIVITY = 0.25;
export const MAX_MOUSE_SENSITIVITY = 4;
export const MOUSE_SENSITIVITY_STEP = 0.05;
export const MIN_CAMERA_ZOOM = 0.75;
export const MAX_CAMERA_ZOOM = 1;
export const CAMERA_ZOOM_STEP = 0.05;
export const AUDIO_VOLUME_STEP = 0.05;
export const MIN_HUD_SCALE = 0.75;
export const MAX_HUD_SCALE = 1.5;
export const HUD_SCALE_STEP = 0.05;
export const DEFAULT_GAME_SETTINGS: GameSettings = {
  cameraShake: true,
  cameraZoom: MIN_CAMERA_ZOOM,
  speedZoom: true,
  antiPingPlayers: false,
  mouseSensitivity: 1,
  masterVolume: 0.8,
  sfxVolume: 1,
  killConfirmationSound: false,
  hudScale: 1,
};

export function clampCameraZoom(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_GAME_SETTINGS.cameraZoom;
  const clamped = Math.min(MAX_CAMERA_ZOOM, Math.max(MIN_CAMERA_ZOOM, value));
  return Number((Math.round(clamped / CAMERA_ZOOM_STEP) * CAMERA_ZOOM_STEP).toFixed(2));
}

export function clampMouseSensitivity(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_GAME_SETTINGS.mouseSensitivity;
  const clamped = Math.min(MAX_MOUSE_SENSITIVITY, Math.max(MIN_MOUSE_SENSITIVITY, value));
  return Number((Math.round(clamped / MOUSE_SENSITIVITY_STEP) * MOUSE_SENSITIVITY_STEP).toFixed(2));
}

export function clampAudioVolume(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const clamped = Math.min(1, Math.max(0, value));
  return Number((Math.round(clamped / AUDIO_VOLUME_STEP) * AUDIO_VOLUME_STEP).toFixed(2));
}

export function clampHudScale(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_GAME_SETTINGS.hudScale;
  const clamped = Math.min(MAX_HUD_SCALE, Math.max(MIN_HUD_SCALE, value));
  return Number((Math.round(clamped / HUD_SCALE_STEP) * HUD_SCALE_STEP).toFixed(2));
}

export function sanitizeGameSettings(value: unknown): GameSettings {
  const candidate = value && typeof value === 'object' ? value as Partial<GameSettings> : {};
  return {
    cameraShake: typeof candidate.cameraShake === 'boolean' ? candidate.cameraShake : DEFAULT_GAME_SETTINGS.cameraShake,
    cameraZoom: clampCameraZoom(candidate.cameraZoom),
    speedZoom: typeof candidate.speedZoom === 'boolean' ? candidate.speedZoom : DEFAULT_GAME_SETTINGS.speedZoom,
    antiPingPlayers: typeof candidate.antiPingPlayers === 'boolean'
      ? candidate.antiPingPlayers
      : DEFAULT_GAME_SETTINGS.antiPingPlayers,
    mouseSensitivity: clampMouseSensitivity(candidate.mouseSensitivity),
    masterVolume: clampAudioVolume(candidate.masterVolume, DEFAULT_GAME_SETTINGS.masterVolume),
    sfxVolume: clampAudioVolume(candidate.sfxVolume, DEFAULT_GAME_SETTINGS.sfxVolume),
    killConfirmationSound: typeof candidate.killConfirmationSound === 'boolean'
      ? candidate.killConfirmationSound
      : DEFAULT_GAME_SETTINGS.killConfirmationSound,
    hudScale: clampHudScale(candidate.hudScale),
  };
}

export function loadSettings(storage: SettingsStorage = localStorage): GameSettings {
  try {
    const stored = storage.getItem(SETTINGS_STORAGE_KEY);
    return stored ? sanitizeGameSettings(JSON.parse(stored)) : { ...DEFAULT_GAME_SETTINGS };
  } catch {
    return { ...DEFAULT_GAME_SETTINGS };
  }
}

export function saveSettings(settings: GameSettings, storage: SettingsStorage = localStorage): GameSettings {
  const sanitized = sanitizeGameSettings(settings);
  try {
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Storage can be unavailable in private or restricted browser contexts.
  }
  return sanitized;
}
