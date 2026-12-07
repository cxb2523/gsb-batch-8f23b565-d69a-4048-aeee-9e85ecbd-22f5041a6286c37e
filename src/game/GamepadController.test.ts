import { PHYSICS_TUNING } from '@hookblast/game-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GamepadController } from './GamepadController';

describe('gamepad controller', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('maps standard sticks, A, RT, and LT to PlayerInput', () => {
    const buttons = Array.from({ length: 8 }, () => ({ pressed: false, value: 0 }));
    buttons[0] = { pressed: true, value: 1 };
    buttons[6] = { pressed: true, value: 0.8 };
    buttons[7] = { pressed: true, value: 0.9 };
    vi.stubGlobal('navigator', { getGamepads: () => [{ axes: [0.75, 0, 0, -1], buttons }] });
    const value = new GamepadController().read();
    expect(value.connected).toBe(true);
    expect(value.moveX).toBe(0.75);
    expect(value.aimDirection).toEqual({ x: 0, y: -1 });
    expect(value.aimDistance).toBe(PHYSICS_TUNING.hookLength);
    expect(value.jump).toBe(true);
    expect(value.fire).toBe(true);
    expect(value.hook).toBe(true);
  });
});
