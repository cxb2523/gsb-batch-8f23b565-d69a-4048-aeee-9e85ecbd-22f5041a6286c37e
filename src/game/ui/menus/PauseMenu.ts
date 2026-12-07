import type { GameSettings } from '../../settings';
import { BaseMenuScreen } from '../MenuScreen';
import { bindGameplaySettings, gameplaySettingsMarkup } from '../GameplaySettingsForm';

export interface PauseMenuProps {
  online: boolean;
  settings: GameSettings;
}

export interface PauseMenuActions {
  onResume: () => void;
  onLeaveOrMenu: () => void;
  onSettingsChanged: (settings: GameSettings) => void;
}

export class PauseMenu extends BaseMenuScreen {
  constructor(
    private readonly props: PauseMenuProps,
    private readonly actions: PauseMenuActions,
  ) {
    super();
  }

  mount(root: HTMLElement): void {
    const signal = this.beginMount(root);
    const online = this.props.online;
    root.innerHTML = `
      <section class="panel pause-panel">
        <div class="eyebrow">${online ? 'ONLINE' : 'MATCH PAUSED'}</div>
        <h2 class="menu-heading pause-heading">${online ? 'SETTINGS' : 'PAUSED'}</h2>
        ${online ? '<p class="mode-note compact-note">Match keeps running while this menu is open.</p>' : ''}
        ${gameplaySettingsMarkup(this.props.settings)}
        <div class="menu-actions menu-actions-row">
          <button id="resume" class="btn-primary" type="button">RESUME</button>
          <button id="${online ? 'leave-room' : 'menu'}" class="btn-secondary" type="button">${online ? 'LEAVE ROOM' : 'MAIN MENU'}</button>
        </div>
        <div class="controls-hint"><em>Esc or A to resume</em></div>
      </section>`;
    bindGameplaySettings(root, this.props.settings, this.actions.onSettingsChanged, signal);
    const resumeBtn = root.querySelector('#resume') as HTMLButtonElement | null;
    resumeBtn?.addEventListener('click', this.actions.onResume, { signal });
    resumeBtn?.focus();
    this.onClick(online ? '#leave-room' : '#menu', this.actions.onLeaveOrMenu, signal);
  }
}
