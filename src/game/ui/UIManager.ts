import type { ArenaId, LobbyPlayer, RoomKind } from '@hookblast/game-core';
import type { GameSettings } from '../settings';
import type { MenuScreen } from './MenuScreen';
import { ConnectingMenu } from './menus/ConnectingMenu';
import { CustomizeMenu } from './menus/CustomizeMenu';
import type { CharacterThemeId, PlayerAppearance } from '@hookblast/game-core';
import { CountdownBanner } from './menus/CountdownBanner';
import { LobbyMenu } from './menus/LobbyMenu';
import { OnlineMenu } from './menus/OnlineMenu';
import { PauseMenu } from './menus/PauseMenu';
import { PlayMenu, type MatchSettingsFields } from './menus/PlayMenu';
import { ResultsMenu, type ResultsStandingRow } from './menus/ResultsMenu';
import { SettingsMenu } from './menus/SettingsMenu';
import { TitleMenu } from './menus/TitleMenu';

export type MenuScreenId = 'title' | 'play' | 'online' | 'customize' | 'settings';

export class UIManager {
  readonly element = document.createElement('div');
  private current: MenuScreen | null = null;
  private countdown: CountdownBanner | null = null;

  constructor(private readonly onUiClick: () => void) {
    this.element.id = 'overlay';
    this.element.addEventListener('click', (event) => {
      if ((event.target as Element).closest('button')) this.onUiClick();
    });
  }

  get visible(): boolean {
    return this.element.classList.contains('visible');
  }

  setVisible(visible: boolean): void {
    this.element.classList.toggle('visible', visible);
  }

  hide(): void {
    this.clearScreen();
    this.element.classList.remove('visible', 'countdown-active');
  }

  showTitle(props: { playerName: string; error?: string }, actions: { onQuickPlay: () => void; onPractice: () => void; onPrivateRooms: () => void; onCustomize: () => void; onSettings: () => void }): void {
    this.mountMenu('title', new TitleMenu(props, actions));
  }

  showCustomize(playerName: string, appearance: PlayerAppearance, actions: {
    onNameChange: (name: string) => string;
    onRandomize: () => PlayerAppearance;
    onThemeChange: (themeId: CharacterThemeId) => PlayerAppearance;
    onBack: () => void;
  }): void {
    this.mountMenu('customize', new CustomizeMenu(playerName, appearance, actions));
  }

  showPlay(settings: MatchSettingsFields, actions: {
    onStart: (settings: MatchSettingsFields) => void;
    onBack: () => void;
  }): void {
    this.mountMenu('play', new PlayMenu(settings, actions));
  }

  showOnline(props: { playerName: string; lobbyError: string }, actions: {
    onCreateRoom: (playerName: string) => void;
    onJoinRoom: (playerName: string, roomCode: string) => void;
    onBack: () => void;
  }): void {
    this.mountMenu('online', new OnlineMenu(props, actions));
  }

  showSettings(settings: GameSettings, actions: {
    onBack: () => void;
    onSettingsChanged: (settings: GameSettings) => void;
  }): void {
    this.mountMenu('settings', new SettingsMenu(settings, actions));
  }

  showLobby(props: {
    roomCode: string;
    players: LobbyPlayer[];
    localPlayerId: number;
    hostId: number;
    arena: ArenaId;
    target: number;
    lobbyError: string;
    roomKind: RoomKind;
    startsInMs: number;
  }, actions: {
    onStart: (settings: { arena: ArenaId; target: number }) => void;
    onLeave: () => void;
  }): void {
    this.mountMenu('lobby', new LobbyMenu(props, actions));
  }

  showResults(props: {
    winnerName: string;
    humanId: number;
    standings: ResultsStandingRow[];
    mode: 'local' | 'online';
    durationMs?: number;
    nextArenaName?: string;
    nextRoundInMs?: number;
  }, actions: {
    onRematch?: () => void;
    onBackLobby?: () => void;
    onMenu: () => void;
  }): void {
    this.mountMenu('results', new ResultsMenu(props, actions));
  }

  showPause(props: { online: boolean; settings: GameSettings }, actions: {
    onResume: () => void;
    onLeaveOrMenu: () => void;
    onSettingsChanged: (settings: GameSettings) => void;
  }): void {
    this.mountMenu('pause', new PauseMenu(props, actions));
  }

  showConnecting(onCancel?: () => void): void {
    this.mountMenu('connecting', new ConnectingMenu(onCancel));
  }

  beginCountdown(): void {
    this.clearScreen();
    this.element.dataset.screen = 'countdown';
    this.element.classList.add('visible', 'countdown-active');
    const banner = new CountdownBanner();
    banner.mount(this.element);
    this.current = banner;
    this.countdown = banner;
  }

  setCountdownText(text: string): void {
    this.countdown?.setText(text);
  }

  endCountdown(): void {
    this.clearScreen();
    this.element.classList.remove('visible', 'countdown-active');
  }

  private mountMenu(screenId: string, screen: MenuScreen): void {
    this.clearScreen();
    this.element.dataset.screen = screenId;
    this.element.classList.remove('countdown-active');
    this.element.classList.add('visible');
    screen.mount(this.element);
    this.current = screen;
  }

  private clearScreen(): void {
    this.current?.unmount();
    this.current = null;
    this.countdown = null;
    delete this.element.dataset.screen;
  }
}
