import {
  BotController,
  DEFAULT_AVATAR_STYLE,
  DeathmatchMode,
  DT,
  LocalInputSource,
  characterThemeFor,
  getArenaDefinition,
  playerAppearance,
  SeededRng,
  Simulation,
  type GameEvent,
  type GameSnapshotV1,
  type PlayerInput,
} from '@hookblast/game-core';
import { Hud } from './Hud';
import { GameRenderer } from './Renderer';
import { AudioSystem } from './AudioSystem';
import { GameEventBus } from './events/GameEventBus';
import { InputManager } from './InputManager';
import { loadSettings, type GameSettings } from './settings';
import { NetworkSession } from '../net/NetworkSession';
import { UIManager, type MenuScreenId } from './ui/UIManager';
import type { MatchSettingsFields } from './ui/menus/PlayMenu';
import { UPDATE_PRIORITY, type Ticker } from 'pixi.js';
import { SmoothnessTelemetry } from './performance/SmoothnessTelemetry';
import { resolveRenderEvent, SimulationRenderAdapter, type RenderEvent } from './presentation';
import { InputEdgeLatch } from './InputEdgeLatch';
import { AdaptiveQuality } from './performance/AdaptiveQuality';
import { loadProfile, randomPlayerAppearance, saveProfile, type PlayerProfile } from './profile';
import { localThemeRosterFor } from './playerThemes';

type AppState = 'menu' | 'lobby' | 'countdown' | 'playing' | 'paused' | 'results';
type SessionMode = 'local' | 'online';

export class GameApp {
  private simulation = new Simulation('hookcrypt');
  private profile: PlayerProfile = loadProfile();
  private mode = new DeathmatchMode(15);
  private human = this.simulation.addPlayer({
    position: this.simulation.arena.spawnPoints[0],
    name: this.profile.name,
    color: characterThemeFor(this.profile.appearance.themeId).primary,
    appearance: this.profile.appearance,
  });
  private cameraFocusId = this.human.id;
  private bots: BotController[] = [];
  private state: AppState = 'menu';
  private session: SessionMode = 'local';
  private menuScreen: MenuScreenId = 'title';
  private readonly input = new InputManager();
  private readonly audio = new AudioSystem();
  private readonly ui = new UIManager(() => this.audio.playUi());
  private readonly net = new NetworkSession();
  private readonly events = new GameEventBus();
  private feed: Array<{ text: string; expires: number }> = [];
  private hitStop = 0;
  private accumulator = 0;
  private previous = performance.now();
  private readonly hud = new Hud();
  private matchSettings: MatchSettingsFields = { bots: 3, target: 15, arena: 'hookcrypt' };
  private gameSettings: GameSettings = loadSettings();
  private pointerLockNotice = '';
  private countdownRemaining = 0;
  private killerFollowRemaining = 0;
  private readonly inputSource = new LocalInputSource();
  private playerName = this.profile.name;
  private lobbyError = '';
  private connectionAttempt = 0;
  /** Suppress Escape keydown right after pointer-lock ESC opens the pause menu. */
  private ignoreEscapeUntilMs = 0;
  private readonly smoothness = new SmoothnessTelemetry();
  private frameStartedAtMs = 0;
  private currentFrameElapsedMs = 0;
  private telemetryWarmupUntilMs = 0;
  private readonly renderAdapter = new SimulationRenderAdapter();
  private readonly pendingRenderEvents: RenderEvent[] = [];
  private readonly inputEdges = new InputEdgeLatch();
  private latestHumanInput: PlayerInput | null = null;
  private readonly adaptiveQuality = new AdaptiveQuality();
  private nextQualitySampleMs = 0;
  private qualityLabel = 'GRAPHICS HIGH';
  private qualityDetails = '';
  private qualityDowngraded = false;

  constructor(private readonly host: HTMLElement, private readonly renderer: GameRenderer) {}

  async init(): Promise<void> {
    await this.renderer.init(this.host);
    this.syncQualityIndicator();
    this.input.init(
      this.renderer.app.canvas,
      (p) => this.renderer.screenToWorld(p),
      (delta) => this.renderer.screenDeltaToWorld(delta),
    );
    this.input.setSensitivity(this.gameSettings.mouseSensitivity);
    this.audio.setVolumes(this.gameSettings.masterVolume, this.gameSettings.sfxVolume);
    this.audio.setKillConfirmationSound(this.gameSettings.killConfirmationSound);
    this.hud.setScale(this.gameSettings.hudScale);
    this.net.setAntiPingPlayers(this.gameSettings.antiPingPlayers);
    this.syncAudioListener();
    void this.audio.preload();
    this.audio.bindEvents(this.events);
    this.events.subscribe((batch) => this.onGameplayEvents(batch));
    this.net.setHandlers({
      onLobby: (update) => {
        if (update.settings) {
          this.matchSettings.arena = update.settings.arenaId;
          this.matchSettings.target = update.settings.killTarget;
        }
        if (this.state === 'lobby') this.renderLobby();
        else if (this.state === 'results' && update.roomKind === 'public') this.showOnlineResults();
      },
      onMatchStart: (snapshot, localPlayerId) => {
        this.beginOnlineMatch(snapshot, localPlayerId, this.net.matchStartsInMs);
      },
      onAuthSnapshot: (snapshot) => {
        this.applyAuthoritativeSnapshot(snapshot);
      },
      onMatchEnd: () => {
        this.showOnlineResults();
      },
      onError: (message) => {
        this.lobbyError = message;
        if (this.state === 'lobby') this.renderLobby();
      },
      onDisconnect: () => {
        if (this.session === 'online' && this.state !== 'menu') {
          const screen = this.net.roomKind === 'public' ? 'title' : 'online';
          this.lobbyError = 'Disconnected from room.';
          this.showMenu({ screen, keepError: true });
        }
      },
    });
    this.input.onPointerLockChange((locked) => {
      if (locked) {
        this.pointerLockNotice = '';
        return;
      }
      if (this.state !== 'playing') return;
      this.pauseMatch();
    });
    this.input.onPointerLockError(() => {
      this.pointerLockNotice = 'POINTER LOCK UNAVAILABLE · ABSOLUTE AIM ACTIVE';
    });
    window.addEventListener('pointerdown', () => this.audio.unlock(), { once: true });
    window.addEventListener('keydown', () => this.audio.unlock(), { once: true });
    window.addEventListener('keydown', (event) => {
      if (event.code !== 'Escape') return;
      event.preventDefault();
      if (performance.now() < this.ignoreEscapeUntilMs) return;
      if (this.state === 'playing') {
        this.pauseMatch();
        return;
      }
      if (this.state === 'paused') {
        this.resumeMatch(true);
      }
    });
    document.addEventListener('visibilitychange', () => this.onVisibilityChange());
    const vignette = document.createElement('div');
    vignette.id = 'vignette';
    document.body.append(vignette, this.ui.element, this.hud.element);
    this.showMenu();
    this.renderer.app.ticker.maxFPS = 0;
    this.telemetryWarmupUntilMs = performance.now() + 2_000;
    window.setTimeout(() => this.smoothness.startLongTaskObserver(), 2_000);
    this.renderer.app.ticker.add((ticker) => this.beginFrame(ticker), undefined, UPDATE_PRIORITY.HIGH);
    this.renderer.app.ticker.add(() => this.endFrame(), undefined, UPDATE_PRIORITY.UTILITY);
    window.__HOOKBLAST_SMOOTHNESS__ = () => this.smoothness.snapshot();
    if (import.meta.env.DEV) {
      window.__HOOKBLAST_RECONCILIATION__ = () => this.net.reconciliationTelemetry;
    }
    if (new URLSearchParams(location.search).get('benchmark') === 'smoothness') this.startMatch(false);
  }

  private beginFrame(ticker: Ticker): void {
    this.frameStartedAtMs = performance.now();
    this.currentFrameElapsedMs = ticker.elapsedMS;
    this.frame();
  }

  private endFrame(): void {
    const now = performance.now();
    const excluded = document.hidden || now < this.telemetryWarmupUntilMs;
    this.smoothness.recordFrame(this.currentFrameElapsedMs, now - this.frameStartedAtMs, excluded);
    if (!excluded && this.state === 'playing' && now >= this.nextQualitySampleMs) {
      this.nextQualitySampleMs = now + 500;
      const tier = this.adaptiveQuality.update(this.smoothness.snapshot(), now);
      if (tier) {
        this.renderer.setQuality(tier);
        this.syncQualityIndicator();
        this.telemetryWarmupUntilMs = now + 2_000;
      }
    }
  }

  private frame(): void {
    const now = performance.now();
    const frameDt = Math.min(0.1, (now - this.previous) / 1000);
    this.previous = now;
    this.accumulator += frameDt;
    if (this.input.pollConfirmPressed()) {
      this.audio.unlock();
      const canQuickStart = this.state === 'results'
        || (this.state === 'menu' && (this.menuScreen === 'title' || this.menuScreen === 'play'));
      if (this.session === 'local' && canQuickStart) this.startMatch(false);
      else if (this.state === 'paused') this.resumeMatch(false);
    }
    if (this.hitStop > 0) {
      this.hitStop = Math.max(0, this.hitStop - frameDt);
      this.accumulator = 0;
    }
    if (this.state === 'countdown') this.updateCountdown(frameDt);
    if (this.state === 'playing') {
      if (this.session === 'online') this.frameOnline();
      else this.frameLocal();
      this.updateCameraFocus(frameDt);
      this.syncAudioListener();
      this.updateHud();
    } else {
      this.accumulator = 0;
      if (this.session === 'online' && this.state === 'paused') {
        this.updateCameraFocus(frameDt);
        this.syncAudioListener();
        this.updateHud();
      }
    }
    if (
      this.session === 'online'
      && (this.state === 'playing' || this.state === 'countdown' || this.state === 'paused')
    ) {
      if (this.state !== 'paused') {
        this.net.setAimInput(this.readHumanInput());
      }
      this.net.tickVisual(frameDt);
    }
    const onlinePresentation = this.resolveOnlinePresentation(now);
    const renderSim = this.simulation;
    const interpolation = !onlinePresentation && this.session === 'local' && this.state === 'playing'
      ? { alpha: this.accumulator / DT, selfId: this.human.id, rawAim: this.latestHumanInput ?? undefined }
      : undefined;
    const presentation = onlinePresentation ?? this.renderAdapter.sample(renderSim, this.cameraFocusId, this.pendingRenderEvents, interpolation);
    this.pendingRenderEvents.length = 0;
    this.renderer.render(presentation.scene, presentation.frame, {
      showCrosshair: this.state === 'playing',
      cameraShakeEnabled: this.gameSettings.cameraShake,
      cameraZoom: this.gameSettings.cameraZoom,
      speedZoomEnabled: this.gameSettings.speedZoom,
      selfId: this.human.id,
      showRemotePlayerNames: this.session === 'online',
    }, this.hitStop > 0 ? 0 : frameDt);
  }

  private resolveOnlinePresentation(now: number) {
    if (
      this.session !== 'online'
      || (this.state !== 'playing' && this.state !== 'countdown' && this.state !== 'paused')
    ) {
      return null;
    }

    const { snapshot, events } = this.net.composeRender(
      this.simulation,
      this.state === 'paused' ? null : this.readHumanInput(),
      now,
    );
    if (events.length > 0) this.handleEvents(events, this.simulation);
    return this.renderAdapter.sampleSnapshot(this.simulation, snapshot, this.cameraFocusId, this.pendingRenderEvents, this.latestHumanInput ?? undefined);
  }

  private aimOrigin() {
    if (this.session === 'online') {
      return this.net.predictedLocalPosition() ?? this.human.position;
    }
    return this.human.position;
  }

  private readHumanInput(): PlayerInput {
    return this.input.getLatestInput(this.aimOrigin());
  }

  private frameLocal(): void {
    const currentInput = this.readHumanInput();
    this.latestHumanInput = currentInput;
    this.inputEdges.sample(currentInput);
    if (this.accumulator > 0.25) this.accumulator = DT;
    let catchUpTicks = 0;
    while (this.hitStop <= 0 && this.accumulator >= DT && catchUpTicks < 4) {
      catchUpTicks += 1;
      this.renderAdapter.captureBeforeTick(this.simulation);
      const humanInput = this.inputEdges.consume(currentInput);
      const inputs = new Map([[this.human.id, humanInput]]);
      for (const bot of this.bots) inputs.set(bot.playerId, bot.read(this.simulation, DT));
      const frames = this.inputSource.next(inputs, this.simulation.currentTick + 1);
      const stepResult = this.simulation.step(frames);
      this.syncAudioListener();
      this.handleEvents([...stepResult.events]);
      this.accumulator -= DT;
      if (this.mode.isMatchOver()) { this.showResults(); break; }
    }
  }

  private frameOnline(): void {
    this.accumulator = 0;
    const input = this.readHumanInput();
    this.latestHumanInput = input;
    this.net.advance(input, performance.now());
  }

  private handleEvents(events: GameEvent[], source = this.simulation): void {
    for (const event of events) this.pendingRenderEvents.push(resolveRenderEvent(event, source));
    this.events.publish(events);
  }

  private onGameplayEvents(events: readonly GameEvent[]): void {
    for (const event of events) {
      if (event.type === 'death') {
        this.hitStop = Math.max(this.hitStop, 0.07);
        const victim = this.simulation.players.find((p) => p.id === event.victimId)?.name ?? 'PLAYER';
        const killer = this.simulation.players.find((p) => p.id === event.killerId)?.name;
        this.feed.unshift({ text: killer ? `${killer} BLASTED ${victim}` : `${victim} SELF-DESTRUCTED`, expires: performance.now() + 3500 });
        this.feed = this.feed.slice(0, 4);
        if (event.victimId === this.human.id && event.killerId !== undefined && event.killerId !== this.human.id) {
          this.cameraFocusId = event.killerId;
          this.killerFollowRemaining = 1.5;
        }
      }
      if (event.type === 'respawn' && event.playerId === this.human.id) {
        this.cameraFocusId = this.human.id;
        this.killerFollowRemaining = 0;
      }
      if (event.type === 'hit' && event.playerId === this.human.id) {
        this.hitStop = Math.max(this.hitStop, 0.045);
      }
    }
  }

  private startMatch(captureMouse: boolean): void {
    this.session = 'local';
    this.net.disconnect();
    const seed = (Date.now() ^ (Math.random() * 0x100000000)) >>> 0 || 1;
    this.simulation = new Simulation({
      arenaId: this.matchSettings.arena,
      killTarget: this.matchSettings.target,
      seed,
    });
    const matchRng = new SeededRng(seed);
    const spawn = this.simulation.arena.spawnPoints[0];
    const [humanTheme, ...botThemes] = localThemeRosterFor(this.profile.appearance.themeId);
    this.human = this.simulation.addPlayer({
      position: spawn, name: this.playerName, color: humanTheme!.primary, appearance: this.profile.appearance,
    });
    this.bots = [];
    for (let i = 0; i < this.matchSettings.bots; i++) {
      const player = this.simulation.addPlayer({
        position: this.simulation.arena.spawnPoints[i + 1],
        name: `BOT ${i + 1}`,
        color: botThemes[i]!.primary,
        appearance: playerAppearance(`bot-${seed}-${i + 1}`, DEFAULT_AVATAR_STYLE, botThemes[i]!.id),
      });
      this.bots.push(new BotController(player.id, matchRng.fork(i + 1)));
    }
    this.mode = new DeathmatchMode(this.matchSettings.target); this.simulation.start(this.mode);
    this.cameraFocusId = this.human.id;
    this.killerFollowRemaining = 0;
    this.beginCountdown();
    this.hud.show();
    this.renderer.reset();
    this.renderAdapter.resetScene();
    this.feed = [];
    this.hitStop = 0;
    this.pointerLockNotice = '';
    this.input.resetAim();
    this.inputSource.reset();
    this.inputEdges.reset();
    this.syncAudioListener();
    this.accumulator = 0; this.previous = performance.now();
    this.updateHud();
    if (captureMouse) this.captureMouse();
  }

  private showMenu(options?: { screen?: MenuScreenId; keepError?: boolean }): void {
    this.session = 'local';
    this.net.disconnect();
    this.state = 'menu';
    this.hud.hide();
    if (!options?.keepError) this.lobbyError = '';
    this.renderMenuScreen(options?.screen ?? 'title');
  }

  private renderMenuScreen(screen: MenuScreenId): void {
    this.menuScreen = screen;
    switch (screen) {
      case 'title':
        this.ui.showTitle({ playerName: this.playerName, error: this.lobbyError }, {
          onQuickPlay: () => void this.connectQuickPlay(),
          onPractice: () => this.renderMenuScreen('play'),
          onPrivateRooms: () => this.renderMenuScreen('online'),
          onCustomize: () => this.renderMenuScreen('customize'),
          onSettings: () => this.renderMenuScreen('settings'),
        });
        break;
      case 'customize':
        this.ui.showCustomize(this.playerName, this.profile.appearance, {
          onNameChange: (name) => this.savePlayerName(name),
          onRandomize: () => {
            this.profile = saveProfile({ ...this.profile, appearance: randomPlayerAppearance(this.profile.appearance.themeId) });
            return this.profile.appearance;
          },
          onThemeChange: (themeId) => {
            this.profile = saveProfile({ ...this.profile, appearance: { ...this.profile.appearance, themeId } });
            return this.profile.appearance;
          },
          onBack: () => this.renderMenuScreen('title'),
        });
        break;
      case 'play':
        this.ui.showPlay(this.matchSettings, {
          onStart: (settings) => {
            this.matchSettings = settings;
            this.startMatch(true);
          },
          onBack: () => this.renderMenuScreen('title'),
        });
        break;
      case 'online':
        this.ui.showOnline(
          { playerName: this.playerName, lobbyError: this.lobbyError },
          {
            onCreateRoom: (playerName) => {
              this.savePlayerName(playerName);
              void this.connectPrivateRoom(NetworkSession.createCode());
            },
            onJoinRoom: (playerName, roomCode) => {
              this.savePlayerName(playerName);
              if (!roomCode) {
                this.lobbyError = 'Enter a room code to join.';
                this.renderMenuScreen('online');
                return;
              }
              void this.connectPrivateRoom(roomCode);
            },
            onBack: () => {
              this.lobbyError = '';
              this.renderMenuScreen('title');
            },
          },
        );
        break;
      case 'settings':
        this.ui.showSettings(this.gameSettings, {
          onBack: () => this.renderMenuScreen('title'),
          onSettingsChanged: (settings) => this.applyGameSettings(settings),
        });
        break;
    }
  }

  private applyGameSettings(settings: GameSettings): void {
    this.gameSettings = settings;
    this.input.setSensitivity(settings.mouseSensitivity);
    this.audio.setVolumes(settings.masterVolume, settings.sfxVolume);
    this.audio.setKillConfirmationSound(settings.killConfirmationSound);
    this.hud.setScale(settings.hudScale);
    this.net.setAntiPingPlayers(settings.antiPingPlayers);
  }

  private savePlayerName(playerName: string): string {
    this.profile = saveProfile({ ...this.profile, name: playerName });
    this.playerName = this.profile.name;
    return this.playerName;
  }

  private async connectPrivateRoom(roomCode: string): Promise<void> {
    const attempt = ++this.connectionAttempt;
    this.lobbyError = '';
    this.session = 'online';
    this.state = 'lobby';
    this.ui.showConnecting(() => this.cancelConnection(attempt, 'online'));
    try {
      await this.net.connectPrivate(roomCode, this.playerName, this.profile.appearance);
      if (attempt !== this.connectionAttempt) { this.net.disconnect(); return; }
      if (!this.net.matchActive) this.renderLobby();
    } catch {
      if (attempt !== this.connectionAttempt) return;
      this.lobbyError = 'Could not connect. Is the match server running?';
      this.net.disconnect();
      this.showMenu({ screen: 'online', keepError: true });
    }
  }

  private async connectQuickPlay(): Promise<void> {
    const attempt = ++this.connectionAttempt;
    this.lobbyError = '';
    this.session = 'online';
    this.state = 'lobby';
    this.ui.showConnecting(() => this.cancelConnection(attempt, 'title'));
    try {
      await this.net.quickPlay(this.playerName, this.profile.appearance);
      if (attempt !== this.connectionAttempt) { this.net.disconnect(); return; }
      if (!this.net.matchActive) this.renderLobby();
    } catch {
      if (attempt !== this.connectionAttempt) return;
      this.lobbyError = 'Quick Play unavailable. Try again.';
      this.net.disconnect();
      this.showMenu({ screen: 'title', keepError: true });
    }
  }

  private cancelConnection(attempt: number, screen: MenuScreenId): void {
    if (attempt !== this.connectionAttempt) return;
    this.connectionAttempt += 1;
    this.net.disconnect();
    this.showMenu({ screen });
  }

  private beginOnlineMatch(snapshot: GameSnapshotV1, _localPlayerId: number, startsInMs?: number): void {
    this.session = 'online';
    this.bots = [];
    this.applyAuthoritativeSnapshot(snapshot);
    this.cameraFocusId = this.human.id;
    this.killerFollowRemaining = 0;
    if (startsInMs === 0) {
      this.state = 'playing';
      this.ui.hide();
    } else {
      this.beginCountdown(startsInMs === undefined ? undefined : startsInMs / 1000);
    }
    this.hud.show();
    this.renderer.reset();
    this.renderAdapter.resetScene();
    this.feed = [];
    this.hitStop = 0;
    this.pointerLockNotice = '';
    this.input.resetAim();
    this.inputEdges.reset();
    this.syncAudioListener();
    this.accumulator = 0;
    this.previous = performance.now();
    this.updateHud();
    this.captureMouse();
  }

  private applyAuthoritativeSnapshot(snapshot: GameSnapshotV1): void {
    this.simulation = Simulation.fromSnapshot(snapshot);
    if (this.simulation.mode) this.mode = this.simulation.mode as DeathmatchMode;
    const human = this.simulation.players.find((player) => player.id === this.net.localId);
    if (human) this.human = human;
  }

  private renderLobby(): void {
    this.state = 'lobby';
    this.hud.hide();
    this.input.releasePointerLock();
    this.ui.showLobby(
      {
        roomCode: this.net.roomCode,
        players: this.net.players,
        localPlayerId: this.net.localId,
        hostId: this.net.hostPlayerId,
        arena: this.matchSettings.arena,
        target: this.matchSettings.target,
        lobbyError: this.lobbyError,
        roomKind: this.net.roomKind,
        startsInMs: this.net.lobbyStartsInMs,
      },
      {
        onStart: ({ arena, target }) => {
          this.matchSettings.arena = arena;
          this.matchSettings.target = target;
          this.lobbyError = '';
          this.net.startMatch(arena, target);
        },
        onLeave: () => this.leaveOnline(),
      },
    );
  }

  private showOnlineResults(): void {
    this.state = 'results';
    this.input.releasePointerLock();
    this.hud.hide();
    const result = this.net.results ?? this.mode.getResults(this.simulation.modeContext());
    const winner = this.simulation.players.find((p) => p.id === result.winnerId);
    if (winner) this.cameraFocusId = winner.id;
    const publicLoop = this.net.roomKind === 'public';
    const nextArenaId = this.net.nextArenaIdForUi ?? (publicLoop ? this.matchSettings.arena : null);
    this.ui.showResults(
      {
        winnerName: winner?.name ?? 'NO ONE',
        humanId: this.human.id,
        standings: result.standings,
        mode: 'online',
        durationMs: result.durationMs,
        nextArenaName: publicLoop && nextArenaId ? getArenaDefinition(nextArenaId).name : undefined,
        nextRoundInMs: publicLoop ? this.net.lobbyStartsInMs : undefined,
      },
      {
        onBackLobby: () => this.renderLobby(),
        onMenu: () => this.leaveOnline(),
      },
    );
  }

  private leaveOnline(): void {
    this.session = 'local';
    this.state = 'menu';
    this.net.leave();
    this.showMenu();
  }

  private updateHud(): void {
    const standings = [...this.simulation.players].sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || a.id - b.id);
    this.feed = this.feed.filter((item) => item.expires > performance.now());
    this.hud.update({
      score: this.human.kills,
      target: this.mode.target,
      streak: this.human.streak,
      health: this.human.health,
      playerColor: this.human.color,
      leaderboard: standings.map((player) => ({
        name: player.name,
        kills: player.kills,
        color: player.color,
        isSelf: player.id === this.human.id,
      })),
      gamepadConnected: this.input.isGamepadConnected(),
      pointerLockNotice: this.pointerLockNotice,
      alive: this.human.alive,
      respawnTimer: this.human.respawnTimer,
      feed: this.feed,
      qualityLabel: this.qualityLabel,
      qualityDetails: this.qualityDetails,
      qualityDowngraded: this.qualityDowngraded,
      pingMs: this.session === 'online' ? this.net.roundTripTimeMs : null,
    });
  }

  private syncQualityIndicator(): void {
    const quality = this.renderer.getQualityInfo();
    this.qualityDowngraded = quality.tier !== 'high';
    this.qualityLabel = this.qualityDowngraded
      ? `GRAPHICS ${quality.tier.toUpperCase()} · AUTO DOWNGRADE`
      : 'GRAPHICS HIGH';
    this.qualityDetails = `DPR ${quality.effectiveDpr.toFixed(1)} · BLOOM ${quality.bloomQuality} @ ${Math.round(quality.bloomResolution * 100)}% · FX ${quality.particleLimit}`;
  }

  private showResults(): void {
    this.state = 'results';
    this.input.releasePointerLock();
    this.hud.hide();
    const result = this.mode.getResults(this.simulation.modeContext());
    const winner = this.simulation.players.find((p) => p.id === result.winnerId);
    if (winner) this.cameraFocusId = winner.id;
    this.ui.showResults(
      {
        winnerName: winner?.name ?? 'NO ONE',
        humanId: this.human.id,
        standings: result.standings,
        mode: 'local',
        durationMs: this.simulation.currentTick * DT * 1000,
      },
      {
        onRematch: () => this.startMatch(true),
        onMenu: () => this.showMenu(),
      },
    );
  }

  private pauseMatch(): void {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.ignoreEscapeUntilMs = performance.now() + 400;
    this.input.releasePointerLock();
    this.accumulator = 0;
    this.net.clearPendingInputs();
    this.inputEdges.reset();
    const online = this.session === 'online';
    this.ui.showPause(
      { online, settings: this.gameSettings },
      {
        onResume: () => this.resumeMatch(true),
        onLeaveOrMenu: () => (online ? this.leaveOnline() : this.showMenu()),
        onSettingsChanged: (settings) => this.applyGameSettings(settings),
      },
    );
  }

  private resumeMatch(captureMouse: boolean): void {
    if (this.state !== 'paused') return;
    this.state = 'playing';
    this.ui.hide();
    this.accumulator = 0;
    this.previous = performance.now();
    this.pointerLockNotice = '';
    if (this.session === 'online') {
      this.net.resyncAfterPause(this.simulation.createSnapshot());
    } else {
      this.net.clearPendingInputs();
    }
    if (captureMouse) this.captureMouse();
  }

  private beginCountdown(durationSeconds = 2.6): void {
    this.state = 'countdown';
    this.countdownRemaining = durationSeconds;
    this.ui.beginCountdown();
  }

  private updateCountdown(dt: number): void {
    this.countdownRemaining -= dt;
    this.ui.setCountdownText(
      this.countdownRemaining <= 0.35 ? 'GO!' : String(Math.max(1, Math.ceil(this.countdownRemaining))),
    );
    if (this.countdownRemaining > 0) return;
    this.state = 'playing';
    this.ui.endCountdown();
    this.accumulator = 0;
    this.previous = performance.now();
    if (this.session === 'online' && !this.net.clocksAreReady) {
      this.net.ensureClocks(this.simulation.currentTick);
    }
  }

  private updateCameraFocus(dt: number): void {
    if (this.human.alive) {
      this.cameraFocusId = this.human.id;
      this.killerFollowRemaining = 0;
      return;
    }
    this.killerFollowRemaining = Math.max(0, this.killerFollowRemaining - dt);
    const focus = this.simulation.players.find((player) => player.id === this.cameraFocusId);
    if (this.killerFollowRemaining <= 0 || !focus?.alive) this.cameraFocusId = this.human.id;
  }

  private syncAudioListener(): void {
    if (this.session === 'online' && this.cameraFocusId === this.net.localId) {
      const predicted = this.net.predictedLocalPosition();
      if (predicted) {
        this.audio.setListener(predicted, this.human.id);
        return;
      }
    }
    const focus = this.simulation.players.find((player) => player.id === this.cameraFocusId);
    this.audio.setListener(focus?.position ?? this.human.position, this.human.id);
  }

  private captureMouse(): void {
    void this.input.requestPointerLock().then((locked) => {
      if (!locked && this.state === 'playing') {
        this.pointerLockNotice = 'POINTER LOCK UNAVAILABLE · ABSOLUTE AIM ACTIVE';
        this.updateHud();
      }
    });
  }

  private onVisibilityChange(): void {
    this.accumulator = 0;
    this.previous = performance.now();
    this.inputEdges.reset();
    if (document.hidden) {
      if (this.session === 'online') this.net.suspend();
      else if (this.state === 'playing') this.pauseMatch();
      return;
    }
    if (this.session === 'online' && (this.state === 'playing' || this.state === 'paused' || this.state === 'countdown')) {
      this.net.resumeFromSuspension();
    }
  }
}
