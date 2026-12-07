import { Container, Graphics } from 'pixi.js';
import type { RenderPlayer } from '../presentation';
import type { AvatarTextureProvider } from '../avatar';
import type { LimbArtTextures } from '../../assets/limbs/limb-assets';
import { CharacterRig } from './CharacterRig';
import { HookView, type HookArtTextures } from './HookView';
import { PALETTE } from './palette';
import { PlayerEmoteView, type PlayerEmoteId } from './PlayerEmote';
import { PlayerPlate } from './PlayerPlate';
import { ShieldView } from './ShieldView';
import { StreakView, type StreakArtTextures } from './StreakView';

export class PlayerView {
  readonly container = new Container();
  private readonly hook: HookView;
  private readonly hookHandAnchor = { x: 0, y: 0 };
  readonly shield = new ShieldView();
  readonly streak: StreakView;
  private readonly rig: CharacterRig;
  private readonly plate = new PlayerPlate();
  private readonly emote = new PlayerEmoteView();
  private readonly chevron?: Graphics;
  private lastNow = 0;

  constructor(
    readonly playerId: number,
    readonly isSelf: boolean,
    avatarTextures: AvatarTextureProvider,
    hookTextures: HookArtTextures,
    limbTextures: LimbArtTextures,
    streakTextures: StreakArtTextures,
  ) {
    this.rig = new CharacterRig(avatarTextures, limbTextures);
    this.hook = new HookView(hookTextures, isSelf);
    this.streak = new StreakView(streakTextures);
    this.container.addChild(
      this.hook.container,
      this.streak.rear,
      this.shield,
      this.rig,
      this.streak.front,
      this.plate,
    );
    if (isSelf) {
      this.chevron = new Graphics()
        .moveTo(-7, 0).lineTo(7, 0).lineTo(0, 9)
        .fill(PALETTE.selfMarker).stroke({ color: PALETTE.ink, width: 2 });
      this.container.addChild(this.chevron);
    }
    this.container.addChild(this.emote);
  }

  onEvent(type: 'fire' | 'hit' | 'jump' | 'respawn' | 'shieldHit'): void {
    if (type === 'fire') this.rig.onFire();
    else if (type === 'hit') this.rig.onHit();
    else if (type === 'jump') this.rig.onJump();
    else if (type === 'respawn') {
      this.rig.onRespawn();
      this.emote.reset();
    }
    else if (type === 'shieldHit') this.shield.onHit();
  }

  onExplosion(): void { this.rig.onBlast(); }

  showEmote(id: PlayerEmoteId): void { this.emote.show(id); }

  reset(): void {
    this.emote.reset();
    this.hook.reset();
    this.shield.reset();
    this.streak.reset();
    this.lastNow = 0;
  }

  update(player: RenderPlayer, now: number, showRemotePlayerNames: boolean): void {
    const dt = this.lastNow > 0 ? Math.min(0.05, (now - this.lastNow) / 1000) : 1 / 60;
    this.lastNow = now;
    this.container.visible = player.alive;
    if (!player.alive) {
      this.emote.reset();
      return;
    }
    this.emote.update(dt);
    this.container.position.set(player.position.x, player.position.y);
    const shielded = player.invulnerability > 0;
    this.shield.update({ visible: shielded, remaining: player.invulnerability, now });
    this.streak.update({ streak: player.streak, alive: player.alive, velocity: player.velocity, now });

    const outlineColor = this.isSelf ? PALETTE.selfMarker : PALETTE.outline;
    this.rig.update(player, dt, now, player.color, outlineColor);
    this.rig.getHookHandAnchor(this.hookHandAnchor);
    this.hook.update(player, this.hookHandAnchor, now);
    this.plate.update(player, {
      showName: showRemotePlayerNames && !this.isSelf,
      shielded,
    });
    if (this.chevron) this.chevron.position.set(0, -80 + Math.sin(now / 280) * 4);
  }

  destroy(): void {
    this.rig.dispose();
    this.container.destroy({ children: true });
  }
}
