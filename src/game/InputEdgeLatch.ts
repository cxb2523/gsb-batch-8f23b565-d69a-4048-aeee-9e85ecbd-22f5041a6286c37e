import type { PlayerInput } from '@hookblast/game-core';

/** Preserves sub-tick presses until one simulation tick consumes each rising edge. */
export class InputEdgeLatch {
  private previousJump = false;
  private previousFire = false;
  private previousHook = false;
  private jumpEdge = false;
  private fireEdge = false;
  private hookEdge = false;

  sample(input: PlayerInput): void {
    this.jumpEdge ||= input.jump && !this.previousJump;
    this.fireEdge ||= input.fire && !this.previousFire;
    this.hookEdge ||= input.hook && !this.previousHook;
    this.previousJump = input.jump;
    this.previousFire = input.fire;
    this.previousHook = input.hook;
  }

  consume(input: PlayerInput): PlayerInput {
    const consumed = {
      ...input,
      aimDirection: { ...input.aimDirection },
      jump: input.jump || this.jumpEdge,
      fire: input.fire || this.fireEdge,
      hook: input.hook || this.hookEdge,
    };
    this.jumpEdge = false;
    this.fireEdge = false;
    this.hookEdge = false;
    return consumed;
  }

  reset(): void {
    this.previousJump = false;
    this.previousFire = false;
    this.previousHook = false;
    this.jumpEdge = false;
    this.fireEdge = false;
    this.hookEdge = false;
  }
}

