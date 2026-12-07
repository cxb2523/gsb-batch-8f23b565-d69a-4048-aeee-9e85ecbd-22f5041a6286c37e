import { PHYSICS_TUNING, type PlayerInput, type Vec2 } from '@hookblast/game-core';
import { resolvePointerAim, updateRelativeAim, type ResolvedAim } from './viewMath';

export class KeyboardMouseController {
  private readonly keys = new Set<string>();
  private pointer = { x: 0, y: 0 };
  private relativeAim: ResolvedAim = { direction: { x: 1, y: 0 }, distance: PHYSICS_TUNING.hookLength };
  private sensitivity = 1;
  private fire = false;
  private hook = false;
  private locked = false;
  private lockFailed = false;
  private lockChangeHandler?: (locked: boolean) => void;
  private lockErrorHandler?: () => void;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly screenToWorld: (point: Vec2) => Vec2,
    private readonly screenDeltaToWorld: (delta: Vec2) => Vec2,
  ) {
    window.addEventListener('keydown', (e) => { this.keys.add(e.code); if (['Space', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault(); });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    canvas.addEventListener('pointermove', (e) => {
      if (this.locked) {
        const worldDelta = this.screenDeltaToWorld({ x: e.movementX * this.sensitivity, y: e.movementY * this.sensitivity });
        this.relativeAim = updateRelativeAim(this.relativeAim, worldDelta, 1, 1, PHYSICS_TUNING.hookLength);
      } else {
        this.pointer = { x: e.clientX, y: e.clientY };
      }
    });
    canvas.addEventListener('mousedown', (e) => {
      if (!this.locked && this.supportsPointerLock() && !this.lockFailed) {
        void this.requestPointerLock();
        return;
      }
      if (e.button === 0) this.fire = true;
      if (e.button === 2) this.hook = true;
    });
    window.addEventListener('mouseup', (e) => { if (e.button === 0) this.fire = false; if (e.button === 2) this.hook = false; });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      const nextLocked = document.pointerLockElement === this.canvas;
      if (nextLocked === this.locked) return;
      this.locked = nextLocked;
      if (nextLocked) this.lockFailed = false;
      else { this.fire = false; this.hook = false; }
      this.lockChangeHandler?.(nextLocked);
    });
    document.addEventListener('pointerlockerror', () => this.handleLockFailure());
  }

  read(playerPosition: Vec2): PlayerInput {
    const aim = this.locked
      ? this.relativeAim
      : resolvePointerAim(playerPosition, this.screenToWorld(this.pointer), PHYSICS_TUNING.hookLength);
    return {
      moveX: (this.keys.has('KeyD') || this.keys.has('ArrowRight') ? 1 : 0) - (this.keys.has('KeyA') || this.keys.has('ArrowLeft') ? 1 : 0),
      aimDirection: aim.direction,
      aimDistance: aim.distance,
      jump: this.keys.has('Space'), fire: this.fire, hook: this.hook,
    };
  }

  setSensitivity(value: number): void { this.sensitivity = Math.max(0, value); }

  resetAim(direction: Vec2 = { x: 1, y: 0 }, distance = PHYSICS_TUNING.hookLength): void {
    this.relativeAim = { direction, distance: Math.min(PHYSICS_TUNING.hookLength, Math.max(0, distance)) };
  }

  onPointerLockChange(handler: (locked: boolean) => void): void { this.lockChangeHandler = handler; }
  onPointerLockError(handler: () => void): void { this.lockErrorHandler = handler; }
  isPointerLocked(): boolean { return this.locked; }
  supportsPointerLock(): boolean { return typeof this.canvas.requestPointerLock === 'function'; }

  async requestPointerLock(): Promise<boolean> {
    this.lockFailed = false;
    if (!this.supportsPointerLock()) {
      this.handleLockFailure();
      return false;
    }
    try {
      await this.canvas.requestPointerLock();
      const locked = document.pointerLockElement === this.canvas;
      if (!locked) this.handleLockFailure();
      return locked;
    } catch {
      this.handleLockFailure();
      return false;
    }
  }

  releasePointerLock(): void {
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
  }

  private handleLockFailure(): void {
    if (this.lockFailed) return;
    this.lockFailed = true;
    this.lockErrorHandler?.();
  }
}
