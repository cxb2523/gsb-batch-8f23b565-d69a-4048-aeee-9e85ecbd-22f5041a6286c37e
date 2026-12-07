import { beforeEach, describe, expect, test, vi } from 'vitest';
import createWorldPlayer from './worldPlayer';
import { updateWorldStatus, setSail } from '../../state/actionsWorld';
import state from '../../state/state';
import { directionMap } from '../../input';
import getShipSpeed from './shipSpeed';
import type { Direction, Position } from '../../types';
import type { Velocity } from '../../state/state';
import type { Sailor } from '../../data/sailorData';

vi.mock('../../assets', () => ({
  default: {
    // area 0 and area 1 are the first two 72x72 areas on the western edge
    data: (key: string) => {
      const data: Record<string, Record<number, number>> = {
        windsCurrent: {
          0: 0, // summer wind direction: area 0 = 0
          1: 7, //                         area 1 = 7
          450: 1, // summer wind speed:     area 0 = 1
          451: 3, //                         area 1 = 3
          1800: 0, // current direction:    area 0 = 0
          1801: 4, //                        area 1 = 4
          2250: 2, // current speed:        area 0 = 2
          2251: 5, //                        area 1 = 5
        },
      };

      return data[key];
    },
  },
}));

vi.mock('../../utils', () => ({
  random: vi.fn(() => 0),
  sample: <T>(values: T[]) => values[0],
  directions: ['n', 'e', 's', 'w'],
  applyPositionDelta: (p1: Position, p2: Position) => ({
    x: p1.x + p2.x,
    y: p1.y + p2.y,
  }),
  getPositionDelta: (p1: Position, p2: Position) => ({
    x: p1.x - p2.x,
    y: p1.y - p2.y,
  }),
  asInferredKeysWithValue:
    <ValueType>() =>
    <InferredKey>(x: { [key in keyof InferredKey]: ValueType }) =>
      x,
  generateId: () => 'id',
}));

vi.mock('../../state/selectors', () => ({
  getCaptain: () => ({
    navigationLevel: 1,
    stats: { seamanship: 80 },
  }),
}));

const interfaceCalls = vi.hoisted(() => ({
  direction: [] as number[],
  speed: [] as number[],
  indicators: [] as { wind: Velocity; current: Velocity }[],
  general: 0,
}));

vi.mock('../../state/updateInterface', () => ({
  default: {
    playerFleetDirection: (direction: number) =>
      interfaceCalls.direction.push(direction),
    playerFleetSpeed: (speed: number) => interfaceCalls.speed.push(speed),
    indicators: (indicators: { wind: Velocity; current: Velocity }) =>
      interfaceCalls.indicators.push(indicators),
    general: () => {
      interfaceCalls.general += 1;
    },
    dayAtSea: () => undefined,
    provisions: () => undefined,
  },
}));

const area0: Position = { x: 0, y: 0 };
const area1: Position = { x: 72, y: 0 };

const area0Wind: Velocity = { direction: 0, speed: 1 };
const area0Current: Velocity = { direction: 0, speed: 2 };
const area1Wind: Velocity = { direction: 7, speed: 3 };
const area1Current: Velocity = { direction: 4, speed: 5 };

const captain = {
  navigationLevel: 1,
  stats: { seamanship: 80 },
} as Sailor;

const expectedSpeed = (heading: Direction, wind: Velocity, current: Velocity) =>
  getShipSpeed(
    state.fleets[1].ships[0],
    captain,
    directionMap[heading],
    wind,
    current,
  );

describe('wind, current and ship speed stay in sync', () => {
  beforeEach(() => {
    interfaceCalls.direction.length = 0;
    interfaceCalls.speed.length = 0;
    interfaceCalls.indicators.length = 0;
    interfaceCalls.general = 0;

    state.portId = null;
    state.buildingId = null;
    state.timePassed = 480; // summer
    state.wind = { direction: 0, speed: 0 };
    state.current = { direction: 0, speed: 0 };
    state.fleets[1] = {
      position: area0,
      ships: [{ id: '1', name: 'Balsa', crew: 5, cargo: [], durability: 30 }],
    };
  });

  test('a following current accelerates and an opposing current slows the ship', () => {
    updateWorldStatus();
    const player = createWorldPlayer(area0, 0, 'n');

    player.setHeading('n'); // heading 0: current direction 0 is a following current
    player.updateSpeed();
    const withCurrent = interfaceCalls.speed.at(-1)!;

    expect(withCurrent).toBeCloseTo(
      expectedSpeed('n', area0Wind, area0Current),
    );
    expect(withCurrent).toBeGreaterThan(
      getShipSpeed(state.fleets[1].ships[0], captain, 0, area0Wind, {
        direction: 0,
        speed: 0,
      }),
    );

    // turning around turns the same current into an opposing current
    player.setHeading('s');
    player.updateSpeed();
    const againstCurrent = interfaceCalls.speed.at(-1)!;

    expect(againstCurrent).toBeLessThan(withCurrent);
    expect(againstCurrent).toBeCloseTo(
      expectedSpeed('s', area0Wind, area0Current),
    );
  });

  test('crossing into another sea area refreshes wind and current and recalculates speed', () => {
    updateWorldStatus();
    const player = createWorldPlayer(area0, 0, 'n');
    player.setHeading('e');
    player.updateSpeed();
    const speedInArea0 = interfaceCalls.speed.at(-1)!;

    expect(state.wind).toEqual(area0Wind);
    expect(state.current).toEqual(area0Current);

    let crossed = false;
    const speedUpdatesAtCrossing = interfaceCalls.speed.length;

    // run the real per-frame wiring until the ship sails across the area boundary
    for (let i = 0; i < 400 && !crossed; i += 1) {
      player.move('e', () => false);
      player.update();

      if (player.onSeaAreaChange()) {
        updateWorldStatus(player.position());
        crossed = true;
      }

      player.updateSpeed();
    }

    expect(crossed).toEqual(true);
    expect(player.position().x).toBeGreaterThanOrEqual(72);
    expect(state.wind).toEqual(area1Wind);
    expect(state.current).toEqual(area1Current);
    expect(interfaceCalls.indicators.at(-1)).toEqual({
      wind: area1Wind,
      current: area1Current,
    });

    // on the crossing frame wind/current refresh together but speed is still one update
    expect(interfaceCalls.speed.length - speedUpdatesAtCrossing).toEqual(1);

    const speedInArea1 = interfaceCalls.speed.at(-1)!;
    expect(speedInArea1).toBeCloseTo(
      expectedSpeed('e', area1Wind, area1Current),
    );
    expect(speedInArea1).not.toEqual(speedInArea0);
  });

  test('docking and setting sail again leaves no stale wind, current or speed', () => {
    updateWorldStatus();
    const player = createWorldPlayer(area0, 0, 'n');
    player.setHeading('n');
    player.updateSpeed();
    expect(state.current).toEqual(area0Current);

    // the voyage ends in area 1, where wind and current differ; docking stops the ship
    const dockedInArea1 = createWorldPlayer(area1, 0, 'n');
    dockedInArea1.setHeading('');
    dockedInArea1.updateSpeed();
    expect(interfaceCalls.speed.at(-1)).toEqual(0);

    // the fleet position is persisted at dock time and used again when setting sail
    state.fleets[1].position = area1;
    state.portId = '1';
    setSail();

    // departure must reflect the docked area, with nothing left over from area 0
    expect(state.portId).toEqual(null);
    expect(state.wind).toEqual(area1Wind);
    expect(state.current).toEqual(area1Current);
    expect(interfaceCalls.indicators.at(-1)).toEqual({
      wind: area1Wind,
      current: area1Current,
    });

    // the world is recreated when sailing, so a fresh player recomputes from current data
    const newPlayer = createWorldPlayer(area1, 0, 'n');
    newPlayer.setHeading('e');
    newPlayer.updateSpeed();

    expect(interfaceCalls.speed.at(-1)).toBeCloseTo(
      expectedSpeed('e', area1Wind, area1Current),
    );
  });

  test('heading and sea area changing in the same frame update the fleet interface once', () => {
    updateWorldStatus();
    const player = createWorldPlayer(area0, 0, 'n');
    player.setHeading('e');
    player.updateSpeed();

    let crossingFrame = -1;

    for (let frame = 0; frame < 400 && crossingFrame === -1; frame += 1) {
      player.move('e', () => false);
      player.update();

      if (player.onSeaAreaChange()) {
        crossingFrame = frame;
        break;
      }

      player.updateSpeed();
    }

    expect(crossingFrame).toBeGreaterThan(-1);

    // exactly the worldCharacters.update wiring on the crossing frame:
    // the area refresh swaps wind/current, the heading changes, then speed runs once
    const speedUpdatesBefore = interfaceCalls.speed.length;
    const directionUpdatesBefore = interfaceCalls.direction.length;

    updateWorldStatus(player.position());
    player.setHeading('s');
    player.updateSpeed();

    expect(interfaceCalls.speed.length - speedUpdatesBefore).toEqual(1);
    expect(interfaceCalls.direction.length - directionUpdatesBefore).toEqual(1);
    expect(interfaceCalls.speed.at(-1)).toBeCloseTo(
      expectedSpeed('s', area1Wind, area1Current),
    );
    expect(interfaceCalls.direction.at(-1)).toEqual(directionMap.s);
  });
});
