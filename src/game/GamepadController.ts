import { length, normalize, PHYSICS_TUNING, type PlayerInput, type Vec2 } from '@hookblast/game-core';

export class GamepadController {
  private aim: Vec2 = { x: 1, y: 0 };

  read(index = 0): PlayerInput & { connected: boolean; active: boolean } {
    const pad = navigator.getGamepads?.()[index];
    if (!pad) return { moveX: 0, aimDirection: this.aim, aimDistance: PHYSICS_TUNING.hookLength, jump: false, fire: false, hook: false, connected: false, active: false };
    const rawMove = pad.axes[0] ?? 0;
    const moveX = Math.abs(rawMove) > 0.18 ? rawMove : 0;
    const stick = { x: pad.axes[2] ?? 0, y: pad.axes[3] ?? 0 };
    if (length(stick) > 0.24) this.aim = normalize(stick);
    const jump = Boolean(pad.buttons[0]?.pressed);
    const fire = (pad.buttons[7]?.value ?? 0) > 0.25;
    const hook = (pad.buttons[6]?.value ?? 0) > 0.25;
    return { moveX, aimDirection: this.aim, aimDistance: PHYSICS_TUNING.hookLength, jump, fire, hook, connected: true, active: Math.abs(moveX) > 0 || length(stick) > 0.24 || jump || fire || hook };
  }
}
