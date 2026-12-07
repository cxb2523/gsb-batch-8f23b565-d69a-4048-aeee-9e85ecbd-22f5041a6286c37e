import type { GameEvent, Vec2 } from '@hookblast/game-core';
import { addCameraShakeTrauma, type CameraShake } from '../viewMath';

export interface CameraImpulseResult {
  shake: CameraShake;
  hitmark: boolean;
}

export function applyCameraImpulse(
  shake: CameraShake,
  event: GameEvent,
  focusId: number,
  focusPosition: Vec2,
): CameraImpulseResult {
  let next = shake;
  let hitmark = false;

  switch (event.type) {
    case 'explosion': {
      const distance = Math.hypot(
        event.position.x - focusPosition.x,
        event.position.y - focusPosition.y,
      );
      next = addCameraShakeTrauma(
        next,
        0.42 * Math.min(1, Math.max(0.3, 1 - distance / 1100)),
      );
      break;
    }
    case 'death':
      next = addCameraShakeTrauma(next, event.victimId === focusId ? 0.6 : 0.4);
      break;
    case 'hit':
      if (event.playerId === focusId) next = addCameraShakeTrauma(next, 0.28);
      if (event.attackerId === focusId) hitmark = true;
      break;
    default:
      break;
  }

  return { shake: next, hitmark };
}
