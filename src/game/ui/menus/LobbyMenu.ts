import { ARENA_LIST, type ArenaId, type LobbyPlayer, type RoomKind } from '@hookblast/game-core';
import { BaseMenuScreen } from '../MenuScreen';
import { escapeHtml } from '../html';
import { MENU_FLAG_URL, menuIcon } from '../menuAssets';

export interface LobbyMenuProps {
  roomCode: string;
  players: LobbyPlayer[];
  localPlayerId: number;
  hostId: number;
  arena: ArenaId;
  target: number;
  lobbyError: string;
  roomKind: RoomKind;
  startsInMs: number;
}

export interface LobbyMenuActions {
  onStart: (settings: { arena: ArenaId; target: number }) => void;
  onLeave: () => void;
}

export class LobbyMenu extends BaseMenuScreen {
  constructor(
    private readonly props: LobbyMenuProps,
    private readonly actions: LobbyMenuActions,
  ) {
    super();
  }

  mount(root: HTMLElement): void {
    const signal = this.beginMount(root);
    const isHost = this.props.localPlayerId === this.props.hostId;
    const isPublic = this.props.roomKind === 'public';
    const humans = this.props.players.filter((player) => !player.isBot);
    const rows = this.props.players
      .map((player) => {
        const tags = [
          player.id === this.props.localPlayerId ? 'YOU' : '',
          !isPublic && player.id === this.props.hostId ? 'HOST' : '',
          player.isBot ? 'BOT' : '',
        ].filter(Boolean).join(' · ');
        const color = `#${player.color.toString(16).padStart(6, '0')}`;
        return `<li class="lobby-player-row" style="--player-color:${color}">
          <i class="lobby-player-color" aria-hidden="true"></i>
          <strong>${escapeHtml(player.name)}</strong>
          ${tags ? `<span class="lobby-player-tags">${tags.split(' · ').map((tag) => `<b>${tag}</b>`).join('')}</span>` : ''}
        </li>`;
      })
      .join('');
    root.innerHTML = `
      <section class="panel menu-panel lobby-panel">
        <div class="eyebrow icon-heading">${menuIcon(MENU_FLAG_URL, 'heading-icon')}<span>LOBBY</span></div>
        <div class="room-code-badge"><span>ROOM CODE</span><strong>${escapeHtml(this.props.roomCode)}</strong></div>
        <p class="tagline">${isPublic ? `${humans.length}/4 humans · bots fill empty seats` : `${this.props.players.length}/4 players · need 2 to start${isHost ? ' · you are host' : ''}`}</p>
        ${isPublic ? '<p id="public-start-countdown" class="mode-note" aria-live="polite"></p>' : ''}
        <ul class="lobby-list">${rows || '<li class="lobby-player-row lobby-waiting">Waiting…</li>'}</ul>
        ${isPublic ? `
          <div class="menu-actions"><button id="leave-room" class="btn-ghost" type="button">LEAVE</button></div>
        ` : isHost ? `
          <div class="settings-grid settings-grid-2 match-options lobby-options">
            <label class="field-label option-cell"><span>ARENA</span><select id="arena" class="field-select">${ARENA_LIST.map((arena) => `<option value="${arena.id}">${arena.name}</option>`).join('')}</select></label>
            <label class="field-label option-cell"><span>KILL TARGET</span><select id="target" class="field-select"><option>5</option><option>10</option><option selected>15</option></select></label>
          </div>
          <div class="menu-actions">
            <button id="start-online" class="btn-primary" type="button" ${this.props.players.length < 2 ? 'disabled' : ''}>START MATCH</button>
            <button id="leave-room" class="btn-ghost" type="button">LEAVE</button>
          </div>
        ` : `
          <p class="controls-hint">Waiting for host to start…</p>
          <div class="menu-actions">
            <button id="leave-room" class="btn-ghost" type="button">LEAVE</button>
          </div>
        `}
        ${this.props.lobbyError ? `<p class="menu-error" role="alert">${escapeHtml(this.props.lobbyError)}</p>` : ''}
      </section>`;
    if (isHost) {
      if (isPublic) {
        this.startCountdown(signal);
      } else {
      (root.querySelector('#arena') as HTMLSelectElement).value = this.props.arena;
      (root.querySelector('#target') as HTMLSelectElement).value = String(this.props.target);
      this.onClick('#start-online', () => {
        const arena = (this.root!.querySelector('#arena') as HTMLSelectElement).value as ArenaId;
        const target = Number((this.root!.querySelector('#target') as HTMLSelectElement).value);
        this.actions.onStart({ arena, target });
      }, signal);
      }
    } else if (isPublic) {
      this.startCountdown(signal);
    }
    this.onClick('#leave-room', this.actions.onLeave, signal);
  }

  private startCountdown(signal: AbortSignal): void {
    const deadline = performance.now() + this.props.startsInMs;
    const update = (): void => {
      const seconds = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
      const target = this.root?.querySelector('#public-start-countdown');
      if (target) target.textContent = `MATCH STARTS IN ${seconds}`;
    };
    update();
    const timer = window.setInterval(update, 250);
    signal.addEventListener('abort', () => clearInterval(timer), { once: true });
  }
}
