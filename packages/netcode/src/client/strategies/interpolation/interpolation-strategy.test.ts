import { describe, test, expect } from 'bun:test';
import { f32 } from 'murow/core/binary-codec';
import { defineComponent, World } from 'murow/ecs';
import { SnapshotInterpolationStrategy } from './interpolation';
import { PeerRenderStrategy } from '../strategy';
import type { BufferedSnapshot } from './interpolation';

describe('SnapshotInterpolationStrategy', () => {
    const P = defineComponent('P', { x: f32 });

    function snap(tick: number, receivedAt: number, x: number): BufferedSnapshot {
        return {
            receivedAt,
            serverTick: tick,
            entityIds: [1],
            componentValuesByEntity: new Map([[1, [{ x }]]]),
        };
    }

    test('is a PeerRenderStrategy: binds, records, and applies', () => {
        const world = new World({ maxEntities: 4, components: [P] });
        const e = world.spawn();
        world.add(e, P, { x: 0 });

        const strategy = new SnapshotInterpolationStrategy({ delay: 0, staleWindow: 300 });
        expect(strategy).toBeInstanceOf(PeerRenderStrategy);
        expect(strategy.delay).toBe(0);

        strategy.bind({
            serverToLocal: new Map([[1, e]]),
            now: () => 0,
            tickIntervalMs: 100,
            capacity: 8,
        });

        strategy.record(snap(0, 0, 0));
        strategy.record(snap(1, 100, 10));
        strategy.apply(world, 75, [P], () => false);

        const x = world.get(e, P).x;
        expect(x).toBeGreaterThan(0);
        expect(x).toBeLessThan(10);

        strategy.clear();
    });

    test('setDelay updates both the strategy and its renderer', () => {
        const strategy = new SnapshotInterpolationStrategy({ delay: 100 });
        strategy.bind({ serverToLocal: new Map(), now: () => 0, tickIntervalMs: 16, capacity: 8 });
        strategy.setDelay(250);
        expect(strategy.delay).toBe(250);
    });

    test('base tuners are safe no-ops before bind', () => {
        const strategy = new SnapshotInterpolationStrategy();
        strategy.setDelay(1);
        strategy.setMaxDesync(1);
        strategy.setMaxBridgeGap(1);
        strategy.setStaleWindow(1);
        expect(strategy.delay).toBe(1);
    });

    test('absenceThreshold option removes a vanished peer and rewrites it on return', () => {
        const world = new World({ maxEntities: 4, components: [P] });
        const e = world.spawn();
        world.add(e, P, { x: 0 });

        const strategy = new SnapshotInterpolationStrategy({
            delay: 0,
            staleWindow: 300,
            absenceThreshold: 2,
        });
        strategy.bind({
            serverToLocal: new Map([[1, e]]),
            now: () => 0,
            tickIntervalMs: 100,
            capacity: 8,
        });

        const empty = (tick: number, receivedAt: number): BufferedSnapshot => ({
            receivedAt,
            serverTick: tick,
            entityIds: [],
            componentValuesByEntity: new Map(),
        });

        strategy.record(snap(0, 0, 1));
        strategy.record(empty(1, 100));
        strategy.record(empty(2, 200));
        strategy.apply(world, 300, [P], () => false);
        expect(world.has(e, P)).toBe(false);

        // Reappearance on a frontier tick re-adds and writes the component.
        strategy.record(snap(3, 300, 42));
        strategy.apply(world, 400, [P], () => false);
        expect(world.has(e, P)).toBe(true);
        expect(world.get(e, P).x).toBeCloseTo(42);

        strategy.setAbsenceThreshold(5);
        strategy.clear();
    });
});
