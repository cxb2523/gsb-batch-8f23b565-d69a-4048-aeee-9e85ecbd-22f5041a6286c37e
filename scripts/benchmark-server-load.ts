import { performance } from 'node:perf_hooks';
import { RoomAuthority, type ServerPayload } from '../packages/game-core/src/index';

const ROOM_COUNT = 4;
const PLAYERS_PER_ROOM = 4;
const TICKS = 3_600;
const tickMs = 1000 / 60;
const durations: number[] = [];
let serializedBytes = 0;
let stateMessages = 0;

const rooms = Array.from({ length: ROOM_COUNT }, (_, roomIndex) => {
  let nowMs = 1_000_000;
  const send = (_playerId: number, message: ServerPayload) => { serializedBytes += JSON.stringify(message).length; };
  const broadcast = (message: ServerPayload) => {
    serializedBytes += JSON.stringify(message).length * PLAYERS_PER_ROOM;
    if (message.type === 'state') stateMessages += 1;
  };
  const room = new RoomAuthority({ now: () => nowMs, send, broadcast }, `LOAD${roomIndex}`);
  const humanCount = roomIndex % 2 === 0 ? PLAYERS_PER_ROOM : 1;
  const players = Array.from({ length: humanCount }, (_, playerIndex) => {
    const result = room.join(`P${playerIndex}`);
    if (!result.ok) throw new Error(result.error);
    room.finalizeJoin(result.player);
    return result.player;
  });
  room.fillWithBots(PLAYERS_PER_ROOM);
  const started = room.start(players[0]!.id, 'hookcrypt', 50);
  if (!started.ok) throw new Error(started.error);
  nowMs += 3_000;
  room.wake();
  return { room, players, setNow: (value: number) => { nowMs = value; }, origin: nowMs };
});

for (let tick = 1; tick <= TICKS; tick += 1) {
  for (const entry of rooms) {
    entry.setNow(entry.origin + tick * tickMs + 0.01);
    for (const player of entry.players) {
      entry.room.handleInput(player.id, tick - 1, [{
        intendedTick: tick,
        sequence: tick,
        input: { moveX: player.id % 2 ? 1 : -1, aimDirection: { x: 1, y: 0 }, jump: tick % 97 === 0, fire: tick % 43 === 0, hook: tick % 181 < 30 },
      }]);
    }
    const started = performance.now();
    entry.room.wake();
    durations.push(performance.now() - started);
  }
}

durations.sort((a, b) => a - b);
const percentile = (fraction: number) => durations[Math.floor((durations.length - 1) * fraction)] ?? 0;
const result = {
  rooms: ROOM_COUNT,
  connections: rooms.reduce((sum, entry) => sum + entry.players.length, 0),
  bots: rooms.reduce((sum, entry) => sum + entry.room.botCount, 0),
  ticksPerRoom: rooms.map((entry) => entry.room.simulation?.currentTick ?? 0),
  stateMessages,
  serializedBytes,
  wakeMs: { p50: percentile(0.5), p95: percentile(0.95), p99: percentile(0.99), max: durations.at(-1) ?? 0 },
};
const pass = result.ticksPerRoom.every((tick) => tick === TICKS) && result.wakeMs.p95 < tickMs * 0.5;
console.log(JSON.stringify({ pass, ...result }, null, 2));
if (!pass) process.exitCode = 1;

