import { sanitizePlayerInput, type PlayerInput } from '../input';
import type { SimulationTick } from '../match';

export interface TickInputEntry {
  intendedTick: SimulationTick;
  sequence: number;
  /** Input session this entry belongs to (0 = untagged/legacy). */
  session: number;
  input: PlayerInput;
}

const DEFAULT_CAPACITY = 64;

/**
 * Tick-keyed input history with sticky lookup (last entry with intendedTick <= query).
 * Mirrors DDNet GetInput semantics for client prediction and server apply.
 */
export class TickInputRing {
  private readonly entries: TickInputEntry[] = [];
  private readonly capacity: number;

  constructor(capacity = DEFAULT_CAPACITY) {
    this.capacity = Math.max(8, capacity);
  }

  get size(): number {
    return this.entries.length;
  }

  clear(): void {
    this.entries.length = 0;
  }

  push(intendedTick: SimulationTick, sequence: number, input: PlayerInput, session = 0): void {
    if (!Number.isFinite(intendedTick) || !Number.isFinite(sequence)) return;
    const tick = Math.floor(intendedTick);
    if (tick < 1) return;

    const sanitized = sanitizePlayerInput(input);
    const existingIndex = this.entries.findIndex((entry) => entry.intendedTick === tick);
    if (existingIndex >= 0) {
      const existing = this.entries[existingIndex]!;
      // A lower session is a straggler from a previous connection: never let it
      // overwrite newer-session state, regardless of sequence.
      if (session < existing.session) return;
      if (session === existing.session && sequence < existing.sequence) return;
      this.entries[existingIndex] = { intendedTick: tick, sequence, session, input: sanitized };
      return;
    }

    this.entries.push({ intendedTick: tick, sequence, session, input: sanitized });
    this.entries.sort((a, b) => a.intendedTick - b.intendedTick || a.sequence - b.sequence);
    if (this.entries.length > this.capacity) {
      this.entries.splice(0, this.entries.length - this.capacity);
    }
  }

  /** Sticky: newest entry with intendedTick <= tick, or null if none. */
  getForTick(tick: SimulationTick): TickInputEntry | null {
    if (this.entries.length === 0) return null;
    let best: TickInputEntry | null = null;
    for (const entry of this.entries) {
      if (entry.intendedTick > tick) break;
      best = entry;
    }
    return best;
  }

  /** Drop entries strictly older than `tick` (keep sticky base at tick-1 if present). */
  pruneBefore(tick: SimulationTick): void {
    const keepFrom = this.entries.findIndex((entry) => entry.intendedTick >= tick - 1);
    if (keepFrom === -1) {
      this.entries.length = 0;
      return;
    }
    if (keepFrom > 0) this.entries.splice(0, keepFrom);
  }

  /** Drop acknowledged frames and replay remaining inputs no earlier than startTick. */
  rebaseAfterSequence(ackedSequence: number, startTick: SimulationTick): void {
    const pending = this.entries
      .filter((entry) => entry.sequence > ackedSequence)
      .sort((a, b) => a.sequence - b.sequence);
    this.entries.length = 0;
    let nextTick = Math.max(1, Math.floor(startTick));
    for (const entry of pending) {
      const intendedTick = Math.max(nextTick, entry.intendedTick);
      this.entries.push({ ...entry, intendedTick });
      nextTick = intendedTick + 1;
    }
  }

  /**
   * Drop every entry from a superseded session. Frames of a newer session are
   * never discarded; stale ones can never come back.
   */
  pruneSessions(beforeSession: number): void {
    if (beforeSession <= 0) return;
    const keep = this.entries.filter((entry) => entry.session >= beforeSession);
    this.entries.length = 0;
    this.entries.push(...keep);
  }
  newest(): TickInputEntry | null {
    return this.entries.length === 0 ? null : this.entries[this.entries.length - 1]!;
  }

  /** Entries with intendedTick > afterTick, in tick order. */
  pendingAfter(afterTick: SimulationTick): TickInputEntry[] {
    return this.entries.filter((entry) => entry.intendedTick > afterTick);
  }
}
