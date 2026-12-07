import { describe, expect, test } from 'vitest';
import { getCurrentFactor, getHeadingWindDelta } from './worldUtils';
import {
  getFromToAccountingForWrapAround,
  getXWrapAround,
} from './sharedUtils';

describe('getDirectionDelta', () => {
  test('tailwind', () => {
    expect(getHeadingWindDelta(0, 0)).toEqual(0);
    expect(getHeadingWindDelta(6, 6)).toEqual(0);
  });

  test('side tailwind', () => {
    expect(getHeadingWindDelta(0, 1)).toEqual(1);
    expect(getHeadingWindDelta(0, 7)).toEqual(1);
  });

  test('crosswind', () => {
    expect(getHeadingWindDelta(1, 3)).toEqual(2);
    expect(getHeadingWindDelta(1, 7)).toEqual(2);
  });

  test('side headwind', () => {
    expect(getHeadingWindDelta(6, 1)).toEqual(3);
    expect(getHeadingWindDelta(6, 3)).toEqual(3);
  });

  test('headwind', () => {
    expect(getHeadingWindDelta(5, 1)).toEqual(4);
    expect(getHeadingWindDelta(2, 6)).toEqual(4);
  });
});

describe('getCurrentFactor', () => {
  test('a current with speed 0 never affects speed, regardless of direction', () => {
    for (let direction = 0; direction < 8; direction += 1) {
      expect(getCurrentFactor(0, { direction, speed: 0 })).toEqual(1);
    }
  });

  test('a following current accelerates the ship and an opposing current slows it', () => {
    expect(getCurrentFactor(0, { direction: 0, speed: 5 })).toBeCloseTo(1.5);
    expect(getCurrentFactor(0, { direction: 4, speed: 5 })).toBeCloseTo(0.5);

    // the strongest available current (speed 5) at 45° still gives a boost
    expect(getCurrentFactor(0, { direction: 1, speed: 5 })).toBeCloseTo(
      1 + Math.SQRT1_2 / 2,
    );
    expect(getCurrentFactor(0, { direction: 7, speed: 5 })).toBeCloseTo(
      1 + Math.SQRT1_2 / 2,
    );

    // a side head current slows the ship down
    expect(getCurrentFactor(0, { direction: 3, speed: 5 })).toBeCloseTo(
      1 - Math.SQRT1_2 / 2,
    );
  });

  test('a cross-current leaves the speed unchanged', () => {
    expect(getCurrentFactor(0, { direction: 2, speed: 5 })).toEqual(1);
    expect(getCurrentFactor(0, { direction: 6, speed: 5 })).toEqual(1);
  });

  test('the effect scales with the current speed', () => {
    expect(getCurrentFactor(0, { direction: 0, speed: 2 })).toBeCloseTo(1.2);
    expect(getCurrentFactor(0, { direction: 4, speed: 2 })).toBeCloseTo(0.8);
  });

  test('turning the heading swaps the following and opposing current effects', () => {
    const following = getCurrentFactor(0, { direction: 0, speed: 4 });
    const opposing = getCurrentFactor(4, { direction: 0, speed: 4 });

    expect(following).toBeGreaterThan(1);
    expect(opposing).toBeLessThan(1);
    expect(following - 1).toBeCloseTo(1 - opposing);
  });
});

describe('getXWrapAround', () => {
  test('X wraps around to the end of the world map after reaching the eastern boundary', () => {
    expect(getXWrapAround(2159)).toEqual(2159);
    expect(getXWrapAround(0)).toEqual(0);
    expect(getXWrapAround(-1)).toEqual(2159);
  });

  test('X wraps around to the start of the world map after reaching the western boundary', () => {
    expect(getXWrapAround(2160)).toEqual(0);
    expect(getXWrapAround(2161)).toEqual(1);
    expect(getXWrapAround(-1)).toEqual(2159);
  });
});

test('getFromToAccountingForWrapAround', () => {
  expect(getFromToAccountingForWrapAround(0, 0)).toEqual(0);
  expect(getFromToAccountingForWrapAround(0, 1)).toEqual(1);
  expect(getFromToAccountingForWrapAround(2, 1)).toEqual(-1);
  expect(getFromToAccountingForWrapAround(0, 2159)).toEqual(-1);
  expect(getFromToAccountingForWrapAround(2159, 0)).toEqual(1);
  expect(getFromToAccountingForWrapAround(1000, 0)).toEqual(-1000);
  expect(getFromToAccountingForWrapAround(2000, 0)).toEqual(160);
  expect(getFromToAccountingForWrapAround(0, 1080)).toEqual(1080);
});
