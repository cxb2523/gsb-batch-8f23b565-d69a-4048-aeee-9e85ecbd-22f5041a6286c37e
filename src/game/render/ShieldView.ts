import { Container, Graphics, GraphicsContext } from 'pixi.js';
import { PALETTE } from './palette';

const SHELL_FILL = new GraphicsContext()
  .roundPoly(0, 0, 1, 6, 0.13, -Math.PI / 6)
  .fill(0xffffff);

const SHELL_OUTLINE = new GraphicsContext()
  .roundPoly(0, 0, 1, 6, 0.13, -Math.PI / 6)
  .stroke({ color: 0xffffff, width: 0.14, join: 'round' });

const SHELL_INSET = new GraphicsContext()
  .roundPoly(0, 0, 0.88, 6, 0.12, -Math.PI / 6)
  .stroke({ color: 0xffffff, width: 0.075, join: 'round' });

const SHELL_GLINT = new GraphicsContext()
  .moveTo(-0.53, -0.38)
  .quadraticCurveTo(-0.61, -0.08, -0.52, 0.12)
  .stroke({ color: 0xffffff, width: 0.09, cap: 'round' })
  .moveTo(-0.39, -0.57)
  .lineTo(-0.29, -0.63)
  .stroke({ color: 0xffffff, width: 0.08, cap: 'round' });

export interface ShieldViewState {
  visible: boolean;
  remaining: number;
  now: number;
}

export class ShieldView extends Container {
  readonly fill = new Graphics(SHELL_FILL);
  readonly outline = new Graphics(SHELL_OUTLINE);
  readonly inset = new Graphics(SHELL_INSET);
  readonly glint = new Graphics(SHELL_GLINT);
  private wasVisible = false;
  private entryAge = 1;
  private hitAge = 1;
  private lastNow = 0;

  constructor() {
    super({ label: 'player-shield' });
    this.fill.label = 'player-shield-fill';
    this.outline.label = 'player-shield-outline';
    this.inset.label = 'player-shield-inset';
    this.glint.label = 'player-shield-glint';
    this.fill.tint = PALETTE.shieldMain;
    this.fill.alpha = 0.14;
    this.outline.tint = PALETTE.cartoonInk;
    this.inset.tint = PALETTE.shieldHighlight;
    this.glint.tint = PALETTE.cartoonCream;
    this.addChild(this.fill, this.outline, this.inset, this.glint);
    this.visible = false;
  }

  onHit(): void {
    if (this.visible) this.hitAge = 0;
  }

  reset(): void {
    this.visible = false;
    this.wasVisible = false;
    this.entryAge = 1;
    this.hitAge = 1;
    this.lastNow = 0;
  }

  update(state: ShieldViewState): void {
    const dt = this.lastNow > 0 ? Math.min(0.05, Math.max(0, state.now - this.lastNow) / 1000) : 1 / 60;
    this.lastNow = state.now;
    this.visible = state.visible;
    if (!state.visible) {
      this.wasVisible = false;
      return;
    }
    if (!this.wasVisible) this.entryAge = 0;
    this.wasVisible = true;
    this.entryAge = Math.min(1, this.entryAge + dt / 0.2);
    this.hitAge = Math.min(1, this.hitAge + dt / 0.18);

    const entry = 1 - Math.pow(1 - this.entryAge, 3);
    const pop = 0.76 + entry * 0.24 + Math.sin(this.entryAge * Math.PI) * 0.08;
    const breathe = 1 + Math.sin(state.now / 240) * 0.018;
    const hitSquash = this.hitAge < 1 ? Math.sin(this.hitAge * Math.PI) * 0.08 : 0;
    this.scale.set(38 * pop * breathe * (1 + hitSquash), 42 * pop / breathe * (1 - hitSquash * 0.65));

    const expiry = state.remaining < 0.25
      ? 0.58 + Math.abs(Math.sin(state.now / 72)) * 0.42
      : 1;
    this.alpha = expiry;
  }
}
