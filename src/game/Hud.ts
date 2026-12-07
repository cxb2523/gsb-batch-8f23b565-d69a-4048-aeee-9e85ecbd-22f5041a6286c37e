import { healthColorFor } from './render/equipmentColors';
import { streakColorForTier, streakTierFor } from './render/StreakView';

const HEART_URL = new URL('../../assets/packs/kenney-new-platformer-pack/Sprites/Tiles/Double/heart.png', import.meta.url).href;

export interface KillFeedItem {
  text: string;
  expires: number;
}

export interface HudState {
  score: number;
  target: number;
  streak: number;
  health: number;
  playerColor: number;
  leaderboard: readonly HudLeaderboardEntry[];
  gamepadConnected: boolean;
  pointerLockNotice: string;
  alive: boolean;
  respawnTimer: number;
  feed: readonly KillFeedItem[];
  qualityLabel: string;
  qualityDetails: string;
  qualityDowngraded: boolean;
  pingMs: number | null;
}

export interface HudLeaderboardEntry {
  name: string;
  kills: number;
  color: number;
  isSelf: boolean;
}

export const HUD_REFERENCE_WIDTH = 1280;
export const HUD_REFERENCE_HEIGHT = 720;
export const MIN_AUTO_HUD_SCALE = 0.78;
export const MAX_AUTO_HUD_SCALE = 1.15;
export const MIN_USER_HUD_SCALE = 0.75;
export const MAX_USER_HUD_SCALE = 1.5;

const FEED_SIZE = 4;
const LEADERBOARD_SIZE = 5;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function hudScaleForViewport(width: number, height: number, userScale: number): number {
  const safeWidth = Number.isFinite(width) && width > 0 ? width : HUD_REFERENCE_WIDTH;
  const safeHeight = Number.isFinite(height) && height > 0 ? height : HUD_REFERENCE_HEIGHT;
  const safeUserScale = clamp(Number.isFinite(userScale) ? userScale : 1, MIN_USER_HUD_SCALE, MAX_USER_HUD_SCALE);
  const automatic = clamp(
    Math.min(safeWidth / HUD_REFERENCE_WIDTH, safeHeight / HUD_REFERENCE_HEIGHT),
    MIN_AUTO_HUD_SCALE,
    MAX_AUTO_HUD_SCALE,
  );
  return Number((automatic * safeUserScale).toFixed(4));
}

function setText(element: HTMLElement, value: string): void {
  if (element.textContent !== value) element.textContent = value;
}

function cssHex(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

function icon(url: string, className: string): string {
  return `<img class="${className}" src="${url}" alt="" aria-hidden="true">`;
}

const STREAK_STAR_SVG = `<svg class="hud-streak-star" viewBox="0 0 40 40" aria-hidden="true">
  <path d="M20 3l4.7 10.2 11.1 1.3-8.2 7.6 2.2 10.9L20 27.5 10.2 33l2.2-10.9-8.2-7.6 11.1-1.3L20 3Z"/>
  <circle cx="20" cy="20" r="3.4"/>
</svg>`;

export class Hud {
  readonly element: HTMLDivElement;
  private readonly scoreValue: HTMLElement;
  private readonly targetValue: HTMLElement;
  private readonly healthValue: HTMLElement;
  private readonly healthFill: HTMLElement;
  private readonly streak: HTMLElement;
  private readonly streakValue: HTMLElement;
  private readonly device: HTMLElement;
  private readonly notice: HTMLElement;
  private readonly respawn: HTMLElement;
  private readonly respawnTimer: HTMLElement;
  private readonly quality: HTMLElement;
  private readonly qualityLabel: HTMLElement;
  private readonly qualityDetails: HTMLElement;
  private readonly ping: HTMLElement;
  private readonly feedItems: HTMLDivElement[];
  private readonly leaderboardRows: HTMLDivElement[];
  private readonly onViewportResize = (): void => this.syncViewportScale();
  private lastFeedSignature = '';
  private lastStreak = 0;
  private userScale = 1;

  constructor() {
    this.element = document.createElement('div');
    this.element.id = 'hud';
    this.element.innerHTML = `
      <section class="hud-score" aria-label="Match score">
        <span class="hud-score-label">KILLS</span>
        <strong data-ref="score" class="hud-score-current"></strong>
        <span class="hud-score-divider">/</span>
        <strong data-ref="target" class="hud-score-target"></strong>
      </section>
      <aside class="hud-right-rail">
        <section class="hud-panel leaderboard-panel" aria-label="Leaderboard">
          <header class="hud-panel-heading">STANDINGS</header>
          <div class="leaderboard-list">
            ${'<div class="leaderboard-row" hidden><span class="leaderboard-rank"></span><i class="leaderboard-color"></i><b class="leaderboard-name"></b><strong class="leaderboard-score"></strong></div>'.repeat(LEADERBOARD_SIZE)}
          </div>
        </section>
        <div class="kill-feed" aria-live="polite" aria-label="Kill feed">
          ${'<div class="feed-item" hidden></div>'.repeat(FEED_SIZE)}
        </div>
      </aside>
      <section class="hud-vitals" aria-label="Player status">
        <div class="hud-vitals-panel">
          <div class="hud-vital hud-health" data-ref="health" data-health="healthy">
            ${icon(HEART_URL, 'hud-kenney-icon hud-heart-icon')}
            <div class="hud-vital-content">
              <div class="hud-vital-label"><span>HEALTH</span><strong data-ref="health-value"></strong></div>
              <div class="hud-meter"><i data-ref="health-fill" class="hud-meter-fill"></i></div>
            </div>
          </div>
        </div>
        <div data-ref="streak" class="hud-streak" hidden>
          ${STREAK_STAR_SVG}
          <span>STREAK</span><strong>×<span data-ref="streak-value"></span></strong>
        </div>
      </section>
      <aside class="hud-status" aria-label="Connection and graphics status">
        <div data-ref="ping" class="hud-status-chip ping-indicator" data-quality="good" hidden></div>
        <div data-ref="quality" class="hud-status-chip quality-indicator" data-tier="high">
          <b data-ref="quality-label"></b>
          <small data-ref="quality-details"></small>
        </div>
        <div data-ref="device" class="hud-status-chip hud-device"></div>
      </aside>
      <div data-ref="notice" class="hud-notice" role="status" hidden></div>
      <div data-ref="respawn" class="hud-respawn" role="status" aria-live="polite" hidden>
        <span>RESPAWNING</span><strong data-ref="respawn-timer"></strong>
      </div>`;

    this.scoreValue = this.ref('score');
    this.targetValue = this.ref('target');
    this.healthValue = this.ref('health-value');
    this.healthFill = this.ref('health-fill');
    this.streak = this.ref('streak');
    this.streakValue = this.ref('streak-value');
    this.device = this.ref('device');
    this.notice = this.ref('notice');
    this.respawn = this.ref('respawn');
    this.respawnTimer = this.ref('respawn-timer');
    this.quality = this.ref('quality');
    this.qualityLabel = this.ref('quality-label');
    this.qualityDetails = this.ref('quality-details');
    this.ping = this.ref('ping');
    this.feedItems = [...this.element.querySelectorAll<HTMLDivElement>('.feed-item')];
    this.leaderboardRows = [...this.element.querySelectorAll<HTMLDivElement>('.leaderboard-row')];

    this.syncViewportScale();
    window.addEventListener('resize', this.onViewportResize);
    window.visualViewport?.addEventListener('resize', this.onViewportResize);
  }

  show(): void {
    this.element.classList.add('visible');
  }

  hide(): void {
    this.element.classList.remove('visible');
  }

  setScale(scale: number): void {
    this.userScale = Number.isFinite(scale) ? scale : 1;
    this.syncViewportScale();
  }

  destroy(): void {
    window.removeEventListener('resize', this.onViewportResize);
    window.visualViewport?.removeEventListener('resize', this.onViewportResize);
    this.element.remove();
  }

  update(state: HudState): void {
    setText(this.scoreValue, String(state.score));
    setText(this.targetValue, String(state.target));
    this.updateHealth(state.health, state.playerColor);
    this.updateStreak(state.streak);
    this.updateLeaderboard(state.leaderboard);
    setText(this.device, state.gamepadConnected ? 'GAMEPAD' : 'KEYBOARD + MOUSE');
    setText(this.qualityLabel, state.qualityLabel);
    setText(this.qualityDetails, state.qualityDetails);
    this.quality.dataset.tier = state.qualityDowngraded ? 'downgraded' : 'high';
    this.updatePing(state.pingMs);
    this.notice.hidden = state.pointerLockNotice === '';
    setText(this.notice, state.pointerLockNotice);
    this.respawn.hidden = state.alive;
    if (!state.alive) setText(this.respawnTimer, Math.max(0, state.respawnTimer).toFixed(1));

    const signature = state.feed.map((item) => item.text).join('|');
    if (signature !== this.lastFeedSignature) {
      this.lastFeedSignature = signature;
      for (let i = 0; i < FEED_SIZE; i += 1) {
        const item = state.feed[i];
        const element = this.feedItems[i];
        element.hidden = !item;
        if (item) {
          setText(element, item.text);
          element.classList.remove('feed-pop');
          void element.offsetWidth;
          element.classList.add('feed-pop');
        }
      }
    }
  }

  private syncViewportScale(): void {
    const viewport = window.visualViewport;
    const width = viewport?.width ?? window.innerWidth;
    const height = viewport?.height ?? window.innerHeight;
    this.element.style.setProperty('--hud-scale', String(hudScaleForViewport(width, height, this.userScale)));
  }

  private updateHealth(rawHealth: number, playerColor: number): void {
    const health = clamp(Number.isFinite(rawHealth) ? rawHealth : 0, 0, 100);
    const healthRoot = this.ref('health');
    healthRoot.dataset.health = health < 25 ? 'danger' : health < 50 ? 'warning' : 'healthy';
    healthRoot.style.setProperty('--player-color', cssHex(playerColor));
    healthRoot.style.setProperty('--health-color', cssHex(healthColorFor(playerColor, health)));
    this.healthFill.style.transform = `scaleX(${health / 100})`;
    setText(this.healthValue, String(Math.round(health)));
  }

  private updateStreak(streak: number): void {
    this.streak.hidden = streak < 2;
    const tier = streakTierFor(streak);
    this.streak.dataset.tier = String(tier);
    this.streak.style.setProperty('--streak-color', cssHex(streakColorForTier(tier)));
    setText(this.streakValue, String(streak));
    if (streak >= 2 && streak !== this.lastStreak) {
      this.streak.classList.remove('streak-pop');
      void this.streak.offsetWidth;
      this.streak.classList.add('streak-pop');
    }
    this.lastStreak = streak;
  }

  private updatePing(pingMs: number | null): void {
    this.ping.hidden = pingMs === null;
    if (pingMs === null) return;
    const rounded = Math.max(0, Math.round(pingMs));
    setText(this.ping, `PING ${rounded} MS`);
    this.ping.dataset.quality = rounded < 60 ? 'good' : rounded < 120 ? 'warning' : 'poor';
  }

  private updateLeaderboard(entries: readonly HudLeaderboardEntry[]): void {
    for (let index = 0; index < LEADERBOARD_SIZE; index += 1) {
      const row = this.leaderboardRows[index];
      const entry = entries[index];
      row.hidden = !entry;
      if (!entry) continue;
      row.classList.toggle('self', entry.isSelf);
      const rank = row.querySelector<HTMLElement>('.leaderboard-rank');
      const name = row.querySelector<HTMLElement>('.leaderboard-name');
      const score = row.querySelector<HTMLElement>('.leaderboard-score');
      const color = row.querySelector<HTMLElement>('.leaderboard-color');
      if (!rank || !name || !score || !color) continue;
      setText(rank, String(index + 1));
      setText(name, entry.name);
      setText(score, String(entry.kills));
      color.style.setProperty('--player-color', cssHex(entry.color));
    }
  }

  private ref(name: string): HTMLElement {
    const element = this.element.querySelector<HTMLElement>(`[data-ref="${name}"]`);
    if (!element) throw new Error(`Missing HUD element: ${name}`);
    return element;
  }
}
