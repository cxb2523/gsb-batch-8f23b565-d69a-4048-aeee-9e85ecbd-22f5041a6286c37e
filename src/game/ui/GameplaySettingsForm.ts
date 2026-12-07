import {
  AUDIO_VOLUME_STEP,
  CAMERA_ZOOM_STEP,
  HUD_SCALE_STEP,
  MAX_CAMERA_ZOOM,
  MAX_HUD_SCALE,
  MAX_MOUSE_SENSITIVITY,
  MIN_CAMERA_ZOOM,
  MIN_HUD_SCALE,
  MIN_MOUSE_SENSITIVITY,
  MOUSE_SENSITIVITY_STEP,
  saveSettings,
  type GameSettings,
} from '../settings';

export function gameplaySettingsMarkup(settings: GameSettings): string {
  return `
      <div class="settings-groups">
        <section class="settings-group">
          <h3 class="settings-group-title">GAMEPLAY</h3>
          <div class="settings-group-body">
            <label class="field-label toggle-setting">CAMERA SHAKE <input id="camera-shake" type="checkbox" class="setting-toggle" ${settings.cameraShake ? 'checked' : ''}></label>
            <label class="field-label toggle-setting">SPEED ZOOM <input id="speed-zoom" type="checkbox" class="setting-toggle" ${settings.speedZoom ? 'checked' : ''}></label>
            <label class="field-label toggle-setting">ANTI-PING PLAYERS <input id="anti-ping-players" type="checkbox" class="setting-toggle" ${settings.antiPingPlayers ? 'checked' : ''}></label>
            <label class="field-label">CAMERA ZOOM
              <div class="range-setting"><input id="camera-zoom" type="range" class="setting-range" min="${MIN_CAMERA_ZOOM}" max="${MAX_CAMERA_ZOOM}" step="${CAMERA_ZOOM_STEP}" value="${settings.cameraZoom}"><output id="camera-zoom-value" class="setting-output">${Math.round(settings.cameraZoom * 100)}%</output></div>
            </label>
            <label class="field-label">HUD SCALE
              <div class="range-setting"><input id="hud-scale" type="range" class="setting-range" min="${MIN_HUD_SCALE}" max="${MAX_HUD_SCALE}" step="${HUD_SCALE_STEP}" value="${settings.hudScale}"><output id="hud-scale-value" class="setting-output">${Math.round(settings.hudScale * 100)}%</output></div>
            </label>
            <label class="field-label">MOUSE SENSITIVITY
              <div class="range-setting"><input id="mouse-sensitivity" type="range" class="setting-range" min="${MIN_MOUSE_SENSITIVITY}" max="${MAX_MOUSE_SENSITIVITY}" step="${MOUSE_SENSITIVITY_STEP}" value="${settings.mouseSensitivity}"><output id="sensitivity-value" class="setting-output">${settings.mouseSensitivity.toFixed(2)}</output></div>
            </label>
          </div>
        </section>
        <section class="settings-group">
          <h3 class="settings-group-title">AUDIO</h3>
          <div class="settings-group-body">
            <label class="field-label">MASTER VOLUME
              <div class="range-setting"><input id="master-volume" type="range" class="setting-range" min="0" max="1" step="${AUDIO_VOLUME_STEP}" value="${settings.masterVolume}"><output id="master-volume-value" class="setting-output">${Math.round(settings.masterVolume * 100)}%</output></div>
            </label>
            <label class="field-label">SFX VOLUME
              <div class="range-setting"><input id="sfx-volume" type="range" class="setting-range" min="0" max="1" step="${AUDIO_VOLUME_STEP}" value="${settings.sfxVolume}"><output id="sfx-volume-value" class="setting-output">${Math.round(settings.sfxVolume * 100)}%</output></div>
            </label>
            <label class="field-label toggle-setting">KILL CONFIRM SOUND <input id="kill-confirmation-sound" type="checkbox" class="setting-toggle" ${settings.killConfirmationSound ? 'checked' : ''}></label>
          </div>
        </section>
      </div>`;
}

export function bindGameplaySettings(
  root: HTMLElement,
  settings: GameSettings,
  onSettingsChanged: (settings: GameSettings) => void,
  signal: AbortSignal,
): void {
  let current = { ...settings };
  const emit = (next: GameSettings): void => {
    current = saveSettings(next);
    onSettingsChanged(current);
  };

  const shake = root.querySelector('#camera-shake') as HTMLInputElement | null;
  const speedZoom = root.querySelector('#speed-zoom') as HTMLInputElement | null;
  const antiPingPlayers = root.querySelector('#anti-ping-players') as HTMLInputElement | null;
  const cameraZoom = root.querySelector('#camera-zoom') as HTMLInputElement | null;
  const cameraZoomOutput = root.querySelector('#camera-zoom-value') as HTMLOutputElement | null;
  const hudScale = root.querySelector('#hud-scale') as HTMLInputElement | null;
  const hudScaleOutput = root.querySelector('#hud-scale-value') as HTMLOutputElement | null;
  const sensitivity = root.querySelector('#mouse-sensitivity') as HTMLInputElement | null;
  const output = root.querySelector('#sensitivity-value') as HTMLOutputElement | null;
  const masterVolume = root.querySelector('#master-volume') as HTMLInputElement | null;
  const masterOutput = root.querySelector('#master-volume-value') as HTMLOutputElement | null;
  const sfxVolume = root.querySelector('#sfx-volume') as HTMLInputElement | null;
  const sfxOutput = root.querySelector('#sfx-volume-value') as HTMLOutputElement | null;
  const killConfirmationSound = root.querySelector('#kill-confirmation-sound') as HTMLInputElement | null;

  shake?.addEventListener('change', () => {
    emit({ ...current, cameraShake: shake.checked });
  }, { signal });
  speedZoom?.addEventListener('change', () => {
    emit({ ...current, speedZoom: speedZoom.checked });
  }, { signal });
  antiPingPlayers?.addEventListener('change', () => {
    emit({ ...current, antiPingPlayers: antiPingPlayers.checked });
  }, { signal });
  cameraZoom?.addEventListener('input', () => {
    const next = { ...current, cameraZoom: Number(cameraZoom.value) };
    emit(next);
    if (cameraZoomOutput) cameraZoomOutput.value = `${Math.round(next.cameraZoom * 100)}%`;
  }, { signal });
  sensitivity?.addEventListener('input', () => {
    const next = { ...current, mouseSensitivity: Number(sensitivity.value) };
    emit(next);
    if (output) output.value = next.mouseSensitivity.toFixed(2);
  }, { signal });
  masterVolume?.addEventListener('input', () => {
    const next = { ...current, masterVolume: Number(masterVolume.value) };
    emit(next);
    if (masterOutput) masterOutput.value = `${Math.round(next.masterVolume * 100)}%`;
  }, { signal });
  sfxVolume?.addEventListener('input', () => {
    const next = { ...current, sfxVolume: Number(sfxVolume.value) };
    emit(next);
    if (sfxOutput) sfxOutput.value = `${Math.round(next.sfxVolume * 100)}%`;
  }, { signal });
  hudScale?.addEventListener('input', () => {
    const next = { ...current, hudScale: Number(hudScale.value) };
    emit(next);
    if (hudScaleOutput) hudScaleOutput.value = `${Math.round(next.hudScale * 100)}%`;
  }, { signal });
  killConfirmationSound?.addEventListener('change', () => {
    emit({ ...current, killConfirmationSound: killConfirmationSound.checked });
  }, { signal });
}
