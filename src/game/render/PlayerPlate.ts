import { Container, Graphics, GraphicsContext, Sprite, Text, Texture } from 'pixi.js';
import type { RenderPlayer } from '../presentation';
import { PALETTE } from './palette';
import { healthColorFor } from './equipmentColors';

const NAME_PILL_WIDTH = 106;
const NAME_TEXT_MAX_WIDTH = 78;
const HEALTH_WIDTH = 46;

export function playerNameScaleFor(name: string): number {
  let estimatedWidth = 0;
  for (let index = 0; index < name.length; index += 1) {
    const character = name[index];
    if (/[ilI1.,']/u.test(character)) estimatedWidth += 3.2;
    else if (/[MW@#%&]/u.test(character)) estimatedWidth += 9;
    else if (/[A-Z]/u.test(character)) estimatedWidth += 6.9;
    else estimatedWidth += 5.8;
  }
  return estimatedWidth > NAME_TEXT_MAX_WIDTH ? NAME_TEXT_MAX_WIDTH / estimatedWidth : 1;
}

const NAME_PILL = new GraphicsContext()
  .roundRect(-NAME_PILL_WIDTH / 2, -18, NAME_PILL_WIDTH, 20, 7)
  .fill(PALETTE.cartoonInk)
  .roundRect(-NAME_PILL_WIDTH / 2, -20, NAME_PILL_WIDTH, 20, 7)
  .fill(PALETTE.cartoonCream)
  .stroke({ color: PALETTE.cartoonInk, width: 3 });

const HEALTH_TRACK = new GraphicsContext()
  .roundRect(-26, 2, 52, 10, 5)
  .fill(PALETTE.cartoonInk)
  .roundRect(-23, 5, HEALTH_WIDTH, 4, 2)
  .fill(PALETTE.cartoonSmokeLight);

const MARKER_OUTER = new GraphicsContext().circle(0, 0, 6).fill(PALETTE.cartoonInk);
const MARKER_INNER = new GraphicsContext().circle(0, 0, 3.5).fill(0xffffff);

const SHIELD_BADGE = new GraphicsContext()
  .roundShape([
    { x: -21, y: -7, radius: 3 }, { x: 21, y: -7, radius: 3 },
    { x: 19, y: 4, radius: 3 }, { x: 0, y: 9, radius: 3 }, { x: -19, y: 4, radius: 3 },
  ], 3)
  .fill(PALETTE.cartoonInk)
  .roundShape([
    { x: -20, y: -9, radius: 3 }, { x: 20, y: -9, radius: 3 },
    { x: 18, y: 2, radius: 3 }, { x: 0, y: 7, radius: 3 }, { x: -18, y: 2, radius: 3 },
  ], 3)
  .fill(PALETTE.shieldMain)
  .stroke({ color: PALETTE.cartoonInk, width: 2, join: 'round' });

export interface PlayerPlateState {
  showName: boolean;
  shielded: boolean;
}

export class PlayerPlate extends Container {
  private readonly namePill = new Container();
  private readonly nameText: Text;
  private readonly ownerMarker = new Graphics(MARKER_INNER);
  private readonly healthFill = new Sprite(Texture.WHITE);
  private readonly shieldBadge = new Container();
  private lastName = '';

  constructor() {
    super();
    this.label = 'player-plate';
    this.position.set(0, -52);

    const nameBackground = new Graphics(NAME_PILL);
    nameBackground.label = 'player-name-background';
    const markerOutline = new Graphics(MARKER_OUTER);
    markerOutline.position.set(-43, -10);
    this.ownerMarker.label = 'player-name-color';
    this.ownerMarker.position.set(-43, -10);
    this.nameText = new Text({
      text: '',
      style: {
        fontFamily: 'Fredoka',
        fontSize: 11,
        fontWeight: '700',
        fill: PALETTE.cartoonInk,
      },
    });
    this.nameText.label = 'player-name';
    this.nameText.anchor.set(0.5);
    this.nameText.position.set(5, -10);
    this.namePill.label = 'player-nameplate';
    this.namePill.addChild(nameBackground, markerOutline, this.ownerMarker, this.nameText);

    const healthBar = new Container();
    healthBar.label = 'player-health-bar';
    const healthTrack = new Graphics(HEALTH_TRACK);
    healthTrack.label = 'player-health-track';
    this.healthFill.label = 'player-health-fill';
    this.healthFill.anchor.set(0, 0.5);
    this.healthFill.position.set(-23, 7);
    this.healthFill.width = HEALTH_WIDTH;
    this.healthFill.height = 4;
    healthBar.addChild(healthTrack, this.healthFill);

    const shieldBackground = new Graphics(SHIELD_BADGE);
    const shieldText = new Text({
      text: 'SHIELD',
      style: {
        fontFamily: 'Fredoka',
        fontSize: 7,
        fontWeight: '700',
        fill: PALETTE.cartoonInk,
      },
    });
    shieldText.anchor.set(0.5);
    shieldText.position.y = -0.5;
    this.shieldBadge.label = 'player-shield-badge';
    this.shieldBadge.position.set(48, 7);
    this.shieldBadge.addChild(shieldBackground, shieldText);

    this.addChild(this.namePill, healthBar, this.shieldBadge);
  }

  update(player: RenderPlayer, state: PlayerPlateState): void {
    this.namePill.visible = state.showName;
    this.shieldBadge.visible = state.shielded;
    this.ownerMarker.tint = player.color;

    if (player.name !== this.lastName) {
      this.nameText.text = player.name;
      this.nameText.scale.set(playerNameScaleFor(player.name));
      this.lastName = player.name;
    }

    const health = Math.max(0, Math.min(1, player.health / 100));
    this.healthFill.visible = health > 0;
    this.healthFill.tint = healthColorFor(player.color, player.health);
    this.healthFill.width = HEALTH_WIDTH * health;
  }
}
