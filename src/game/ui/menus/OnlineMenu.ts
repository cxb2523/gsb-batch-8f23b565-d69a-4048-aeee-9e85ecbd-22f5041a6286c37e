import { BaseMenuScreen } from '../MenuScreen';
import { escapeHtml } from '../html';
import { MENU_LOCK_URL, menuIcon } from '../menuAssets';

export interface OnlineMenuProps {
  playerName: string;
  lobbyError: string;
}

export interface OnlineMenuActions {
  onCreateRoom: (playerName: string) => void;
  onJoinRoom: (playerName: string, roomCode: string) => void;
  onBack: () => void;
}

export class OnlineMenu extends BaseMenuScreen {
  constructor(
    private readonly props: OnlineMenuProps,
    private readonly actions: OnlineMenuActions,
  ) {
    super();
  }

  mount(root: HTMLElement): void {
    const signal = this.beginMount(root);
    root.innerHTML = `
      <section class="panel menu-panel online-panel">
        <div class="eyebrow icon-heading">${menuIcon(MENU_LOCK_URL, 'heading-icon')}<span>MULTIPLAYER</span></div>
        <h2 class="menu-heading">PRIVATE ROOMS</h2>
        <p class="tagline">Create a room or join friends with a code.</p>
        <div class="online-form">
          <label class="field-label online-name">NAME <input id="player-name" class="field-select" maxlength="16" value="${escapeHtml(this.props.playerName)}" autocomplete="nickname"></label>
          <section class="online-action-card">
            <strong>HOST A MATCH</strong><span>Make a fresh room code.</span>
            <button id="create-room" class="btn-primary" type="button">CREATE ROOM</button>
          </section>
          <section class="online-action-card">
            <strong>JOIN FRIENDS</strong><span>Enter their room code.</span>
            <div class="online-join-row">
              <label class="field-label grow"><span class="sr-only">ROOM CODE</span><input id="room-code" class="field-select room-code-input" maxlength="16" placeholder="ROOM CODE" autocomplete="off" spellcheck="false"></label>
              <button id="join-room" class="btn-secondary" type="button">JOIN</button>
            </div>
          </section>
        </div>
        ${this.props.lobbyError ? `<p class="menu-error" role="alert">${escapeHtml(this.props.lobbyError)}</p>` : ''}
        <div class="menu-actions">
          <button id="back-menu" class="btn-ghost" type="button">BACK</button>
        </div>
      </section>`;
    this.onClick('#create-room', () => this.actions.onCreateRoom(this.readName()), signal);
    this.onClick('#join-room', () => {
      const codeInput = this.root!.querySelector('#room-code') as HTMLInputElement;
      this.actions.onJoinRoom(this.readName(), codeInput.value.trim());
    }, signal);
    this.onClick('#back-menu', this.actions.onBack, signal);
  }

  private readName(): string {
    const nameInput = this.root!.querySelector('#player-name') as HTMLInputElement;
    return nameInput.value.trim();
  }
}
