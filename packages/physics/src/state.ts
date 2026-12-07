import type { CharacterState } from './types';
import type { Vec2 } from './math';

export function createCharacterState(position: Vec2): CharacterState {
  return {
    position: { ...position },
    velocity: { x: 0, y: 0 },
    grounded: false,
    airJumpsUsed: 0,
    previousJump: false,
    previousHook: false,
    hook: {
      phase: 'idle',
      position: { ...position },
      direction: { x: 0, y: 0 },
      travelled: 0,
      retractTicks: 0,
    },
  };
}

