import { BaseMenuScreen } from '../MenuScreen';
import { escapeHtml } from '../html';
import { MENU_STAR_URL, menuIcon } from '../menuAssets';

export interface ResultsStandingRow {
  id: number;
  name: string;
  kills: number;
  deaths: number;
  bestStreak: number;
}

export interface ResultsMenuProps {
  winnerName: string;
  humanId: number;
  standings: ResultsStandingRow[];
  mode: 'local' | 'online';
  durationMs?: number;
  nextArenaName?: string;
  nextRoundInMs?: number;
}

export interface ResultsMenuActions {
  onRematch?: () => void;
  onBackLobby?: () => void;
  onMenu: () => void;
}

export function formatRoundDuration(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

export class ResultsMenu extends BaseMenuScreen {
  constructor(
    private readonly props: ResultsMenuProps,
    private readonly actions: ResultsMenuActions,
  ) {
    super();
  }

  mount(root: HTMLElement): void {
    const signal = this.beginMount(root);
    const rows = this.props.standings.map((p, i) => (
      `<tr class="result-row ${p.id === this.props.humanId ? 'human' : ''}" style="--row-index:${i}"><td>${i + 1}</td><td>${escapeHtml(p.name)}</td><td>${p.kills}</td><td>${p.deaths}</td><td>${p.bestStreak}</td></tr>`
    )).join('');
    const publicLoop = this.props.mode === 'online' && this.props.nextRoundInMs !== undefined;
    const metaBits: string[] = [];
    if (this.props.durationMs !== undefined) {
      metaBits.push(`ROUND TIME ${formatRoundDuration(this.props.durationMs)}`);
    }
    if (publicLoop && this.props.nextArenaName) {
      metaBits.push(`NEXT MAP · ${escapeHtml(this.props.nextArenaName)}`);
    }
    const meta = metaBits.length > 0
      ? `<p class="mode-note results-meta">${metaBits.join(' · ')}</p>`
      : '';
    const actions = this.props.mode === 'online'
      ? publicLoop
        ? `<button id="menu" class="btn-secondary">LEAVE</button>`
        : `<button id="back-lobby" class="btn-primary">BACK TO LOBBY</button>
          <button id="menu" class="btn-secondary">MENU</button>`
      : `<button id="rematch" class="btn-primary">REMATCH</button><button id="menu" class="btn-secondary">MENU</button>`;
    root.innerHTML = `
      <section class="panel results-panel">
        <div class="results-winner-icon">${menuIcon(MENU_STAR_URL, 'winner-star')}</div>
        <div class="eyebrow">MATCH COMPLETE</div><h2 class="menu-heading results-heading">${escapeHtml(this.props.winnerName)} WINS</h2>
        ${meta}
        <table class="results-table"><thead><tr><th>#</th><th>PLAYER</th><th>K</th><th>D</th><th>BEST</th></tr></thead><tbody>${rows}</tbody></table>
        ${publicLoop ? '<p id="next-round-countdown" class="mode-note" aria-live="polite"></p>' : ''}
        <div class="menu-actions menu-actions-row">${actions}</div>
      </section>`;
    if (this.props.mode === 'online' && !publicLoop) {
      this.onClick('#back-lobby', () => this.actions.onBackLobby?.(), signal);
    } else {
      this.onClick('#rematch', () => this.actions.onRematch?.(), signal);
    }
    this.onClick('#menu', this.actions.onMenu, signal);
    if (publicLoop) {
      const deadline = performance.now() + this.props.nextRoundInMs!;
      const update = (): void => {
        const seconds = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
        const target = this.root?.querySelector('#next-round-countdown');
        if (target) target.textContent = `NEXT ROUND IN ${seconds}`;
      };
      update();
      const timer = window.setInterval(update, 250);
      signal.addEventListener('abort', () => clearInterval(timer), { once: true });
    }
  }
}
