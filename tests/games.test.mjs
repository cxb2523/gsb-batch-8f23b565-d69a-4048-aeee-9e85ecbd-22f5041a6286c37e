import test from "node:test";
import assert from "node:assert/strict";
import {
  MinesweeperEngine,
  SolitaireEngine,
  HeartsEngine,
  ChessEngine,
  MahjongEngine,
  seededRandom,
} from "../packages/apps-games/engines.js";
import {
  MinesweeperSession,
  MINESWEEPER_LEVELS,
  mineStatsFor,
  recordMineResult,
} from "../packages/apps-games/minesweeper.js";

test("Minesweeper first reveal is safe; counts and win state agree with the board", () => {
  const g = new MinesweeperEngine(16, 16, 40, seededRandom(42));
  g.reveal(119);
  assert.equal(g.cells[119].count, 0);
  assert.equal(g.cells.filter((c) => c.mine).length, 40);
  g.cells.forEach((c, i) =>
    assert.equal(c.count, g.neighbors(i).filter((n) => g.cells[n].mine).length),
  );
  g.cells.forEach((c, i) => {
    if (!c.mine) g.reveal(i);
  });
  assert.equal(g.status, "won");
  assert.equal(g.flags, 40);
  const tiny = new MinesweeperEngine(1, 1, 0);
  tiny.reveal(0);
  assert.equal(tiny.status, "won");
});
/** Minimal settings double mirroring the shape the desktop's Settings uses. */
function memorySettings(initial = {}) {
  const data = structuredClone(initial);
  return {
    data,
    get: (key, fallback) => data[key] ?? fallback,
    set: (key, value) => {
      data[key] = value;
    },
  };
}
/** Deterministic stand-in for a timed engine: reveals succeed, status and
 * elapsed seconds are driven explicitly so tests don't depend on wall clock. */
function scriptedEngine(width, height, mines) {
  const engine = new MinesweeperEngine(width, height, mines);
  let now = 0;
  engine.reveal = function (index) {
    if (!this.cells[index] || ["won", "lost"].includes(this.status))
      return false;
    if (this.status === "ready") {
      this.status = "playing";
      this.started = 1000;
    }
    this.cells[index].mark = 1;
    return true;
  };
  engine.elapsed = (seconds) => (now = seconds);
  Object.defineProperty(engine, "seconds", {
    get: () => (engine.started ? now : 0),
  });
  return engine;
}
function endRound(engine, status, seconds) {
  engine.elapsed(seconds);
  engine.status = status;
  engine.ended = 1000 + seconds * 1000;
  return engine;
}
const makeSession = (settings, difficulty) =>
  new MinesweeperSession({
    settings,
    difficulty,
    createEngine: (level) =>
      scriptedEngine(
        ...MINESWEEPER_LEVELS[level],
      ),
  });

test("Minesweeper records each round once no matter how often difficulty changes", () => {
  const settings = memorySettings({
      mineStats: {
        Beginner: { played: 7, won: 3, best: 12 },
        Intermediate: { played: 5, won: 2, best: 40 },
        Expert: { played: 1, won: 0, best: null },
      },
    }),
    session = makeSession(settings, "Beginner");
  session.reveal(0);
  assert.equal(session.engine.status, "playing");
  endRound(session.engine, "lost", 5);
  session.reveal(0);
  session.reveal(0);
  const settled = structuredClone(settings.data.mineStats);
  assert.deepEqual(settled.Beginner, { played: 8, won: 3, best: 12 });
  assert.deepEqual(settled.Intermediate, {
    played: 5,
    won: 2,
    best: 40,
  });
  assert.deepEqual(settled.Expert, { played: 1, won: 0, best: null });

  // Several round changes with nothing finished must not count anything.
  session.start("Intermediate");
  session.start("Expert");
  session.start("Beginner");
  session.start("Intermediate");
  assert.deepEqual(settings.data.mineStats, settled);
  assert.equal(session.difficulty, "Intermediate");
  assert.equal(session.engine.width, 16);
  assert.equal(session.engine.height, 16);
  assert.equal(session.engine.mineCount, 40);
});

test("Minesweeper ignores stale board callbacks after starting another round", () => {
  const settings = memorySettings(),
    session = makeSession(settings, "Beginner"),
    old = session.engine;
  session.reveal(0);
  endRound(old, "lost", 4);
  session.reveal(0);
  assert.deepEqual(settings.data.mineStats, {
    Beginner: { played: 1, won: 0, best: null },
  });
  session.start("Expert");
  assert.equal(session.reveal(0, old), false);
  assert.equal(session.flag(0, old), false);
  assert.equal(session.chord(0, old), false);
  assert.equal(session.round, 1);
  assert.equal(session.engine.status, "ready");
  assert.deepEqual(settings.data.mineStats, {
    Beginner: { played: 1, won: 0, best: null },
  });
});

test("Minesweeper clock freezes when the round ends and resets for a new round", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  const lost = new MinesweeperEngine(5, 5, 5, seededRandom(1));
  assert.equal(lost.seconds, 0);
  lost.reveal(12);
  t.mock.timers.tick(3_000);
  const mine = lost.cells.findIndex((c) => c.mine);
  lost.reveal(mine);
  assert.equal(lost.status, "lost");
  assert.equal(lost.seconds, 3);
  t.mock.timers.tick(5_000);
  assert.equal(lost.seconds, 3);
  const won = new MinesweeperEngine(1, 1, 0);
  assert.equal(won.seconds, 0);
  won.reveal(0);
  assert.equal(won.status, "won");
  assert.equal(won.seconds, 0);
  t.mock.timers.tick(2_000);
  assert.equal(won.seconds, 0);
});

test("Minesweeper statistics stay isolated per difficulty on every write", () => {
  const original = {
    Beginner: { played: 9, won: 4, best: 15 },
    Expert: { played: 2, won: 1, best: 88 },
  };
  const snapshot = structuredClone(original);
  const next = recordMineResult(original, "Intermediate", "won", 30);
  assert.deepEqual(original, snapshot);
  assert.deepEqual(next.Beginner, { played: 9, won: 4, best: 15 });
  assert.deepEqual(next.Expert, { played: 2, won: 1, best: 88 });
  assert.deepEqual(next.Intermediate, { played: 1, won: 1, best: 30 });

  const lost = recordMineResult(next, "Beginner", "lost", 120);
  assert.deepEqual(lost.Beginner, { played: 10, won: 4, best: 15 });

  // Only a strictly faster win replaces a best time.
  assert.deepEqual(
    recordMineResult(lost, "Expert", "won", 60).Expert,
    { played: 3, won: 2, best: 60 },
  );
  assert.deepEqual(
    recordMineResult(lost, "Expert", "won", 120).Expert,
    { played: 3, won: 2, best: 88 },
  );
  assert.equal(mineStatsFor({}, "Beginner").played, 0);
  assert.deepEqual(mineStatsFor({ Beginner: { played: 2, won: 5 } }, "Beginner"), {
    played: 2,
    won: 2,
    best: null,
  });
  assert.deepEqual(
    mineStatsFor({ Beginner: "broken" }, "Beginner"),
    { played: 0, won: 0, best: null },
  );
});

test("Minesweeper session reads and writes only the active difficulty", () => {
  const settings = memorySettings({
      mineStats: {
        Beginner: { played: 2, won: 1, best: 20 },
        Intermediate: { played: 1, won: 1, best: 55 },
      },
    }),
    session = new MinesweeperSession({
      settings,
      difficulty: "Intermediate",
      createEngine: (level) =>
        scriptedEngine(...MINESWEEPER_LEVELS[level]),
    });
  assert.deepEqual(session.stats(), { played: 1, won: 1, best: 55 });
  session.reveal(0);
  endRound(session.engine, "won", 42);
  session.reveal(0);
  assert.deepEqual(settings.data.mineStats, {
    Beginner: { played: 2, won: 1, best: 20 },
    Intermediate: { played: 2, won: 2, best: 42 },
  });
  assert.deepEqual(session.stats(), { played: 2, won: 2, best: 42 });
});

function cards(g) {
  return [
    g.state.stock,
    g.state.waste,
    ...g.state.tableau,
    ...g.state.foundations,
    ...g.state.cells,
    ...g.state.completed,
  ].flat();
}
test("Solitaire variants conserve unique cards through moves, dealing, and undo", () => {
  for (const mode of ["solitaire", "freecell", "spider"])
    for (const seed of [1, 42, 82]) {
      const g = new SolitaireEngine(mode, seed),
        rng = seededRandom(seed),
        expected = mode === "spider" ? 104 : 52;
      for (let i = 0; i < 120; i++) {
        const hints = g.hints();
        if (i % 9 === 0 && g.history.length) g.undo();
        else if (hints.length) {
          const move = hints[Math.floor(rng() * hints.length)];
          assert.equal(g.move(move.from, move.to), true);
        } else g.draw();
        assert.equal(cards(g).length, expected);
        assert.equal(new Set(cards(g).map((c) => c.id)).size, expected);
      }
    }
});
test("Hearts deals and passes preserve the deck; complete round assigns all penalty points", () => {
  const g = new HeartsEngine(23);
  assert.equal(g.pass(g.hands[0].slice(0, 3).map((c) => c.id)), true);
  assert.equal(new Set(g.hands.flat().map((c) => c.id)).size, 52);
  const played = new Set();
  while (!["roundOver", "over"].includes(g.phase)) {
    if (g.phase === "collect") {
      g.collect();
      continue;
    }
    const card = g.ai();
    assert.ok(card);
    assert.ok(!played.has(card.id));
    played.add(card.id);
    assert.equal(g.play(card.id), true);
  }
  assert.equal(played.size, 52);
  assert.equal(g.tricks, 13);
  assert.ok([26, 78].includes(g.roundScores.reduce((a, b) => a + b, 0)));
});
function perft(g, depth) {
  if (!depth) return 1;
  let count = 0;
  for (const move of g.legal())
    for (const promotion of move.promotion ? ["q", "r", "b", "n"] : ["q"]) {
      const next = new ChessEngine(g.export());
      assert.equal(next.move(move.from, move.to, promotion, false), true);
      count += perft(next, depth - 1);
    }
  return count;
}
test("Chess legal moves match canonical starting position perft", () => {
  const g = new ChessEngine();
  assert.equal(perft(g, 1), 20);
  assert.equal(perft(g, 2), 400);
  assert.equal(perft(g, 3), 8902);
});
test("Chess undo restores every rule state and cannot manufacture repetition", () => {
  const g = new ChessEngine(),
    before = g.export();
  g.move(62, 45);
  g.move(6, 21);
  g.undo();
  g.undo();
  assert.deepEqual(g.export(), before);
  for (let i = 0; i < 4; i++) {
    g.move(62, 45);
    assert.equal(g.outcome(), null);
    g.undo();
  }
  assert.deepEqual(g.export(), before);
});
test("Chess repetition ignores unusable en-passant targets; Fool’s Mate is checkmate", () => {
  const g = new ChessEngine();
  g.move(52, 36);
  for (let i = 0; i < 2; i++)
    for (const [a, b] of [
      [6, 21],
      [62, 45],
      [21, 6],
      [45, 62],
    ])
      assert.equal(g.move(a, b), true);
  assert.equal(g.outcome()?.reason, "Threefold repetition");
  const mate = new ChessEngine();
  for (const [a, b] of [
    [53, 45],
    [12, 28],
    [54, 38],
    [3, 39],
  ])
    assert.equal(mate.move(a, b), true);
  assert.deepEqual(mate.outcome(), { type: "checkmate", winner: "b" });
});
test("Mahjong deals have complete legal solutions, including previously failing seeds", () => {
  for (const seed of [0, 1, 41, 82, 299]) {
    const g = new MahjongEngine(seed);
    assert.ok(g.tiles.every((t) => Number.isInteger(t.value)));
    for (const [a, b] of g.solution) assert.equal(g.match(a, b), true);
    assert.equal(g.won, true);
    assert.equal(g.undo(), true);
    assert.equal(g.won, false);
  }
});
test("An impossible Mahjong reshuffle leaves values, geometry, and undo intact", () => {
  const g = new MahjongEngine(4);
  g.tiles.forEach((t) => (t.removed = true));
  g.tiles[0].removed = false;
  g.history = [[1, 2]];
  const before = structuredClone({ tiles: g.tiles, history: g.history });
  assert.equal(g.assignPairs(), false);
  assert.deepEqual({ tiles: g.tiles, history: g.history }, before);
});
