import { framesFromInputs, type PlayerInput } from './input';
import type { Simulation, SimulationStepResult } from './Simulation';

/** Test helper: wrap a player-input map as sequenced frames for the next tick. */
export function step(sim: Simulation, inputs: Map<number, PlayerInput>, dt?: number): SimulationStepResult {
  return sim.step(framesFromInputs(inputs, sim.currentTick + 1), dt);
}
