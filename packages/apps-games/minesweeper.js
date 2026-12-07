/**
 * Minesweeper round lifecycle and per-difficulty statistics.
 *
 * The UI owns the DOM; this module owns the invariants that must survive
 * difficulty switches and delayed input callbacks:
 * - a new round replaces (and settles) the previous one exactly once;
 * - a finished round is recorded only on its first transition to won/lost;
 * - statistics are read/written per difficulty without touching the others;
 * - elapsed seconds stop advancing as soon as the round ends.
 */
import { MinesweeperEngine } from "./engines.js";

export const MINESWEEPER_LEVELS = {
  Beginner: [9, 9, 10],
  Intermediate: [16, 16, 40],
  Expert: [30, 16, 99],
};

export const DEFAULT_MINESWEEPER_LEVEL = "Beginner";

export function normalizeMinesweeperLevel(level) {
  return Object.hasOwn(MINESWEEPER_LEVELS, level)
    ? level
    : DEFAULT_MINESWEEPER_LEVEL;
}

export function emptyMineStats() {
  return { played: 0, won: 0, best: null };
}

const count = (value, max) => {
  if (!Number.isFinite(value)) return 0;
  const n = Math.max(0, Math.trunc(value));
  return max === undefined ? n : Math.min(n, max);
};

/** Read one difficulty's record without exposing (or normalizing in place)
 * the object owned by the settings store. */
export function mineStatsFor(stats, level) {
  const source = stats && typeof stats === "object" ? stats[level] : undefined;
  if (!source || typeof source !== "object") return emptyMineStats();
  const played = count(source.played);
  return {
    played,
    won: count(source.won, played),
    best: source.best == null ? null : count(source.best),
  };
}

function shorterBest(best, seconds) {
  if (best === null) return count(seconds);
  if (!Number.isFinite(seconds)) return best;
  return Math.min(best, count(seconds));
}

/** Return a new statistics map with only `level` updated. The input map and
 * every other difficulty's record are left untouched (they are cloned too). */
export function recordMineResult(stats, level, status, seconds) {
  const base = stats && typeof stats === "object" ? stats : {},
    next = {};
  for (const [key, value] of Object.entries(base))
    next[key] = value && typeof value === "object" ? { ...value } : value;
  if (!["won", "lost"].includes(status)) return next;
  const current = mineStatsFor(next, level);
  next[level] = {
    played: current.played + 1,
    won: current.won + (status === "won" ? 1 : 0),
    best: status === "won" ? shorterBest(current.best, seconds) : current.best,
  };
  return next;
}

export class MinesweeperSession {
  /**
   * @param {object} options
   * @param {object} [options.settings] { get(key, fallback), set(key, value) }
   * @param {string} [options.difficulty]
   * @param {(level: string) => MinesweeperEngine} [options.createEngine]
   */
  constructor({
    settings = null,
    difficulty = DEFAULT_MINESWEEPER_LEVEL,
    createEngine = (level) =>
      new MinesweeperEngine(
        ...MINESWEEPER_LEVELS[normalizeMinesweeperLevel(level)],
      ),
  } = {}) {
    this.settings = settings;
    this.createEngine = createEngine;
    this.difficulty = normalizeMinesweeperLevel(difficulty);
    this.round = 0;
    this.recorded = false;
    this.engine = this.createEngine(this.difficulty);
  }
  /** Monotonic id for the active round; stale callbacks compare against it. */
  isCurrent(round) {
    return round === this.round;
  }
  get finished() {
    return ["won", "lost"].includes(this.engine.status);
  }
  get seconds() {
    return this.engine.seconds;
  }
  /** Start a fresh round, thoroughly retiring the previous one. A previous
   * round that ended but was not yet settled is recorded exactly once. */
  start(level = this.difficulty) {
    this.settle();
    this.round++;
    this.difficulty = normalizeMinesweeperLevel(level);
    this.engine = this.createEngine(this.difficulty);
    this.recorded = false;
    return this.engine;
  }
  /** Record the active round's outcome once, on its first won/lost observation. */
  settle() {
    if (this.recorded || !this.finished) return false;
    this.recorded = true;
    if (this.settings) {
      const stats = this.settings.get("mineStats", {});
      this.settings.set(
        "mineStats",
        recordMineResult(
          stats,
          this.difficulty,
          this.engine.status,
          this.engine.seconds,
        ),
      );
    }
    return true;
  }
  /** Drive an action on a specific engine. Anything not belonging to the
   * active round (e.g. a cell callback queued before a difficulty switch) is
   * ignored, so it cannot alter the current board or statistics. */
  reveal(index, engine = this.engine) {
    if (engine !== this.engine) return false;
    const changed = engine.reveal(index);
    this.settle();
    return changed;
  }
  flag(index, engine = this.engine) {
    if (engine !== this.engine) return false;
    engine.flag(index);
    return this.settle();
  }
  chord(index, engine = this.engine) {
    if (engine !== this.engine) return false;
    engine.chord(index);
    return this.settle();
  }
  stats() {
    return mineStatsFor(
      this.settings?.get("mineStats", {}) ?? {},
      this.difficulty,
    );
  }
}
