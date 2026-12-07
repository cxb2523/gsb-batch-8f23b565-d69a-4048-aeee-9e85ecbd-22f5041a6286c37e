import { describe, test, expect } from 'bun:test';
import { f32 } from 'murow/core/binary-codec';
import { defineComponent, World, type Component } from 'murow/ecs';
import { networked } from '../../../components/sync-spec';
import { SnapshotPool } from '../../../codec/snapshot-pool';
import { SnapshotInterpolation, type BufferedSnapshot } from './interpolation';

describe('SnapshotInterpolation', () => {
    const Position = defineComponent('Position', {
        schema: { x: f32, y: f32 },
        sync: networked({ rate: 'every-tick', interest: 'global', interp: 'lerp' }),
    });

    function setup() {
        const world = new World({ maxEntities: 16, components: [Position] });
        const serverToLocal = new Map<number, number>();
        const localEid = world.spawn();
        world.add(localEid, Position, { x: 0, y: 0 });
        serverToLocal.set(100, localEid);
        return { world, serverToLocal, localEid };
    }

    function snap(
        receivedAt: number,
        tick: number,
        values: { serverEid: number; comp: Component<any>; value: Record<string, number> }[],
    ): BufferedSnapshot {
        const m = new Map<number, (Record<string, number> | null)[]>();
        const ids: number[] = [];
        for (const v of values) {
            if (!ids.includes(v.serverEid)) ids.push(v.serverEid);
            let row = m.get(v.serverEid);
            if (row === undefined) {
                row = [];
                m.set(v.serverEid, row);
            }
            row.push(v.value);
        }
        return { receivedAt, serverTick: tick, entityIds: ids, componentValuesByEntity: m };
    }

    test('interpolates linearly between two straddling snapshots', () => {
        {
            const { world, serverToLocal, localEid } = setup();
            const buf = new SnapshotInterpolation(serverToLocal, 8, 100, 300);
            buf.record(snap(1000, 1, [{ serverEid: 100, comp: Position, value: { x: 0, y: 0 } }]));
            buf.record(snap(1100, 2, [{ serverEid: 100, comp: Position, value: { x: 100, y: 0 } }]));
            buf.apply(world, 1110, [Position], () => false);
            expect(world.get(localEid, Position).x).toBeCloseTo(10);
        }

        {
            const { world, serverToLocal, localEid } = setup();
            const buf = new SnapshotInterpolation(serverToLocal, 8, 100, 300);
            buf.record(snap(1000, 1, [{ serverEid: 100, comp: Position, value: { x: 0, y: 0 } }]));
            buf.record(snap(1100, 2, [{ serverEid: 100, comp: Position, value: { x: 100, y: 0 } }]));
            buf.apply(world, 1150, [Position], () => false);
            expect(world.get(localEid, Position).x).toBeCloseTo(50);
        }

        {
            const { world, serverToLocal, localEid } = setup();
            const buf = new SnapshotInterpolation(serverToLocal, 8, 100, 300);
            buf.record(snap(1000, 1, [{ serverEid: 100, comp: Position, value: { x: 0, y: 0 } }]));
            buf.record(snap(1100, 2, [{ serverEid: 100, comp: Position, value: { x: 100, y: 0 } }]));
            buf.apply(world, 1200, [Position], () => false);
            expect(world.get(localEid, Position).x).toBeCloseTo(100);
        }
    });

    test('underrun (renderTime before oldest) holds the previous World value', () => {
        const { world, serverToLocal, localEid } = setup();
        const buf = new SnapshotInterpolation(serverToLocal, 8, 100, 300);
        buf.record(snap(2000, 1, [{ serverEid: 100, comp: Position, value: { x: 50, y: 50 } }]));
        buf.record(snap(2100, 2, [{ serverEid: 100, comp: Position, value: { x: 100, y: 100 } }]));

        // renderTime = 1000 - 100 = 900, way before 2000 → underrun.
        // Buffer leaves World alone (the entity stays at its previous
        // (0, 0) position from the test setup) instead of jumping to
        // the future snapshot.
        buf.apply(world, 1000, [Position], () => false);
        expect(world.get(localEid, Position).x).toBeCloseTo(0);
        expect(world.get(localEid, Position).y).toBeCloseTo(0);
    });

    test('overrun (renderTime past newest) clamps to newest', () => {
        const { world, serverToLocal, localEid } = setup();
        const buf = new SnapshotInterpolation(serverToLocal, 8, 100, 300);
        buf.record(snap(1000, 1, [{ serverEid: 100, comp: Position, value: { x: 0, y: 0 } }]));
        buf.record(snap(1100, 2, [{ serverEid: 100, comp: Position, value: { x: 100, y: 0 } }]));

        // renderTime = 5000 - 100 = 4900, way past 1100 → use newest.
        buf.apply(world, 5000, [Position], () => false);
        expect(world.get(localEid, Position).x).toBeCloseTo(100);
    });

    test('skipped (predicted) entities are not overwritten', () => {
        const { world, serverToLocal, localEid } = setup();
        const buf = new SnapshotInterpolation(serverToLocal, 8, 100, 300);

        world.update(localEid, Position, { x: 999, y: 999 });
        buf.record(snap(1000, 1, [{ serverEid: 100, comp: Position, value: { x: 0, y: 0 } }]));
        buf.record(snap(1100, 2, [{ serverEid: 100, comp: Position, value: { x: 100, y: 0 } }]));

        buf.apply(world, 1150, [Position], (e) => e === localEid);
        expect(world.get(localEid, Position).x).toBe(999);
    });

    test('"step" interp mode picks A while t < 0.5, B otherwise', () => {
        const StepComp = defineComponent('StepComp', {
            schema: { v: f32 },
            sync: networked({ rate: 'on-change', interest: 'global', interp: 'step' }),
        });
        const world = new World({ maxEntities: 16, components: [StepComp] });
        const serverToLocal = new Map<number, number>();
        const localEid = world.spawn();
        world.add(localEid, StepComp, { v: 0 });
        serverToLocal.set(100, localEid);

        const buf = new SnapshotInterpolation(serverToLocal, 8, 100, 300);
        buf.record(snap(1000, 1, [{ serverEid: 100, comp: StepComp, value: { v: 0 } }]));
        buf.record(snap(1100, 2, [{ serverEid: 100, comp: StepComp, value: { v: 1 } }]));

        // renderTime = 1130 - 100 = 1030 → t=0.3 → A (v=0).
        buf.apply(world, 1130, [StepComp], () => false);
        expect(world.get(localEid, StepComp).v).toBe(0);

        // renderTime = 1180 - 100 = 1080 → t=0.8 → B (v=1).
        buf.apply(world, 1180, [StepComp], () => false);
        expect(world.get(localEid, StepComp).v).toBe(1);
    });

    test('capacity prunes oldest snapshots', () => {
        const { world, serverToLocal, localEid } = setup();
        const buf = new SnapshotInterpolation(serverToLocal, 2, 100, 300);
        buf.record(snap(1000, 1, [{ serverEid: 100, comp: Position, value: { x: 0, y: 0 } }]));
        buf.record(snap(1100, 2, [{ serverEid: 100, comp: Position, value: { x: 50, y: 0 } }]));
        buf.record(snap(1200, 3, [{ serverEid: 100, comp: Position, value: { x: 100, y: 0 } }]));

        // t=1000 evicted. renderTime = 1200 - 100 = 1100 → straddles
        // the remaining pair (1100, 1200) at t=0 → ~50.
        buf.apply(world, 1200, [Position], () => false);
        expect(world.get(localEid, Position).x).toBeCloseTo(50);
    });

    test('a long idle gap prunes the stale tail; new snapshot waits out the delay', () => {
        const { world, serverToLocal, localEid } = setup();
        const buf = new SnapshotInterpolation(serverToLocal, 8, 100, 300);

        // Apply once with an initial snapshot so World holds (0, 0).
        buf.record(snap(1000, 1, [{ serverEid: 100, comp: Position, value: { x: 0, y: 0 } }]));
        buf.apply(world, 1100, [Position], () => false);
        expect(world.get(localEid, Position).x).toBeCloseTo(0);

        // 10 seconds later, activity resumes. Stale snapshot pruned.
        buf.record(snap(11000, 2, [{ serverEid: 100, comp: Position, value: { x: 100, y: 0 } }]));

        // Right when the snapshot arrives: renderTime = 11000 - 100 = 10900.
        // Buffer has only the new snapshot at t=11000. renderTime < 11000 →
        // underrun → hold the previous World value (0, 0). The peer
        // visually stays at their idle position until the delay elapses.
        buf.apply(world, 11000, [Position], () => false);
        expect(world.get(localEid, Position).x).toBeCloseTo(0);

        // After the delay elapses: renderTime = 11150 - 100 = 11050 > 11000
        // → overrun → write the new snapshot's value.
        buf.apply(world, 11150, [Position], () => false);
        expect(world.get(localEid, Position).x).toBeCloseTo(100);
    });

    test('reordered packet does not trigger false stale-window prune', () => {
        const { world, serverToLocal, localEid } = setup();
        const buf = new SnapshotInterpolation(serverToLocal, 8, 100, 300);

        buf.record(snap(1000, 1, [{ serverEid: 100, comp: Position, value: { x: 0, y: 0 } }]));
        buf.record(snap(1100, 2, [{ serverEid: 100, comp: Position, value: { x: 33, y: 0 } }]));
        buf.record(snap(1190, 4, [{ serverEid: 100, comp: Position, value: { x: 100, y: 0 } }]));
        buf.record(snap(1210, 3, [{ serverEid: 100, comp: Position, value: { x: 66, y: 0 } }]));

        buf.apply(world, 1300, [Position], () => false);
        expect(world.get(localEid, Position).x).toBeGreaterThan(60);
    });

    test('maxDesync controls snap-vs-warp of the play-out clock', () => {
        // Seven snapshots 100ms apart; x advances 10 per tick.
        const snapshots = Array.from({ length: 7 }, (_, i) =>
            snap(1000 + i * 100, i + 1, [
                { serverEid: 100, comp: Position, value: { x: i * 10, y: 0 } },
            ]),
        );

        // Render 500ms (5 ticks) behind, seed the clock at tick 2, then apply
        // again 350ms later with no new snapshots: a delivery gap that leaves
        // the clock ~3.5 ticks behind where it should be.
        function playOut(maxDesync: number): number {
            const { world, serverToLocal, localEid } = setup();
            const buf = new SnapshotInterpolation(serverToLocal, 16, 500, 2000, maxDesync);
            for (const s of snapshots) buf.record(s);
            buf.apply(world, 1600, [Position], () => false);
            buf.apply(world, 1950, [Position], () => false);
            return world.get(localEid, Position).x;
        }

        // 300ms / 100ms = 3 tick budget: the 3.5 drift exceeds it, the clock
        // snaps forward to tick 5.5.
        expect(playOut(300)).toBeCloseTo(45);

        // 2000ms / 100ms = 20 tick budget: the drift is absorbed, the clock
        // warps one capped step to tick 3.35 and still lags.
        expect(playOut(2000)).toBeCloseTo(23.5);
    });

    test('a starved entity holds and ramps in instead of creeping across the gap', () => {
        // Entity 100 is present every tick (keeps snapshots dense). Entity 200
        // is present at tick 1, idle (absent) ticks 2-4, then reappears moved
        // at tick 5. Snapshots 100ms apart, so tickRateMs = 100.
        const world = new World({ maxEntities: 16, components: [Position] });
        const serverToLocal = new Map<number, number>();
        const mover = world.spawn();
        world.add(mover, Position, { x: 0, y: 0 });
        serverToLocal.set(100, mover);
        const peer = world.spawn();
        world.add(peer, Position, { x: 5, y: 0 });
        serverToLocal.set(200, peer);

        const buf = new SnapshotInterpolation(serverToLocal, 16, 100, 5000);
        buf.record(snap(1000, 1, [
            { serverEid: 100, comp: Position, value: { x: 0, y: 0 } },
            { serverEid: 200, comp: Position, value: { x: 5, y: 0 } },
        ]));
        buf.record(snap(1100, 2, [{ serverEid: 100, comp: Position, value: { x: 10, y: 0 } }]));
        buf.record(snap(1200, 3, [{ serverEid: 100, comp: Position, value: { x: 20, y: 0 } }]));
        buf.record(snap(1300, 4, [{ serverEid: 100, comp: Position, value: { x: 30, y: 0 } }]));
        buf.record(snap(1400, 5, [
            { serverEid: 100, comp: Position, value: { x: 40, y: 0 } },
            { serverEid: 200, comp: Position, value: { x: 8, y: 0 } },
        ]));

        // renderTick = 5 + (1450 - 1400 - 100) / 100 = 4.5, one tick into the
        // ramp. With the default 250ms (2.5 tick) bridge limit, 200's samples
        // straddle a 4-tick gap, so it holds at 5 and ramps to 8 over the last
        // tick: at 4.5 it is 6.5. Creeping across the whole gap would give 7.625.
        buf.apply(world, 1450, [Position], () => false);
        expect(world.get(peer, Position).x).toBeCloseTo(6.5);
    });

    test('late old snapshot after a stale-scale gap keeps tick order and never rolls playback back', () => {
        const { world, serverToLocal, localEid } = setup();
        // staleWindow 300ms: the late packet arrives 400ms after the latest
        // buffered arrival, but carries an older tick (3) that is already present.
        const buf = new SnapshotInterpolation(serverToLocal, 16, 100, 300);

        buf.record(snap(1000, 1, [{ serverEid: 100, comp: Position, value: { x: 0, y: 0 } }]));
        buf.record(snap(1100, 2, [{ serverEid: 100, comp: Position, value: { x: 10, y: 0 } }]));
        buf.record(snap(1200, 3, [{ serverEid: 100, comp: Position, value: { x: 20, y: 0 } }]));
        buf.record(snap(1300, 4, [{ serverEid: 100, comp: Position, value: { x: 30, y: 0 } }]));
        buf.record(snap(1400, 5, [{ serverEid: 100, comp: Position, value: { x: 40, y: 0 } }]));

        // Play one frame around render tick 4.5 → x ≈ 35.
        buf.apply(world, 1450, [Position], () => false);
        const beforeLate = world.get(localEid, Position).x;
        expect(beforeLate).toBeCloseTo(35, 5);

        // The old tick-3 packet is delivered very late (wall gap > staleWindow).
        // The old buggy path treated the arrival gap as a stale reset, wiped the
        // healthy history, and seeded the clock onto the old tick.
        buf.record(snap(1800, 3, [{ serverEid: 100, comp: Position, value: { x: 20, y: 0 } }]));

        // History must survive in tick order (five entries; the duplicate tick
        // is deduped rather than replacing the frontier).
        expect((buf as any).timeline.length).toBe(5);

        // After the late packet the frame clock keeps moving forward and the
        // render stays at/above the pre-late value (clamps to newest tick 5).
        buf.apply(world, 1900, [Position], () => false);
        const afterLate = world.get(localEid, Position).x;
        expect(afterLate).toBeGreaterThanOrEqual(beforeLate - 1e-9);
        expect(afterLate).toBeCloseTo(40, 5);

        // A further frame with monotonic now must not retreat either.
        buf.apply(world, 2000, [Position], () => false);
        expect(world.get(localEid, Position).x).toBeGreaterThanOrEqual(afterLate - 1e-9);
    });

    test('reordered missing-middle snapshot is placed by serverTick and rendered forward across frames', () => {
        const { world, serverToLocal, localEid } = setup();
        // receivedAt follows the tick grid so the tick-rate estimate is exact;
        // arrival order deliberately swaps ticks 4 and 5/6.
        const buf = new SnapshotInterpolation(serverToLocal, 16, 0, 5000);

        buf.record(snap(1100, 1, [{ serverEid: 100, comp: Position, value: { x: 0, y: 0 } }]));
        buf.record(snap(1200, 2, [{ serverEid: 100, comp: Position, value: { x: 10, y: 0 } }]));
        buf.record(snap(1300, 3, [{ serverEid: 100, comp: Position, value: { x: 20, y: 0 } }]));
        buf.record(snap(1500, 5, [{ serverEid: 100, comp: Position, value: { x: 50, y: 0 } }]));
        buf.record(snap(1600, 6, [{ serverEid: 100, comp: Position, value: { x: 60, y: 0 } }]));
        // Late tick 4 fills the hole; its receivedAt is its tick-grid slot.
        buf.record(snap(1400, 4, [{ serverEid: 100, comp: Position, value: { x: 40, y: 0 } }]));

        expect((buf as any).timeline.oldest().tick).toBe(1);
        expect((buf as any).timeline.newest().tick).toBe(6);
        expect((buf as any).timeline.at(3).sample.serverTick).toBe(4);

        const rendered: number[] = [];
        // First frame targets render tick 4.5: straddles the late-inserted
        // tick 4 (x=40) and tick 5 (x=50) → 45. A last-received-wins buffer
        // would instead be anchored on tick 4 / the arrival tail.
        buf.apply(world, 1450, [Position], () => false);
        rendered.push(world.get(localEid, Position).x);
        expect(rendered[0]).toBeCloseTo(45, 5);

        for (const now of [1550, 1650, 1750]) {
            buf.apply(world, now, [Position], () => false);
            rendered.push(world.get(localEid, Position).x);
        }
        // Play-out values must be non-decreasing even though packets arrived
        // out of order.
        for (let i = 1; i < rendered.length; i++) {
            expect(rendered[i]!).toBeGreaterThanOrEqual(rendered[i - 1]! - 1e-9);
        }
        // Ends on the frontier value (tick 6, x=60).
        expect(rendered[rendered.length - 1]).toBeCloseTo(60, 5);
    });

    test('entity absent for the threshold of consecutive tail snapshots has components removed, then rewrites on return', () => {
        const { world, serverToLocal, localEid } = setup();
        const buf = new SnapshotInterpolation(serverToLocal, 16, 0, 5000);

        buf.record(snap(0, 1, [{ serverEid: 100, comp: Position, value: { x: 10, y: 0 } }]));
        buf.record(snap(100, 2, [{ serverEid: 100, comp: Position, value: { x: 20, y: 0 } }]));
        buf.record(snap(200, 3, []));

        // Only one trailing omission so far (threshold defaults to 3): keep.
        buf.apply(world, 250, [Position], () => false);
        expect(world.has(localEid, Position)).toBe(true);

        buf.record(snap(300, 4, []));
        buf.apply(world, 350, [Position], () => false);
        // Two trailing omissions: still under the default threshold of 3.
        expect(world.has(localEid, Position)).toBe(true);

        buf.record(snap(400, 5, []));
        buf.apply(world, 450, [Position], () => false);
        // Three consecutive newest snapshots (ticks 3, 4, 5) omit the entity:
        // its synced component is removed from the local world.
        expect(world.has(localEid, Position)).toBe(false);

        // The entity reappears on a frontier tick with fresh state: the
        // component is re-added and written.
        buf.record(snap(500, 6, [{ serverEid: 100, comp: Position, value: { x: 77, y: 88 } }]));
        buf.apply(world, 550, [Position], () => false);
        expect(world.has(localEid, Position)).toBe(true);
        expect(world.get(localEid, Position).x).toBeCloseTo(77, 5);
        expect(world.get(localEid, Position).y).toBeCloseTo(88, 5);
    });

    test('absenceThreshold is configurable and reaps after the configured streak', () => {
        const world = new World({ maxEntities: 8, components: [Position] });
        const serverToLocal = new Map<number, number>();
        const localEid = world.spawn();
        world.add(localEid, Position, { x: 1, y: 1 });
        serverToLocal.set(100, localEid);

        const buf = new SnapshotInterpolation(serverToLocal, 16, 0, 5000, 500, 100, 250, undefined, 2);
        expect(buf.absenceLimit).toBe(2);

        buf.record(snap(0, 1, [{ serverEid: 100, comp: Position, value: { x: 10, y: 0 } }]));
        buf.record(snap(100, 2, []));
        buf.apply(world, 150, [Position], () => false);
        // One omission < threshold 2.
        expect(world.has(localEid, Position)).toBe(true);

        buf.record(snap(200, 3, []));
        buf.apply(world, 250, [Position], () => false);
        // Two consecutive omissions → removed.
        expect(world.has(localEid, Position)).toBe(false);

        buf.setAbsenceThreshold(1);
        buf.record(snap(300, 4, [{ serverEid: 100, comp: Position, value: { x: 5, y: 0 } }]));
        buf.apply(world, 350, [Position], () => false);
        expect(world.has(localEid, Position)).toBe(true);
    });

    test('reaping never removes or overwrites predicted/skipped entities while other entities are reaped', () => {
        const world = new World({ maxEntities: 16, components: [Position] });
        const serverToLocal = new Map<number, number>();

        // Entity 100 is the locally predicted player: skip predicate always true.
        const predicted = world.spawn();
        world.add(predicted, Position, { x: 999, y: 999 });
        serverToLocal.set(100, predicted);

        // Entity 200 is an ordinary remote peer that vanishes.
        const peer = world.spawn();
        world.add(peer, Position, { x: 1, y: 1 });
        serverToLocal.set(200, peer);

        const buf = new SnapshotInterpolation(serverToLocal, 16, 0, 5000, 500, 100, 250, undefined, 2);

        buf.record(snap(0, 1, [
            { serverEid: 100, comp: Position, value: { x: 10, y: 10 } },
            { serverEid: 200, comp: Position, value: { x: 20, y: 20 } },
        ]));
        buf.record(snap(100, 2, []));
        buf.record(snap(200, 3, []));

        buf.apply(world, 300, [Position], (e) => e === predicted);

        // Predicted entity keeps its reconciled values and its component.
        expect(world.has(predicted, Position)).toBe(true);
        expect(world.get(predicted, Position).x).toBe(999);
        expect(world.get(predicted, Position).y).toBe(999);

        // The non-skipped vanished peer is reaped.
        expect(world.has(peer, Position)).toBe(false);

        // Even when the predicted server id reappears with snapshot data, the
        // skip path keeps the local prediction authoritative.
        buf.record(snap(300, 4, [{ serverEid: 100, comp: Position, value: { x: 500, y: 500 } }]));
        buf.apply(world, 400, [Position], (e) => e === predicted);
        expect(world.get(predicted, Position).x).toBe(999);
        expect(world.get(predicted, Position).y).toBe(999);
        expect(world.has(peer, Position)).toBe(false);
    });

    test('snapshot pool releases each buffered map exactly once across capacity eviction and clear', () => {
        const pool = new SnapshotPool();
        const counts = new Map<Map<number, (Record<string, number> | null)[]>, number>();
        const originalRelease = pool.release.bind(pool);
        pool.release = ((map: Map<number, (Record<string, number> | null)[]>) => {
            counts.set(map, (counts.get(map) ?? 0) + 1);
            if ((counts.get(map) ?? 0) > 1) throw new Error('snapshot map released more than once');
            return originalRelease(map);
        }) as typeof pool.release;

        const world = new World({ maxEntities: 4, components: [Position] });
        const serverToLocal = new Map<number, number>();
        const localEid = world.spawn();
        world.add(localEid, Position, { x: 0, y: 0 });
        serverToLocal.set(1, localEid);

        const buf = new SnapshotInterpolation(serverToLocal, 3, 0, 1e9, 500, 100, 250, pool);
        const maps: Map<number, (Record<string, number> | null)[]>[] = [];
        for (let t = 1; t <= 6; t++) {
            const m = new Map<number, (Record<string, number> | null)[]>([
                [1, [{ x: t, y: 0 }]],
            ]);
            maps.push(m);
            buf.record({ receivedAt: t * 100, serverTick: t, entityIds: [1], componentValuesByEntity: m });
        }

        // Capacity 3: ticks 1..3 were evicted one by one during recording.
        expect(counts.size).toBe(3);
        for (const m of maps.slice(0, 3)) expect(counts.get(m)).toBe(1);

        // clear() releases the three surviving maps; every map exactly once.
        buf.clear();
        expect(counts.size).toBe(6);
        for (const m of maps) expect(counts.get(m)).toBe(1);

        // A second clear has nothing to release and must not re-release.
        buf.clear();
        expect(counts.size).toBe(6);
        for (const m of maps) expect(counts.get(m)).toBe(1);

        // The real pool underneath must not contain the same map twice:
        // acquiring six maps returns six distinct instances.
        const acquired = new Set<unknown>();
        for (let i = 0; i < 6; i++) acquired.add(pool.acquireMap());
        expect(acquired.size).toBe(6);
    });

    test('stale reset and late reorder release pool maps without duplication', () => {
        const pool = new SnapshotPool();
        const counts = new Map<Map<number, (Record<string, number> | null)[]>, number>();
        const originalRelease = pool.release.bind(pool);
        pool.release = ((map: Map<number, (Record<string, number> | null)[]>) => {
            counts.set(map, (counts.get(map) ?? 0) + 1);
            if ((counts.get(map) ?? 0) > 1) throw new Error('snapshot map released more than once');
            return originalRelease(map);
        }) as typeof pool.release;

        const serverToLocal = new Map<number, number>();
        const buf = new SnapshotInterpolation(serverToLocal, 16, 0, 300, 500, 100, 250, pool);
        const maps: Map<number, (Record<string, number> | null)[]>[] = [];
        const record = (receivedAt: number, tick: number, x: number): void => {
            const m = new Map<number, (Record<string, number> | null)[]>([[1, [{ x, y: 0 }]]]);
            maps.push(m);
            buf.record({ receivedAt, serverTick: tick, entityIds: [1], componentValuesByEntity: m });
        };

        record(1000, 1, 0);
        record(1100, 2, 10);
        record(1200, 3, 20);
        record(1300, 5, 50);
        record(1400, 6, 60);
        expect(counts.size).toBe(0);

        // Late tick 4 arrives after a wall gap beyond the stale window but is
        // behind the frontier: no eviction, no pool release.
        record(1900, 4, 40);
        expect(counts.size).toBe(0);
        expect((buf as any).timeline.length).toBe(6);

        // clear releases all six maps exactly once.
        buf.clear();
        expect(counts.size).toBe(6);
        for (const m of maps) expect(counts.get(m)).toBe(1);
    });

    test('genuine stale-window reset releases wiped maps once and clear releases the survivor', () => {
        const pool = new SnapshotPool();
        const counts = new Map<Map<number, (Record<string, number> | null)[]>, number>();
        const originalRelease = pool.release.bind(pool);
        pool.release = ((map: Map<number, (Record<string, number> | null)[]>) => {
            counts.set(map, (counts.get(map) ?? 0) + 1);
            if ((counts.get(map) ?? 0) > 1) throw new Error('snapshot map released more than once');
            return originalRelease(map);
        }) as typeof pool.release;

        const serverToLocal = new Map<number, number>();
        const buf = new SnapshotInterpolation(serverToLocal, 8, 0, 300, 500, 100, 250, pool);

        const m1 = new Map<number, (Record<string, number> | null)[]>([[1, [{ x: 0, y: 0 }]]]);
        const m2 = new Map<number, (Record<string, number> | null)[]>([[1, [{ x: 10, y: 0 }]]]);
        const m3 = new Map<number, (Record<string, number> | null)[]>([[1, [{ x: 100, y: 0 }]]]);
        buf.record({ receivedAt: 1000, serverTick: 1, entityIds: [1], componentValuesByEntity: m1 });
        buf.record({ receivedAt: 1100, serverTick: 2, entityIds: [1], componentValuesByEntity: m2 });
        // A real idle gap on a frontier packet (tick 3, 9900ms later) triggers
        // the stale reset: the Timeline evicts m1/m2 through onEvict once each.
        buf.record({ receivedAt: 11000, serverTick: 3, entityIds: [1], componentValuesByEntity: m3 });
        expect(counts.get(m1)).toBe(1);
        expect(counts.get(m2)).toBe(1);
        expect(counts.size).toBe(2);
        expect((buf as any).timeline.length).toBe(1);
        expect((buf as any).timeline.newest().sample.componentValuesByEntity).toBe(m3);

        // clear releases the surviving m3 exactly once; m1/m2 are not re-released.
        buf.clear();
        expect(counts.size).toBe(3);
        expect(counts.get(m1)).toBe(1);
        expect(counts.get(m2)).toBe(1);
        expect(counts.get(m3)).toBe(1);
    });
});

describe('SnapshotInterpolation apply with mixed-field components', () => {
    const Position = defineComponent('MixPosition', {
        schema: { x: f32, y: f32 },
        sync: networked({ rate: 'every-tick', interest: 'global', interp: 'lerp' }),
    });
    const Rotation = defineComponent('MixRotation', {
        schema: { x: f32, y: f32, z: f32, w: f32 },
        sync: networked({ rate: 'every-tick', interest: 'global', interp: 'slerp' }),
    });

    test('reuses per-component scratch without leaking keys across components', () => {
        // world.update iterates the object's keys, so a scratch shared between
        // Position (2 fields) and Rotation (4 fields) would crash on stale keys.
        const world = new World({ maxEntities: 4, components: [Position, Rotation] });
        const serverToLocal = new Map<number, number>();
        const e = world.spawn();
        world.add(e, Position, { x: 0, y: 0 });
        world.add(e, Rotation, { x: 0, y: 0, z: 0, w: 1 });
        serverToLocal.set(1, e);

        const snap = (tick: number, receivedAt: number, p: [number, number], r: [number, number, number, number]) =>
            ({
                receivedAt,
                serverTick: tick,
                entityIds: [1],
                componentValuesByEntity: new Map([
                    [1, [{ x: p[0], y: p[1] }, { x: r[0], y: r[1], z: r[2], w: r[3] }]],
                ]),
            }) as any;

        const buf = new SnapshotInterpolation(serverToLocal, 8, 0, 300);
        buf.record(snap(0, 0, [0, 0], [0, 0, 0, 1]));
        buf.record(snap(1, 100, [10, 20], [0, 0, Math.SQRT1_2, Math.SQRT1_2]));
        expect(() => buf.apply(world, 50, [Position, Rotation], () => false)).not.toThrow();

        const p = world.get(e, Position);
        expect(p.x).toBeGreaterThan(0);
        expect(p.y).toBeGreaterThan(0);
    });
});
