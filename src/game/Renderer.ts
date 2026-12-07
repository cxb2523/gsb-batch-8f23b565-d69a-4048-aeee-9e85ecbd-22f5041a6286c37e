import 'pixi.js/prepare';
import { Application, Container, Graphics, Rectangle, Text, TextStyle } from 'pixi.js';
import { AdvancedBloomFilter } from 'pixi-filters';
import type { Vec2 } from '@hookblast/game-core';
import {
  calculateCrosshairPosition,
  calculateSpeedZoom,
  calculateViewTransform,
  createCameraShake,
  sampleCameraShake,
  screenDeltaToWorld,
  screenToWorld,
  smoothCameraZoom,
  updateCameraShake,
  updateVisibleWorldBounds,
  worldToScreen,
  type CameraShake,
  type ViewTransform,
} from './viewMath';
import { ArenaView } from './render/ArenaView';
import { ArenaBackdrop, HOOKCRYPT_STONE_FRAME } from './render/ArenaBackdrop';
import { applyCameraImpulse } from './render/cameraImpulses';
import { EffectsLayer } from './render/EffectsLayer';
import { GrenadeView } from './render/GrenadeView';
import { PlayerView } from './render/PlayerView';
import { AvatarTextureCache } from './avatar';
import { automaticPlayerEmoteFor } from './render/automaticPlayerEmote';
import type { RenderEvent, RenderFrame, RenderScene } from './presentation';
import type { QualityTier } from './performance/AdaptiveQuality';
import { getKenneyTileTexture, loadKenneyTilesSheet } from '../assets/kenney/tile-assets';
import type { GrenadeArtTextures } from './render/GrenadeView';
import { loadLimbArtTextures, type LimbArtTextures } from '../assets/limbs/limb-assets';
import {
  createHookRopeTexture,
  KENNEY_HOOK_ROPE_FRAME,
  type HookArtTextures,
} from './render/HookView';
import { CrosshairView } from './render/CrosshairView';
import {
  createStreakGlowTexture,
  type StreakArtTextures,
} from './render/StreakView';

export interface RenderOptions {
  showCrosshair?: boolean;
  cameraShakeEnabled?: boolean;
  cameraZoom?: number;
  speedZoomEnabled?: boolean;
  selfId?: number;
  showRemotePlayerNames?: boolean;
}

export interface RendererQualityInfo {
  tier: QualityTier;
  effectiveDpr: number;
  bloomQuality: number;
  bloomResolution: number;
  particleLimit: number;
}

const VIEW_WIDTH = 1250;
const VIEW_HEIGHT = 760;

export class GameRenderer {
  private readonly avatarTextures = new AvatarTextureCache();
  readonly app = new Application();
  private readonly backdrop = new ArenaBackdrop();
  private readonly world = new Container();
  private readonly arenaView = new ArenaView();
  private readonly playerLayer = new Container();
  private readonly glowLayer = new Container();
  private readonly grenadeLayer = new Container();
  private readonly effects = new EffectsLayer();
  private readonly crosshair = new CrosshairView();
  private readonly arenaLabel = new Text({
    text: '',
    style: new TextStyle({ fontFamily: 'Chakra Petch', fontSize: 22, fontWeight: '700', fill: '#6cf6ff', letterSpacing: 3 }),
  });
  private readonly playerViews = new Map<number, PlayerView>();
  private readonly grenadeViews = new Map<number, GrenadeView>();
  private readonly playerColors = new Map<number, number>();
  private readonly seenPlayers = new Set<number>();
  private readonly seenGrenades = new Set<number>();
  private grenadeArtTextures?: GrenadeArtTextures;
  private hookArtTextures?: HookArtTextures;
  private limbArtTextures?: LimbArtTextures;
  private streakArtTextures?: StreakArtTextures;
  private readonly hitmark = new Graphics();
  private hitmarkAge = 1;
  private viewTransform: ViewTransform = calculateViewTransform({ x: 1, y: 1 }, { x: 0, y: 0 }, 1);
  private shake: CameraShake = createCameraShake();
  private lastFocusPosition: Vec2 = { x: 0, y: 0 };
  private lastFocusId = -1;
  private cameraZoom = 1;
  private readonly bloom = new AdvancedBloomFilter({ threshold: 0.35, bloomScale: 1.1, brightness: 1.05, blur: 5, quality: 4 });
  private readonly bloomFilters = [this.bloom];
  private readonly glowFilterArea = new Rectangle();
  private readonly qualityInfo: RendererQualityInfo = {
    tier: 'high', effectiveDpr: 1, bloomQuality: 4, bloomResolution: 0.75, particleLimit: 600,
  };

  async init(host: HTMLElement): Promise<void> {
    await this.app.init({
      resizeTo: window,
      preference: ['webgl'],
      webgl: { preferWebGLVersion: 2 },
      powerPreference: 'high-performance',
      antialias: false,
      background: '#080b1b',
      backgroundAlpha: 1,
      resolution: Math.min(devicePixelRatio, 2),
      autoDensity: true,
      sharedTicker: false,
      gcActive: false,
    });
    const [kenneySheet, limbArtTextures] = await Promise.all([
      loadKenneyTilesSheet(),
      loadLimbArtTextures(),
      document.fonts.load('700 11px Fredoka'),
    ]);
    this.grenadeArtTextures = {
      idle: getKenneyTileTexture(kenneySheet, 'bomb'),
      active: getKenneyTileTexture(kenneySheet, 'bomb_active'),
    };
    this.hookArtTextures = {
      rope: createHookRopeTexture(getKenneyTileTexture(kenneySheet, KENNEY_HOOK_ROPE_FRAME)),
    };
    this.limbArtTextures = limbArtTextures;
    this.streakArtTextures = { glow: createStreakGlowTexture(this.app.renderer) };
    this.arenaView.init({
      deathTextures: {
        top: getKenneyTileTexture(kenneySheet, 'lava_top'),
        body: getKenneyTileTexture(kenneySheet, 'lava'),
      },
    });
    this.backdrop.init(this.app.renderer, {
      hookcryptStone: getKenneyTileTexture(kenneySheet, HOOKCRYPT_STONE_FRAME),
    });
    host.appendChild(this.app.canvas);
    host.appendChild(this.crosshair.element);
    this.effects.init(this.app.renderer);
    GameRenderer.drawHitmark(this.hitmark);
    this.glowLayer.filters = this.bloomFilters;
    this.glowLayer.filterArea = this.glowFilterArea;
    this.glowLayer.addChild(this.effects);
    this.arenaLabel.position.set(55, 55);
    this.world.addChild(
      this.arenaView,
      this.playerLayer,
      this.grenadeLayer,
      this.arenaView.deathOverlayLayer,
      this.effects.cartoonLayer,
      this.glowLayer,
      this.effects.deathOverlayLayer,
      this.hitmark,
      this.arenaLabel,
    );
    this.app.stage.addChild(this.backdrop, this.world);
    this.setQuality('high');
    await this.app.renderer.prepare.upload(this.app.stage);
  }

  screenToWorld(point: Vec2): Vec2 {
    return screenToWorld(this.viewTransform, point);
  }

  screenDeltaToWorld(delta: Vec2): Vec2 {
    return screenDeltaToWorld(this.viewTransform, delta);
  }

  reset(): void {
    this.effects.clear();
    for (const view of this.playerViews.values()) view.reset();
    this.shake = createCameraShake();
    this.hitmarkAge = 1;
    this.hitmark.visible = false;
    this.cameraZoom = 1;
  }

  setQuality(tier: QualityTier): void {
    const settings = tier === 'high'
      ? { dpr: 2, bloomQuality: 4, bloomResolution: 0.75, particles: 600 }
      : tier === 'balanced'
        ? { dpr: 1.5, bloomQuality: 2, bloomResolution: 0.5, particles: 400 }
        : { dpr: 1, bloomQuality: 1, bloomResolution: 0.5, particles: 250 };
    const resolution = Math.min(devicePixelRatio, settings.dpr);
    if (this.app.renderer.resolution !== resolution) {
      this.app.renderer.resolution = resolution;
      this.app.resize();
    }
    this.bloom.quality = settings.bloomQuality;
    this.bloom.resolution = settings.bloomResolution;
    this.effects.setParticleLimit(settings.particles);
    this.qualityInfo.tier = tier;
    this.qualityInfo.effectiveDpr = resolution;
    this.qualityInfo.bloomQuality = settings.bloomQuality;
    this.qualityInfo.bloomResolution = settings.bloomResolution;
    this.qualityInfo.particleLimit = settings.particles;
  }

  getQualityInfo(): Readonly<RendererQualityInfo> {
    return this.qualityInfo;
  }

  destroy(): void {
    for (const view of this.playerViews.values()) view.destroy();
    for (const view of this.grenadeViews.values()) view.destroy();
    this.playerViews.clear();
    this.grenadeViews.clear();
    this.crosshair.element.remove();
    this.streakArtTextures?.glow.destroy(true);
    this.streakArtTextures = undefined;
    this.app.destroy({ removeView: true }, { children: true });
  }

  render(scene: RenderScene, frame: RenderFrame, options: RenderOptions = {}, dt = 1 / 60): void {
    this.flushPendingEvents(frame.events);
    this.backdrop.sync(scene.arena);
    this.arenaView.sync(scene.arena);
    if (this.arenaLabel.text !== scene.arena.name) this.arenaLabel.text = scene.arena.name;

    this.shake = updateCameraShake(this.shake, dt, options.cameraShakeEnabled ?? true);

    const baseScale = Math.min(this.app.screen.width / VIEW_WIDTH, this.app.screen.height / VIEW_HEIGHT) * (options.cameraZoom ?? 1);
    const selfId = options.selfId ?? frame.focusId;
    const self = frame.players.find((player) => player.id === selfId);
    const focus = frame.players.find((player) => player.id === frame.focusId);
    // Snapshot/prediction presentation already owns reconciliation. Camera,
    // avatar, hook, and crosshair consume that exact canonical pose.
    const focusPosition = focus?.position ?? { x: scene.arena.width / 2, y: scene.arena.height / 2 };
    const focusVelocity = focus?.alive ? focus.velocity : { x: 0, y: 0 };
    const focusSpeed = focus?.alive ? Math.hypot(focusVelocity.x, focusVelocity.y) : 0;
    const targetZoom = options.speedZoomEnabled ?? true ? calculateSpeedZoom(baseScale, focusSpeed) : baseScale;
    this.cameraZoom = smoothCameraZoom(this.cameraZoom, targetZoom, dt);
    this.lastFocusPosition = focusPosition;
    this.lastFocusId = frame.focusId;
    this.viewTransform = calculateViewTransform(
      { x: this.app.screen.width, y: this.app.screen.height },
      focusPosition,
      this.cameraZoom,
      sampleCameraShake(this.shake),
    );
    this.world.pivot.set(this.viewTransform.pivotX, this.viewTransform.pivotY);
    this.world.position.set(this.viewTransform.centerX, this.viewTransform.centerY);
    this.world.scale.set(this.viewTransform.scale);
    this.world.rotation = this.viewTransform.rotation;
    const viewport = { x: this.app.screen.width, y: this.app.screen.height };
    updateVisibleWorldBounds(this.viewTransform, viewport, this.glowFilterArea, 64);
    const now = performance.now();
    this.backdrop.updateCamera(this.viewTransform, viewport);
    this.arenaView.updateCamera(this.viewTransform, viewport, now / 1000);
    const playerColors = this.playerColors;
    const seenPlayers = this.seenPlayers;
    playerColors.clear();
    seenPlayers.clear();
    for (const player of frame.players) {
      playerColors.set(player.id, player.color);
      seenPlayers.add(player.id);
      let view = this.playerViews.get(player.id);
      const isSelf = player.id === selfId;
      if (view && view.isSelf !== isSelf) {
        view.destroy();
        this.playerViews.delete(player.id);
        view = undefined;
      }
      if (!view) {
        if (!this.hookArtTextures) throw new Error('[GameRenderer] hook textures unavailable before init');
        if (!this.limbArtTextures) throw new Error('[GameRenderer] limb textures unavailable before init');
        if (!this.streakArtTextures) throw new Error('[GameRenderer] streak textures unavailable before init');
        view = new PlayerView(
          player.id,
          isSelf,
          this.avatarTextures,
          this.hookArtTextures,
          this.limbArtTextures,
          this.streakArtTextures,
        );
        this.playerViews.set(player.id, view);
        this.playerLayer.addChild(view.container);
      }
      view.update(player, now, options.showRemotePlayerNames ?? false);
    }
    for (const [id, view] of this.playerViews) {
      if (!seenPlayers.has(id)) {
        view.destroy();
        this.playerViews.delete(id);
      }
    }

    const seenGrenades = this.seenGrenades;
    seenGrenades.clear();
    for (const grenade of frame.grenades) {
      seenGrenades.add(grenade.id);
      let view = this.grenadeViews.get(grenade.id);
      if (!view) {
        if (!this.grenadeArtTextures) throw new Error('[GameRenderer] grenade textures unavailable before init');
        view = new GrenadeView(this.grenadeArtTextures);
        this.grenadeViews.set(grenade.id, view);
        this.grenadeLayer.addChild(view.trail, view.core);
      }
      view.update(grenade, now, playerColors.get(grenade.ownerId), grenade.ownerId === selfId);
    }
    for (const [id, view] of this.grenadeViews) {
      if (!seenGrenades.has(id)) {
        view.destroy();
        this.grenadeViews.delete(id);
      }
    }

    this.effects.emitAmbientDust(focusPosition, dt);
    this.effects.update(dt);

    const crosshairPlayer = self;
    const crosshairVisible = Boolean(options.showCrosshair && crosshairPlayer?.alive);
    if (crosshairVisible && crosshairPlayer) {
      const position = calculateCrosshairPosition(crosshairPlayer.position, crosshairPlayer.aimDirection, crosshairPlayer.aimDistance);
      const screen = worldToScreen(this.viewTransform, position);
      this.crosshair.update({ visible: true, x: screen.x, y: screen.y });
      this.hitmark.position.set(position.x, position.y);
    } else {
      this.crosshair.update({ visible: false, x: 0, y: 0 });
    }
    this.hitmarkAge = Math.min(1, this.hitmarkAge + dt / 0.16);
    this.hitmark.visible = this.hitmarkAge < 1;
    if (this.hitmark.visible) {
      this.hitmark.alpha = 1 - this.hitmarkAge;
      const spread = 1 + this.hitmarkAge * 0.9;
      this.hitmark.scale.set(spread);
    }
  }

  private flushPendingEvents(events: readonly RenderEvent[]): void {
    for (const resolved of events) {
      const event = resolved.event;
      this.effects.handleEvent(resolved);
      if ('playerId' in event) {
        const view = this.playerViews.get(event.playerId);
        if (view && (event.type === 'fire' || event.type === 'hit' || event.type === 'jump' || event.type === 'respawn' || event.type === 'shieldHit')) {
          view.onEvent(event.type);
        }
      }
      if (event.type === 'explosion') {
        for (const playerId of resolved.affectedPlayerIds ?? []) this.playerViews.get(playerId)?.onExplosion();
      }
      const emote = automaticPlayerEmoteFor(event);
      if (emote) this.playerViews.get(emote.playerId)?.showEmote(emote.emoteId);
      const impulse = applyCameraImpulse(this.shake, event, this.lastFocusId, this.lastFocusPosition);
      this.shake = impulse.shake;
      if (impulse.hitmark) this.hitmarkAge = 0;
    }
  }

  private static drawHitmark(graphics: Graphics): void {
    for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
      graphics
        .moveTo(dx * 6, dy * 6)
        .lineTo(dx * 14, dy * 14)
        .stroke({ color: '#07111f', width: 6 })
        .moveTo(dx * 6, dy * 6)
        .lineTo(dx * 14, dy * 14)
        .stroke({ color: '#ffffff', width: 2.5 });
    }
  }
}
