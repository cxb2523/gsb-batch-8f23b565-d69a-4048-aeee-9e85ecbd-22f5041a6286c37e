/** @vitest-environment happy-dom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlayerInput } from '@hookblast/game-core';
import { GamepadController } from './GamepadController';
import { InputManager } from './InputManager';
import { KeyboardMouseController } from './KeyboardMouseController';

const keyboardInput = (partial: Partial<PlayerInput> = {}): PlayerInput => ({
  moveX: 0,
  aimDirection: { x: 1, y: 0 },
  aimDistance: 400,
  jump: false,
  fire: false,
  hook: false,
  ...partial,
});

const padInput = (
  partial: Partial<PlayerInput & { connected: boolean; active: boolean }> = {},
): PlayerInput & { connected: boolean; active: boolean } => ({
  moveX: 0,
  aimDirection: { x: 1, y: 0 },
  aimDistance: 400,
  jump: false,
  fire: false,
  hook: false,
  connected: true,
  active: false,
  ...partial,
});

describe('InputManager', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('merges inactive gamepad onto keyboard and prefers stronger moveX', () => {
    const manager = new InputManager();
    manager.init(document.createElement('canvas'), (p) => p, (d) => d);

    vi.spyOn(KeyboardMouseController.prototype, 'read').mockReturnValue(
      keyboardInput({ moveX: 0.4, fire: true, aimDirection: { x: 1, y: 0 } }),
    );
    vi.spyOn(GamepadController.prototype, 'read').mockReturnValue(
      padInput({ active: false, moveX: 0.9, hook: true, jump: true }),
    );

    const merged = manager.getLatestInput({ x: 0, y: 0 });
    expect(merged.fire).toBe(true);
    expect(merged.hook).toBe(true);
    expect(merged.jump).toBe(true);
    expect(merged.moveX).toBe(0.9);
    expect(merged.aimDirection).toEqual({ x: 1, y: 0 });
  });

  it('uses gamepad wholesale when active', () => {
    const manager = new InputManager();
    manager.init(document.createElement('canvas'), (p) => p, (d) => d);

    vi.spyOn(KeyboardMouseController.prototype, 'read').mockReturnValue(
      keyboardInput({ moveX: 1, fire: true }),
    );
    vi.spyOn(GamepadController.prototype, 'read').mockReturnValue(
      padInput({
        active: true,
        moveX: 0.5,
        jump: true,
        fire: true,
        aimDirection: { x: 0, y: -1 },
      }),
    );

    const merged = manager.getLatestInput({ x: 0, y: 0 });
    expect(merged.moveX).toBe(0.5);
    expect(merged.aimDirection).toEqual({ x: 0, y: -1 });
    expect(merged.jump).toBe(true);
    expect(merged.fire).toBe(true);
  });

  it('pollConfirmPressed reports rising edge only', () => {
    const manager = new InputManager();
    const read = vi.spyOn(GamepadController.prototype, 'read');

    read.mockReturnValue(padInput({ jump: false }));
    expect(manager.pollConfirmPressed()).toBe(false);

    read.mockReturnValue(padInput({ jump: true, active: true }));
    expect(manager.pollConfirmPressed()).toBe(true);
    expect(manager.pollConfirmPressed()).toBe(false);

    read.mockReturnValue(padInput({ jump: false }));
    expect(manager.pollConfirmPressed()).toBe(false);
    read.mockReturnValue(padInput({ jump: true, active: true }));
    expect(manager.pollConfirmPressed()).toBe(true);
  });

  it('isGamepadConnected mirrors pad connected flag', () => {
    const manager = new InputManager();
    const read = vi.spyOn(GamepadController.prototype, 'read');
    read.mockReturnValue(padInput({ connected: true }));
    expect(manager.isGamepadConnected()).toBe(true);
    read.mockReturnValue(padInput({ connected: false }));
    expect(manager.isGamepadConnected()).toBe(false);
  });
});
