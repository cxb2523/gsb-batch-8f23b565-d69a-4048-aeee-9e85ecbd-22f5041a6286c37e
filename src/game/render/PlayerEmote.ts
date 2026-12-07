import { Container, Graphics, GraphicsContext } from 'pixi.js';
import { PALETTE } from './palette';

interface EmoteDefinition {
  readonly duration: number;
}

const EMOTE_Y = -108;
const EMOTE_DURATION = 0.82;
const EMOTE_PINK = 0xf17575;
const EMOTE_BLUE = 0x8fcaf0;

const STICKER_POINTS = [
  { x: -25, y: -17, radius: 9 },
  { x: -8, y: -22, radius: 9 },
  { x: 18, y: -20, radius: 10 },
  { x: 27, y: -8, radius: 8 },
  { x: 25, y: 12, radius: 9 },
  { x: 10, y: 20, radius: 8 },
  { x: -16, y: 20, radius: 9 },
  { x: -28, y: 8, radius: 9 },
  { x: -29, y: -8, radius: 8 },
];

const STICKER_SHADOW = new GraphicsContext()
  .poly([-7, 17, 1, 30, 8, 17], true).fill(PALETTE.cartoonSmoke)
  .roundShape(STICKER_POINTS, 8).fill(PALETTE.cartoonSmoke);

const STICKER = new GraphicsContext()
  .poly([-7, 16, 0, 29, 8, 16], true)
  .fill(PALETTE.cartoonCream)
  .stroke({ color: PALETTE.cartoonInk, width: 4.5, cap: 'round', join: 'round' })
  .roundShape(STICKER_POINTS, 8)
  .fill(PALETTE.cartoonCream)
  .stroke({ color: PALETTE.cartoonInk, width: 4.5, cap: 'round', join: 'round' });

const HAPPY_FACE = new GraphicsContext()
  .moveTo(-15, -5).quadraticCurveTo(-10, -11, -4, -5)
  .stroke({ color: PALETTE.cartoonInk, width: 3.4, cap: 'round' })
  .moveTo(4, -5).quadraticCurveTo(10, -11, 15, -5)
  .stroke({ color: PALETTE.cartoonInk, width: 3.4, cap: 'round' })
  .moveTo(-12, 4).quadraticCurveTo(0, 17, 12, 4)
  .stroke({ color: PALETTE.cartoonInk, width: 4, cap: 'round' })
  .ellipse(-17, 5, 3.5, 2.3).ellipse(17, 5, 3.5, 2.3).fill(EMOTE_PINK);

const GRIN_FACE = new GraphicsContext()
  .circle(-10, -6, 3.3).circle(10, -6, 3.3).fill(PALETTE.cartoonInk)
  .roundRect(-15, 2, 30, 14, 6)
  .fill(PALETTE.selfMarker)
  .stroke({ color: PALETTE.cartoonInk, width: 3.2, join: 'round' })
  .moveTo(-10, 9).lineTo(10, 9)
  .stroke({ color: PALETTE.cartoonInk, width: 2, cap: 'round' })
  .circle(-19, 4, 3).circle(19, 4, 3).fill(PALETTE.cartoonYellow);

const LAUGH_FACE = new GraphicsContext()
  .moveTo(-15, -5).lineTo(-10, -10).lineTo(-4, -5)
  .stroke({ color: PALETTE.cartoonInk, width: 3.4, cap: 'round', join: 'round' })
  .moveTo(4, -5).lineTo(10, -10).lineTo(15, -5)
  .stroke({ color: PALETTE.cartoonInk, width: 3.4, cap: 'round', join: 'round' })
  .ellipse(0, 7, 12, 10).fill(PALETTE.cartoonInk)
  .ellipse(0, 11, 6.5, 3.5).fill(EMOTE_PINK)
  .moveTo(-19, -1).quadraticCurveTo(-24, 4, -21, 9)
  .stroke({ color: EMOTE_BLUE, width: 3.5, cap: 'round' })
  .moveTo(19, -1).quadraticCurveTo(24, 4, 21, 9)
  .stroke({ color: EMOTE_BLUE, width: 3.5, cap: 'round' });

export const PLAYER_EMOTES = {
  happy: { duration: EMOTE_DURATION },
  grin: { duration: EMOTE_DURATION },
  laugh: { duration: EMOTE_DURATION },
} as const satisfies Record<string, EmoteDefinition>;

export type PlayerEmoteId = keyof typeof PLAYER_EMOTES;

export const PLAYER_EMOTE_IDS = Object.keys(PLAYER_EMOTES) as PlayerEmoteId[];

export interface PlayerEmotePose {
  readonly visible: boolean;
  readonly alpha: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly rotation: number;
  readonly y: number;
}

const HIDDEN_POSE: PlayerEmotePose = {
  visible: false,
  alpha: 0,
  scaleX: 0.8,
  scaleY: 0.58,
  rotation: -0.06,
  y: EMOTE_Y,
};

export function randomPlayerEmote(random: () => number = Math.random): PlayerEmoteId {
  const index = Math.min(PLAYER_EMOTE_IDS.length - 1, Math.floor(Math.max(0, random()) * PLAYER_EMOTE_IDS.length));
  return PLAYER_EMOTE_IDS[index]!;
}

export function playerEmotePose(age: number, duration: number): PlayerEmotePose {
  if (age < 0 || age >= duration) return HIDDEN_POSE;
  const intro = Math.min(1, age / 0.13);
  const outro = Math.min(1, (duration - age) / 0.18);
  const introOffset = intro - 1;
  const settle = 1 + 2.25 * introOffset ** 3 + 1.25 * introOffset ** 2;
  return {
    visible: true,
    alpha: Math.min(1, intro * 2) * outro,
    scaleX: 0.8 + 0.2 * settle,
    scaleY: 0.58 + 0.42 * settle,
    rotation: intro >= 1 ? 0 : -0.06 * (1 - intro),
    y: EMOTE_Y - (1 - outro) * 8,
  };
}

/** Stable-geometry Kenney speech sticker. Only visibility and transforms change at runtime. */
export class PlayerEmoteView extends Container {
  private readonly faces: Record<PlayerEmoteId, Graphics>;
  private activeId: PlayerEmoteId | undefined;
  private age = 0;

  constructor() {
    super();
    this.label = 'player-emote';
    this.visible = false;

    const shadow = new Graphics(STICKER_SHADOW);
    shadow.label = 'emote-sticker-shadow';
    shadow.position.set(4, 5);
    const sticker = new Graphics(STICKER);
    sticker.label = 'emote-sticker';
    const happy = new Graphics(HAPPY_FACE);
    happy.label = 'emote-face-happy';
    const grin = new Graphics(GRIN_FACE);
    grin.label = 'emote-face-grin';
    const laugh = new Graphics(LAUGH_FACE);
    laugh.label = 'emote-face-laugh';
    this.faces = { happy, grin, laugh };

    happy.visible = false;
    grin.visible = false;
    laugh.visible = false;
    this.addChild(shadow, sticker, happy, grin, laugh);
  }

  show(id: PlayerEmoteId): void {
    if (this.activeId !== undefined) this.faces[this.activeId].visible = false;
    this.activeId = id;
    this.age = 0;
    this.faces[id].visible = true;
    this.visible = true;
  }

  update(dt: number): void {
    if (this.activeId === undefined) return;
    this.age += Math.max(0, dt);
    const pose = playerEmotePose(this.age, PLAYER_EMOTES[this.activeId].duration);
    this.visible = pose.visible;
    this.alpha = pose.alpha;
    this.scale.set(pose.scaleX, pose.scaleY);
    this.rotation = pose.rotation;
    this.position.set(0, pose.y);
    if (!pose.visible) {
      this.faces[this.activeId].visible = false;
      this.activeId = undefined;
    }
  }

  reset(): void {
    if (this.activeId !== undefined) this.faces[this.activeId].visible = false;
    this.activeId = undefined;
    this.age = 0;
    this.visible = false;
  }
}
