import type { GameSettings } from '../../settings';
import { BaseMenuScreen } from '../MenuScreen';
import { bindGameplaySettings, gameplaySettingsMarkup } from '../GameplaySettingsForm';

export interface SettingsMenuActions {
  onBack: () => void;
  onSettingsChanged: (settings: GameSettings) => void;
}

export class SettingsMenu extends BaseMenuScreen {
  constructor(
    private readonly settings: GameSettings,
    private readonly actions: SettingsMenuActions,
  ) {
    super();
  }

  mount(root: HTMLElement): void {
    const signal = this.beginMount(root);
    root.innerHTML = `
      <section class="panel menu-panel settings-panel">
        <div class="eyebrow">OPTIONS</div>
        <h2 class="menu-heading">SETTINGS</h2>
        <p class="tagline">Tune feel and volume.</p>
        ${gameplaySettingsMarkup(this.settings)}
        <div class="menu-actions">
          <button id="back-menu" class="btn-ghost" type="button">BACK</button>
        </div>
        <div class="controls-hint settings-controls">
          <em>Keyboard + mouse recommended · gamepad is untested</em>
          <div class="controls-grid"><span><b>MOVE</b>A/D</span><span><b>JUMP</b>Space</span><span><b>AIM</b>Mouse</span><span><b>HOOK</b>RMB</span><span><b>BLAST</b>LMB</span></div>
        </div>
      </section>`;
    bindGameplaySettings(root, this.settings, this.actions.onSettingsChanged, signal);
    this.onClick('#back-menu', this.actions.onBack, signal);
  }
}
