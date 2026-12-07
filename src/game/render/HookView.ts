import { Container, Graphics, GraphicsContext, Rectangle, Texture, TilingSprite } from 'pixi.js';
import type { Vec2 } from '@hookblast/game-core';
import type { RenderPlayer } from '../presentation';
import { hookColorFor, themeEffectPaletteFor, type ActiveHookPhase } from './equipmentColors';
import { PALETTE } from './palette';

export interface HookArtTextures {
  readonly rope: Texture;
}

export const KENNEY_HOOK_ROPE_FRAME = 'rope';
export const KENNEY_ROPE_CROP = Object.freeze({ x: 48, y: 0, width: 32, height: 128 });
export const KENNEY_ATLAS_UV_INSET = 1;

const ROPE_WIDTH = 12;
const ROPE_TILE_SCALE = ROPE_WIDTH / KENNEY_ROPE_CROP.width;
const HEAD_OUTLINE_CONTEXT = new GraphicsContext()
  .moveTo(-10, 0).lineTo(6, 0)
  .moveTo(3, 0).quadraticCurveTo(10, -1, 11, -10).lineTo(7, -7)
  .moveTo(3, 0).quadraticCurveTo(10, 1, 11, 10).lineTo(7, 7)
  .moveTo(5, 0).lineTo(14, 0)
  .stroke({ color: 0xffffff, width: 9, cap: 'round', join: 'round' });
const HEAD_FILL_CONTEXT = new GraphicsContext()
  .moveTo(-10, 0).lineTo(6, 0)
  .moveTo(3, 0).quadraticCurveTo(10, -1, 11, -10).lineTo(7, -7)
  .moveTo(3, 0).quadraticCurveTo(10, 1, 11, 10).lineTo(7, 7)
  .moveTo(5, 0).lineTo(14, 0)
  .stroke({ color: 0xffffff, width: 4.5, cap: 'round', join: 'round' });
const HEAD_HUB_OUTLINE_CONTEXT = new GraphicsContext().circle(-4, 0, 8).fill(0xffffff);
const HEAD_HUB_FILL_CONTEXT = new GraphicsContext().circle(-4, 0, 5.4).fill(0xffffff);
const BADGE_OUTLINE_CONTEXT = new GraphicsContext().circle(-4, 0, 4.7).fill(0xffffff);
const BADGE_FILL_CONTEXT = new GraphicsContext().circle(-4, 0, 3).fill(0xffffff);
const SELF_MARK_CONTEXT = new GraphicsContext().circle(-4, 0, 1.35).fill(0xffffff);

export function createHookRopeTexture(atlasFrame: Texture): Texture {
  const rawWidth = atlasFrame.frame.width + KENNEY_ATLAS_UV_INSET * 2;
  const rawHeight = atlasFrame.frame.height + KENNEY_ATLAS_UV_INSET * 2;
  if (rawWidth < KENNEY_ROPE_CROP.x + KENNEY_ROPE_CROP.width
    || rawHeight < KENNEY_ROPE_CROP.y + KENNEY_ROPE_CROP.height) {
    throw new Error('[HookView] Kenney rope frame is smaller than expected raw 128x128 frame');
  }
  return new Texture({
    source: atlasFrame.source,
    frame: new Rectangle(
      atlasFrame.frame.x - KENNEY_ATLAS_UV_INSET + KENNEY_ROPE_CROP.x,
      atlasFrame.frame.y - KENNEY_ATLAS_UV_INSET + KENNEY_ROPE_CROP.y,
      KENNEY_ROPE_CROP.width,
      KENNEY_ROPE_CROP.height,
    ),
    label: 'kenney-hook-rope-crop',
  });
}

/** Stable-geometry, normal-rendered grappling hook presentation. */
export class HookView {
  readonly container = new Container({ label: 'hook-view' });
  readonly rope: TilingSprite;
  readonly head = new Container({ label: 'hook-head' });
  readonly badge = new Container({ label: 'hook-owner-badge' });
  private readonly headOutline = new Graphics(HEAD_OUTLINE_CONTEXT);
  private readonly headFill = new Graphics(HEAD_FILL_CONTEXT);
  private readonly headHubOutline = new Graphics(HEAD_HUB_OUTLINE_CONTEXT);
  private readonly headHubFill = new Graphics(HEAD_HUB_FILL_CONTEXT);
  private readonly badgeOutline = new Graphics(BADGE_OUTLINE_CONTEXT);
  private readonly badgeFill = new Graphics(BADGE_FILL_CONTEXT);
  private readonly selfMark = new Graphics(SELF_MARK_CONTEXT);
  private lastPhase: ActiveHookPhase | 'idle' = 'idle';
  private phaseStartedAt = 0;

  constructor(textures: HookArtTextures, private readonly isSelf: boolean) {
    this.rope = new TilingSprite({
      texture: textures.rope,
      width: ROPE_WIDTH,
      height: 1,
      anchor: { x: 0.5, y: 0 },
      tileScale: { x: ROPE_TILE_SCALE, y: ROPE_TILE_SCALE },
      label: 'hook-rope',
    });
    this.headOutline.tint = PALETTE.cartoonInk;
    this.headFill.tint = PALETTE.cartoonCream;
    this.headHubOutline.tint = PALETTE.cartoonInk;
    this.headHubFill.tint = PALETTE.cartoonYellow;
    this.badgeOutline.tint = PALETTE.cartoonInk;
    this.selfMark.tint = PALETTE.selfMarker;
    this.selfMark.visible = isSelf;
    this.badge.addChild(this.badgeOutline, this.badgeFill, this.selfMark);
    this.head.addChild(this.headOutline, this.headFill, this.headHubOutline, this.headHubFill, this.badge);

    this.container.addChild(this.rope, this.head);
    this.container.visible = false;
  }

  update(player: RenderPlayer, handOrigin: Vec2, now: number): void {
    const activeHook = player.hook;
    const phase = activeHook?.phase ?? 'idle';
    this.container.visible = phase !== 'idle';
    if (!activeHook || phase === 'idle') {
      this.lastPhase = 'idle';
      return;
    }
    if (phase !== this.lastPhase) {
      this.lastPhase = phase;
      this.phaseStartedAt = now;
    }

    const hookX = activeHook.position.x - player.position.x;
    const hookY = activeHook.position.y - player.position.y;
    const lineX = hookX - handOrigin.x;
    const lineY = hookY - handOrigin.y;
    const distance = Math.hypot(lineX, lineY);
    const rotation = Math.atan2(lineY, lineX);

    this.rope.visible = distance > 2;
    this.rope.position.set(handOrigin.x, handOrigin.y);
    this.rope.rotation = rotation - Math.PI / 2;
    this.rope.setSize(ROPE_WIDTH, Math.max(1, distance));
    this.rope.alpha = phase === 'retracting' ? 0.72 : 1;
    this.rope.tilePosition.set(0, 0);

    const phaseAge = Math.max(0, now - this.phaseStartedAt);
    this.head.position.set(hookX, hookY);
    this.head.rotation = rotation;
    this.head.alpha = phase === 'retracting' ? 0.86 : 1;
    const theme = themeEffectPaletteFor(player.color);
    this.headFill.tint = hookColorFor(player.color, phase);
    this.headHubFill.tint = phase === 'retracting' ? theme.primary : theme.highlight;
    this.badgeFill.tint = theme.primary;
    this.selfMark.visible = this.isSelf;
    if (phase === 'flying') {
      const pop = Math.min(1, phaseAge / 140);
      const scale = 0.78 + 0.22 * (1 - Math.pow(1 - pop, 3));
      this.head.scale.set(scale);
      this.head.rotation += Math.sin(now / 90) * 0.035;
    } else if (phase === 'attached') {
      const settle = Math.max(0, 1 - phaseAge / 170);
      this.head.scale.set(1 + settle * 0.16, 1 - settle * 0.13);
    } else {
      const shrink = distance < 42 ? 0.68 + distance / 42 * 0.22 : 0.9;
      this.head.scale.set(shrink);
      this.head.rotation += Math.PI;
    }
  }

  reset(): void {
    this.lastPhase = 'idle';
    this.phaseStartedAt = 0;
    this.container.visible = false;
  }

  destroy(): void {
    this.container.destroy({ children: true });
  }
}
