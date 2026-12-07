import { BaseMenuScreen } from '../MenuScreen';
import { MENU_BOMB_URL, menuIcon } from '../menuAssets';
import { escapeHtml } from '../html';

export interface TitleMenuActions {
  onQuickPlay: () => void;
  onPractice: () => void;
  onPrivateRooms: () => void;
  onCustomize: () => void;
  onSettings: () => void;
}

export interface TitleMenuProps {
  playerName: string;
  error?: string;
}

export class TitleMenu extends BaseMenuScreen {
  constructor(
    private readonly props: TitleMenuProps,
    private readonly actions: TitleMenuActions,
  ) {
    super();
  }

  mount(root: HTMLElement): void {
    const signal = this.beginMount(root);
    root.innerHTML = `
      <section class="panel menu-panel title-panel">
        <div class="version-badge">v0.1.0</div>
        <div class="title-lockup">
          ${menuIcon(MENU_BOMB_URL, 'title-bomb')}
          <h1 class="game-title"><span>HOOK</span><strong>BLAST</strong></h1>
        </div>
        <p class="tagline">Move fast. Hook things. Blast everyone.</p>
        <p class="player-identity">PLAYING AS <strong>${escapeHtml(this.props.playerName)}</strong></p>
        ${this.props.error ? `<p class="menu-error" role="alert">${escapeHtml(this.props.error)}</p>` : ''}
        <div class="menu-actions">
          <button id="quick-play" class="btn-primary" type="button">QUICK PLAY</button>
          <button id="goto-play" class="btn-secondary" type="button">PRACTICE</button>
          <button id="goto-online" class="btn-secondary" type="button">PRIVATE ROOMS</button>
          <button id="goto-customize" class="btn-secondary" type="button">CUSTOMIZE</button>
          <button id="goto-settings" class="btn-ghost" type="button">SETTINGS</button>
        </div>
        <p class="controls-hint"><em>Keyboard + mouse recommended · gamepad is untested</em></p>
        <div class="title-footer-links">
          <a class="creator-link" href="https://github.com/Krixx1337/hookblast" target="_blank" rel="noopener noreferrer" aria-label="Hookblast is open source on GitHub">OPEN SOURCE ON GITHUB <span aria-hidden="true">↗</span></a>
          <a class="creator-link" href="https://github.com/Krixx1337" target="_blank" rel="noopener noreferrer" aria-label="Hookblast made by Krixx1337 — open GitHub profile">MADE BY KRIXX1337 <span aria-hidden="true">↗</span></a>
        </div>
      </section>`;
    this.onClick('#quick-play', this.actions.onQuickPlay, signal);
    this.onClick('#goto-play', this.actions.onPractice, signal);
    this.onClick('#goto-online', this.actions.onPrivateRooms, signal);
    this.onClick('#goto-customize', this.actions.onCustomize, signal);
    this.onClick('#goto-settings', this.actions.onSettings, signal);
  }
}
