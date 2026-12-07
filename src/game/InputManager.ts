import type { PlayerInput, Vec2 } from '@hookblast/game-core';
import { GamepadController } from './GamepadController';
import { KeyboardMouseController } from './KeyboardMouseController';

export class InputManager {
  private controller: KeyboardMouseController | null = null;
  private readonly gamepad = new GamepadController();
  private wasConfirming = false;

  init(
    canvas: HTMLCanvasElement,
    screenToWorld: (point: Vec2) => Vec2,
    screenDeltaToWorld: (delta: Vec2) => Vec2,
  ): void {
    this.controller = new KeyboardMouseController(canvas, screenToWorld, screenDeltaToWorld);
  }

  getLatestInput(aimOrigin: Vec2): PlayerInput {
    const keyboard = this.requireController().read(aimOrigin);
    const gamepad = this.gamepad.read();
    return gamepad.active
      ? gamepad
      : {
          ...keyboard,
          fire: keyboard.fire || gamepad.fire,
          hook: keyboard.hook || gamepad.hook,
          jump: keyboard.jump || gamepad.jump,
          moveX: Math.abs(keyboard.moveX) > Math.abs(gamepad.moveX) ? keyboard.moveX : gamepad.moveX,
        };
  }

  /** Rising edge of gamepad confirm (A / jump). */
  pollConfirmPressed(): boolean {
    const jump = this.gamepad.read().jump;
    const pressed = jump && !this.wasConfirming;
    this.wasConfirming = jump;
    return pressed;
  }

  isGamepadConnected(): boolean {
    return this.gamepad.read().connected;
  }

  setSensitivity(value: number): void {
    this.requireController().setSensitivity(value);
  }

  resetAim(direction?: Vec2, distance?: number): void {
    this.requireController().resetAim(direction, distance);
  }

  onPointerLockChange(handler: (locked: boolean) => void): void {
    this.requireController().onPointerLockChange(handler);
  }

  onPointerLockError(handler: () => void): void {
    this.requireController().onPointerLockError(handler);
  }

  isPointerLocked(): boolean {
    return this.requireController().isPointerLocked();
  }

  requestPointerLock(): Promise<boolean> {
    return this.requireController().requestPointerLock();
  }

  releasePointerLock(): void {
    this.requireController().releasePointerLock();
  }

  private requireController(): KeyboardMouseController {
    if (!this.controller) throw new Error('InputManager not initialized');
    return this.controller;
  }
}
