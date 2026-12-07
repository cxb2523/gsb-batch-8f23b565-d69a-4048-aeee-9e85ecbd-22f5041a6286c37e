import {
  AVATAR_CREDIT,
  CHARACTER_THEMES,
  type CharacterThemeId,
  type PlayerAppearance,
} from '@hookblast/game-core';
import { createAvatarDataUri } from '../../avatar';
import { BaseMenuScreen } from '../MenuScreen';
import { escapeHtml } from '../html';

export interface CustomizeMenuActions {
  onNameChange: (name: string) => string;
  onRandomize: () => PlayerAppearance;
  onThemeChange: (themeId: CharacterThemeId) => PlayerAppearance;
  onBack: () => void;
}

function cssHex(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

export class CustomizeMenu extends BaseMenuScreen {
  private appearance: PlayerAppearance;

  constructor(
    private playerName: string,
    appearance: PlayerAppearance,
    private readonly actions: CustomizeMenuActions,
  ) {
    super();
    this.appearance = appearance;
  }

  mount(root: HTMLElement): void {
    const signal = this.beginMount(root);
    root.innerHTML = `
      <section class="panel menu-panel customize-panel">
        <div class="eyebrow">PLAYER</div>
        <h2 class="menu-heading">CUSTOMIZE</h2>
        <p class="tagline">One face. Two feet. Maximum blast.</p>
        <label class="field-label customize-name">NAME
          <input id="customize-player-name" class="field-select" maxlength="16" value="${escapeHtml(this.playerName)}" autocomplete="nickname">
        </label>
        <div class="avatar-preview-wrap" style="--avatar-theme:${cssHex(CHARACTER_THEMES.find((theme) => theme.id === this.appearance.themeId)?.primary ?? CHARACTER_THEMES[0]!.primary)}"><img id="avatar-preview" class="avatar-preview" alt="Your current character face"></div>
        <div class="character-theme-picker" role="group" aria-label="Character color">
          ${CHARACTER_THEMES.map((theme) => `
            <button class="character-theme-swatch" type="button" data-theme-id="${theme.id}"
              aria-label="${theme.label}" aria-pressed="false"
              style="--theme-primary:${cssHex(theme.primary)};--theme-highlight:${cssHex(theme.highlight)}"></button>`).join('')}
        </div>
        <div class="menu-actions">
          <button id="randomize-avatar" class="btn-primary" type="button">RANDOMIZE</button>
          <button id="back-menu" class="btn-ghost" type="button">BACK</button>
        </div>
        <p class="avatar-credit">Avatar art: <a href="${AVATAR_CREDIT.styleUrl}" target="_blank" rel="noopener noreferrer">${AVATAR_CREDIT.title} by ${AVATAR_CREDIT.creator}, via DiceBear</a> — <a href="${AVATAR_CREDIT.licenseUrl}" target="_blank" rel="noopener noreferrer">${AVATAR_CREDIT.licenseLabel}</a></p>
      </section>`;
    this.refreshPreview();
    this.refreshThemeSelection();
    this.root?.querySelectorAll<HTMLButtonElement>('.character-theme-swatch').forEach((button) => {
      button.addEventListener('click', () => {
        this.appearance = this.actions.onThemeChange(button.dataset.themeId as CharacterThemeId);
        this.refreshPreview();
        this.refreshThemeSelection();
      }, { signal });
    });
    this.onClick('#randomize-avatar', () => {
      this.appearance = this.actions.onRandomize();
      this.refreshPreview();
    }, signal);
    const nameInput = this.root!.querySelector<HTMLInputElement>('#customize-player-name')!;
    nameInput.addEventListener('change', () => this.saveName(), { signal });
    nameInput.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      this.saveName();
    }, { signal });
    this.onClick('#back-menu', () => {
      this.saveName();
      this.actions.onBack();
    }, signal);
  }

  private refreshPreview(): void {
    const preview = this.root?.querySelector('#avatar-preview') as HTMLImageElement | null;
    if (preview) preview.src = createAvatarDataUri(this.appearance);
  }

  private saveName(): void {
    const input = this.root?.querySelector<HTMLInputElement>('#customize-player-name');
    if (!input) return;
    this.playerName = this.actions.onNameChange(input.value);
    input.value = this.playerName;
  }

  private refreshThemeSelection(): void {
    this.root?.querySelectorAll<HTMLButtonElement>('.character-theme-swatch').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.themeId === this.appearance.themeId));
    });
    const previewWrap = this.root?.querySelector<HTMLElement>('.avatar-preview-wrap');
    const theme = CHARACTER_THEMES.find((entry) => entry.id === this.appearance.themeId) ?? CHARACTER_THEMES[0]!;
    previewWrap?.style.setProperty('--avatar-theme', cssHex(theme.primary));
  }
}
