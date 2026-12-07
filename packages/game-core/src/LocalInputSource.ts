import type { EntityId, SimulationTick } from './match';
import type { PlayerInput, PlayerInputFrame } from './input';

/** Browser/server adapter helper: wraps per-tick raw inputs as sequenced frames. */
export class LocalInputSource {
  private sequence = 0;

  next(inputs: ReadonlyMap<EntityId, PlayerInput>, targetTick: SimulationTick): PlayerInputFrame[] {
    this.sequence += 1;
    const frames: PlayerInputFrame[] = [];
    for (const [playerId, input] of inputs) {
      frames.push({
        playerId,
        sequence: this.sequence,
        targetTick,
        input: {
          moveX: input.moveX,
          aimDirection: { ...input.aimDirection },
          aimDistance: input.aimDistance,
          jump: input.jump,
          fire: input.fire,
          hook: input.hook,
        },
      });
    }
    return frames;
  }

  reset(): void {
    this.sequence = 0;
  }
}
