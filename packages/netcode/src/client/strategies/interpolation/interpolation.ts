import { lerp } from 'murow/core/lerp';
import { Timeline } from 'murow/core/timeline';
import { SlewClock } from 'murow/core/clock';
import type { Component, Entity, World } from 'murow/ecs';
import type { SyncSpec, InterpolationMode } from '../../../components/sync-spec';
import { PeerRenderStrategy } from '../strategy';
import type { ServerEntityLookup } from '../../server-entity-map';
import type { SnapshotPool } from '../../../codec/snapshot-pool';
import type { PeerRenderContext } from '../strategy';

export interface BufferedSnapshot {
    receivedAt: number;
    serverTick: number;
    entityIds: number[];
    componentValuesByEntity: Map<number, (Record<string, number> | null)[]>;
}

const entityValueAt = (
    snap: BufferedSnapshot,
    serverEid: number,
    ci: number,
): Record<string, any> | undefined => snap.componentValuesByEntity.get(serverEid)?.[ci] ?? undefined;

function modeFor(c: Component<any>): InterpolationMode {
    const sync = c.__sync as SyncSpec | undefined;
    return sync?.interp ?? 'lerp';
}

/**
 * The four field names holding a quaternion, if this component looks like one:
 * `x`/`y`/`z`/`w` by name, or exactly four fields in declaration order. `null`
 * for anything else (slerp then falls back to lerp).
 */
function quaternionFields(c: Component<any>): [string, string, string, string] | null {
    const names = c.fieldNames as string[];
    const byName = ['x', 'y', 'z', 'w'];
    if (byName.every((n) => names.includes(n))) return ['x', 'y', 'z', 'w'];
    if (names.length === 4) return [names[0], names[1], names[2], names[3]];
    return null;
}

/**
 * Shortest-arc spherical interpolation of two unit quaternions (x,y,z,w).
 * Writes into `out` and returns it, so callers can reuse one scratch array.
 */
function slerpQuatInto(
    ax: number, ay: number, az: number, aw: number,
    bx: number, by: number, bz: number, bw: number,
    t: number,
    out: number[],
): number[] {
    let dot = ax * bx + ay * by + az * bz + aw * bw;
    if (dot < 0) {
        bx = -bx; by = -by; bz = -bz; bw = -bw; dot = -dot;
    }
    if (dot > 0.9995) {
        // Nearly parallel: lerp then renormalize.
        const x = lerp(ax, bx, t), y = lerp(ay, by, t), z = lerp(az, bz, t), w = lerp(aw, bw, t);
        const inv = 1 / (Math.hypot(x, y, z, w) || 1);
        out[0] = x * inv; out[1] = y * inv; out[2] = z * inv; out[3] = w * inv;
        return out;
    }
    const theta0 = Math.acos(dot);
    const theta = theta0 * t;
    const sinTheta = Math.sin(theta);
    const sinTheta0 = Math.sin(theta0);
    const s0 = Math.cos(theta) - (dot * sinTheta) / sinTheta0;
    const s1 = sinTheta / sinTheta0;
    out[0] = s0 * ax + s1 * bx;
    out[1] = s0 * ay + s1 * by;
    out[2] = s0 * az + s1 * bz;
    out[3] = s0 * aw + s1 * bw;
    return out;
}

/** Desync past which the play-out clock hard-snaps instead of warping. */
const DEFAULT_MAX_DESYNC = 500;

/** Largest data gap (ms) the buffer interpolates across; bigger gaps hold the last value. */
const DEFAULT_MAX_BRIDGE_GAP = 250;

/**
 * How many consecutive newest, tick-ordered snapshots may omit a server
 * entity before its synced components are reaped from the local world.
 * Short holes (loss, idle ticks) stay on the interpolation/bridge path; a
 * sustained absence means the peer left the game or the interest scope.
 */
const DEFAULT_ABSENCE_THRESHOLD = 3;

/** Shared empty set for optional skip-set parameters (never mutated). */
const EMPTY_SET: ReadonlySet<number> = new Set<number>();

/**
 * Snapshot-interpolation strategy: renders peer entities `delay` ms behind the
 * newest snapshot, lerping between the two snapshots straddling that past time.
 * Composes a core `Timeline` (snapshot history, kept in serverTick order) and a
 * core `SlewClock` (play-out clock, guarded by a monotonic high-water mark).
 * Predicted entities are skipped; reconciliation drives them.
 *
 * Entities absent from the newest `absenceThreshold` tick-ordered snapshots
 * have their synced components removed from the local world (the entity and
 * its mapping survive, so a reappearing frontier snapshot re-adds them); the
 * skip predicate protects predicted entities from that removal. Snapshot value
 * storage is released to the optional pool on the Timeline's single eviction
 * path, so capacity eviction and `clear()` never release the same map twice.
 */
export class SnapshotInterpolation {
    private serverToLocal: ServerEntityLookup;
    private timeline: Timeline<BufferedSnapshot>;
    private clock = new SlewClock();
    private smoothedTickRateMs: number;
    private readonly seenScratch = new Set<number>();
    /**
     * One reused result object per component index. Must be per-component: 
     * `world.update` iterates the object's keys, so a shared object would leak 
     * stale fields from the previous component.
     */
    private readonly valueScratch: Record<string, number>[] = [];
    /** Per-component field-array bundles for direct SoA writes, cached per apply. */
    private readonly bundleScratch: any[] = [];
    /** Per-component quaternion field names (slerp), cached per apply. */
    private readonly quatFieldScratch: ([string, string, string, string] | null)[] = [];
    /** Reused slerp result, so per-frame interpolation allocates nothing. */
    private readonly quatScratch: number[] = [0, 0, 0, 0];
    private nominalTickMs: number;
    delay: number;
    maxDesync: number;
    maxBridgeGap: number;
    /** Consecutive tail snapshots omitting an entity before its components are removed. */
    private absenceThreshold: number;
    /** Every server entity id that has ever appeared in a recorded snapshot (until clear). */
    private readonly knownServerEids = new Set<number>();
    /**
     * Server ids reaped on the current {@link apply}. The interpolation loop
     * must not write old history back for these until a frontier snapshot
     * brings the entity back. Reused across applies.
     */
    private readonly retiredScratch = new Set<number>();
    /** High-water mark of the rendered tick, so a reordered packet cannot pull play-out back. */
    private lastRenderTick = Number.NEGATIVE_INFINITY;

    constructor(
        serverToLocal: ServerEntityLookup,
        capacity: number,
        delayMs: number,
        staleWindowMs: number,
        maxDesyncMs: number = DEFAULT_MAX_DESYNC,
        nominalTickMs: number = 0,
        maxBridgeGapMs: number = DEFAULT_MAX_BRIDGE_GAP,
        pool?: SnapshotPool,
        absenceThreshold?: number,
    ) {
        this.serverToLocal = serverToLocal;
        this.timeline = new Timeline<BufferedSnapshot>(capacity, staleWindowMs);
        if (pool !== undefined) {
            // Single release ownership: the Timeline invokes this exactly once
            // per entry it drops (capacity eviction, stale reset, or clear).
            this.timeline.onEvict = (s) => pool.release(s.componentValuesByEntity);
        }
        this.delay = delayMs;
        this.maxDesync = maxDesyncMs;
        this.nominalTickMs = nominalTickMs;
        this.smoothedTickRateMs = nominalTickMs;
        this.maxBridgeGap = maxBridgeGapMs;
        this.absenceThreshold = Math.max(1, Math.floor(absenceThreshold ?? DEFAULT_ABSENCE_THRESHOLD));
    }

    get staleWindow(): number {
        return this.timeline.staleWindow;
    }

    /** Number of consecutive tail snapshots an entity must miss before reaping. */
    get absenceLimit(): number {
        return this.absenceThreshold;
    }

    setDelay(delayMs: number): void {
        this.delay = delayMs;
    }

    setStaleWindow(staleWindowMs: number): void {
        this.timeline.setStaleWindow(staleWindowMs);
    }

    setMaxDesync(maxDesyncMs: number): void {
        this.maxDesync = maxDesyncMs;
    }

    setMaxBridgeGap(maxBridgeGapMs: number): void {
        this.maxBridgeGap = maxBridgeGapMs;
    }

    setAbsenceThreshold(threshold: number): void {
        this.absenceThreshold = Math.max(1, Math.floor(threshold));
    }

    record(snapshot: BufferedSnapshot): void {
        for (const serverEid of snapshot.entityIds) this.knownServerEids.add(serverEid);
        const reset = this.timeline.record(snapshot.serverTick, snapshot.receivedAt, snapshot);
        if (reset) {
            this.smoothedTickRateMs = this.nominalTickMs;
            this.clock.reset();
            this.lastRenderTick = Number.NEGATIVE_INFINITY;
        }
    }

    clear(): void {
        // timeline.clear() evicts every entry through onEvict exactly once,
        // returning each snapshot's pool storage on this single release path.
        this.timeline.clear();
        this.clock.reset();
        this.smoothedTickRateMs = this.nominalTickMs;
        this.knownServerEids.clear();
        this.retiredScratch.clear();
        this.lastRenderTick = Number.NEGATIVE_INFINITY;
    }

    apply(
        world: World,
        now: number,
        components: Component<any>[],
        shouldSkip: (entity: Entity) => boolean,
    ): void {
        const tl = this.timeline;
        if (tl.length === 0) return;

        // Reap entities that have been absent from the newest tick-ordered
        // snapshots for long enough. Runs before any write so the world never
        // keeps a frozen component for a peer that left; the returned set also
        // suppresses old-history writes for those ids in this apply.
        const retired = this.reapAbsentEntities(world, components, shouldSkip);

        const newest = tl.newest()!.sample;
        const oldest = tl.oldest()!.sample;

        let tickRateMs = 0;
        if (tl.length >= 2) {
            const tickSpan = newest.serverTick - oldest.serverTick;
            const wallSpan = tl.latestReceivedAt - oldest.receivedAt;
            const rawTickRateMs = tickSpan > 0 && wallSpan > 0 ? wallSpan / tickSpan : 0;
            if (rawTickRateMs > 0) {
                if (this.smoothedTickRateMs === 0) this.smoothedTickRateMs = rawTickRateMs;
                else this.smoothedTickRateMs = this.smoothedTickRateMs * 0.9 + rawTickRateMs * 0.1;
            }
            tickRateMs = this.smoothedTickRateMs;
        }

        if (tickRateMs === 0) {
            if (now - newest.receivedAt < this.delay) return;
            this.writeSnapshot(world, newest, components, shouldSkip, retired);
            return;
        }

        const ageBeyondDelay = now - newest.receivedAt - this.delay;
        const targetTick = newest.serverTick + ageBeyondDelay / tickRateMs;
        const clockTick = this.clock.advance(targetTick, this.maxDesync / tickRateMs);
        // The play-out cursor only advances: a late reordered snapshot (or a
        // target estimate perturbed by it) must never move rendering back to
        // an earlier tick. SlewClock already steps forward; this high-water
        // mark makes the no-rollback contract explicit at the buffer layer.
        const renderTick = Math.max(clockTick, this.lastRenderTick);
        this.lastRenderTick = renderTick;

        const straddle = tl.straddle(renderTick);
        if (straddle === null) {
            if (renderTick < oldest.serverTick) return;
            this.writeSnapshot(world, newest, components, shouldSkip, retired);
            return;
        }
        const [aIndex, bIndex] = straddle;
        const a = tl.at(aIndex).sample;
        const b = tl.at(bIndex).sample;

        const seen = this.seenScratch;
        seen.clear();
        for (const eid of a.entityIds) seen.add(eid);
        for (const eid of b.entityIds) seen.add(eid);

        // Beyond this many ticks ahead, a missing value is a starved entity
        // (idle), not a transient hole, so hold rather than reach across it.
        const maxBridgeTicks = this.maxBridgeGap / tickRateMs;

        // One field-array bundle per component, so the hot loop writes straight
        // into the world's SoA instead of building an object per value.
        const bundles = this.bundleScratch;
        const qfs = this.quatFieldScratch;
        for (let ci = 0; ci < components.length; ci++) {
            const c = components[ci]!;
            bundles[ci] = world.fields(c) as any;
            qfs[ci] = modeFor(c) === 'slerp' ? quaternionFields(c) : null;
        }

        for (const serverEid of seen) {
            const localEid = this.serverToLocal.get(serverEid);
            if (localEid === undefined) continue;
            if (shouldSkip(localEid)) continue;
            // Reaped this apply: do not let old straddling history re-add the
            // components we just removed. A frontier snapshot containing the
            // entity clears the retirement on the next apply.
            if (retired.has(serverEid)) continue;

            for (let ci = 0; ci < components.length; ci++) {
                const c = components[ci]!;
                let aIdx = aIndex;
                let va = entityValueAt(a, serverEid, ci);
                while (va === undefined && aIdx > 0) {
                    aIdx--;
                    va = entityValueAt(tl.at(aIdx).sample, serverEid, ci);
                }

                let bIdx = bIndex;
                let vb = entityValueAt(b, serverEid, ci);
                while (vb === undefined && bIdx < tl.length - 1) {
                    bIdx++;
                    vb = entityValueAt(tl.at(bIdx).sample, serverEid, ci);
                }

                if (va === undefined && vb === undefined) continue;

                const has = world.has(localEid, c);
                const names = c.fieldNames as string[];
                const f = bundles[ci]!;

                // Copy a single source verbatim (no interpolation).
                if (vb === undefined || (va !== undefined && modeFor(c) === 'none')) {
                    const src = vb === undefined ? va! : vb;
                    if (has) for (let k = 0; k < names.length; k++) f[names[k]!]![localEid] = src[names[k]!];
                    else world.add(localEid, c, src as any);
                    continue;
                }
                if (va === undefined) {
                    if (has) for (let k = 0; k < names.length; k++) f[names[k]!]![localEid] = vb[names[k]!];
                    else world.add(localEid, c, vb as any);
                    continue;
                }

                const mode = modeFor(c);
                const bTick = tl.at(bIdx).sample.serverTick;
                let aTick = tl.at(aIdx).sample.serverTick;
                // Samples straddling a gap bigger than the bridge limit mean the
                // entity was starved (idle). Hold until one tick before it
                // reappears, then ramp in over that single tick.
                if (bTick - aTick > maxBridgeTicks) aTick = bTick - 1;
                const wideSpan = bTick - aTick;
                const wideT = wideSpan > 0
                    ? Math.min(1, Math.max(0, (renderTick - aTick) / wideSpan))
                    : 0;

                if (mode === 'step') {
                    const src = wideT < 0.5 ? va : vb;
                    if (has) for (let k = 0; k < names.length; k++) f[names[k]!]![localEid] = src[names[k]!];
                    else world.add(localEid, c, src as any);
                    continue;
                }

                const qf = qfs[ci];
                if (has) {
                    if (qf !== null) {
                        const q = slerpQuatInto(
                            va[qf[0]] as number, va[qf[1]] as number, va[qf[2]] as number, va[qf[3]] as number,
                            vb[qf[0]] as number, vb[qf[1]] as number, vb[qf[2]] as number, vb[qf[3]] as number,
                            wideT, this.quatScratch,
                        );
                        for (let k = 0; k < names.length; k++) {
                            const name = names[k]!;
                            const qi = qf.indexOf(name);
                            f[name]![localEid] = qi === -1
                                ? lerp(va[name] as number, vb[name] as number, wideT)
                                : q[qi]!;
                        }
                    } else {
                        for (let k = 0; k < names.length; k++) {
                            const name = names[k]!;
                            f[name]![localEid] = lerp(va[name] as number, vb[name] as number, wideT);
                        }
                    }
                } else {
                    // First appearance: build one object and let the world allocate.
                    const out = (this.valueScratch[ci] ??= {});
                    if (qf !== null) {
                        const q = slerpQuatInto(
                            va[qf[0]] as number, va[qf[1]] as number, va[qf[2]] as number, va[qf[3]] as number,
                            vb[qf[0]] as number, vb[qf[1]] as number, vb[qf[2]] as number, vb[qf[3]] as number,
                            wideT, this.quatScratch,
                        );
                        for (const name of names) {
                            const qi = qf.indexOf(name);
                            out[name] = qi === -1 ? lerp(va[name] as number, vb[name] as number, wideT) : q[qi]!;
                        }
                    } else {
                        for (const name of names) {
                            out[name] = lerp(va[name] as number, vb[name] as number, wideT);
                        }
                    }
                    world.add(localEid, c, out as any);
                }
            }
        }
    }

    /**
     * Reap synced components of server entities absent from the newest
     * `absenceThreshold` tick-ordered snapshots.
     *
     * Presence is counted from the tick-sorted tail (never arrival order), so
     * a late reordered packet cannot reset the streak. Once the streak reaches
     * the threshold every synced component is removed from the mapped local
     * entity; the entity itself and the server-to-local mapping stay alive so a
     * later frontier snapshot can write the components again (the write path
     * re-adds them via `world.add`).
     *
     * Entities whose local entity is reported by `shouldSkip` (predicted /
     * locally driven) are exempt: reconciliation owns them and the removal must
     * never touch a predicted entity.
     *
     * Returns the reused scratch set of reaped server ids for this apply; the
     * caller must not retain it across calls.
     */
    private reapAbsentEntities(
        world: World,
        components: Component<any>[],
        shouldSkip: (entity: Entity) => boolean,
    ): Set<number> {
        const retired = this.retiredScratch;
        retired.clear();
        const tl = this.timeline;
        if (this.absenceThreshold <= 0 || tl.length === 0 || this.knownServerEids.size === 0) {
            return retired;
        }

        // Only the newest `threshold` entries matter: the trailing omission
        // streak either reaches the threshold inside this window or is reset
        // by a snapshot that contains the entity.
        const tailCount = Math.min(this.absenceThreshold, tl.length);
        for (const serverEid of this.knownServerEids) {
            let missing = 0;
            for (let i = tl.length - 1; i >= tl.length - tailCount; i--) {
                if (tl.at(i)!.sample.entityIds.includes(serverEid)) break;
                missing++;
            }
            if (missing < this.absenceThreshold) continue;

            const localEid = this.serverToLocal.get(serverEid);
            if (localEid === undefined) continue;
            if (shouldSkip(localEid)) continue;

            for (const c of components) world.remove(localEid, c);
            retired.add(serverEid);
        }
        return retired;
    }

    private writeSnapshot(
        world: World,
        snap: BufferedSnapshot,
        components: Component<any>[],
        shouldSkip: (entity: Entity) => boolean,
        retired: ReadonlySet<number> = EMPTY_SET,
    ): void {
        const bundles = this.bundleScratch;
        for (let ci = 0; ci < components.length; ci++) bundles[ci] = world.fields(components[ci]!) as any;

        for (const serverEid of snap.entityIds) {
            if (retired.has(serverEid)) continue;
            const localEid = this.serverToLocal.get(serverEid);
            if (localEid === undefined) continue;
            if (shouldSkip(localEid)) continue;
            const comps = snap.componentValuesByEntity.get(serverEid);
            if (comps === undefined) continue;
            for (let ci = 0; ci < components.length; ci++) {
                const c = components[ci]!;
                const v = comps[ci];
                if (v == null) continue;
                if (world.has(localEid, c)) {
                    const f = bundles[ci]!;
                    const names = c.fieldNames as string[];
                    for (let k = 0; k < names.length; k++) {
                        const name = names[k]!;
                        f[name]![localEid] = v[name];
                    }
                } else {
                    world.add(localEid, c, v as any);
                }
            }
        }
    }
}

/** Options for {@link SnapshotInterpolationStrategy}. */
export interface SnapshotInterpolationOptions {
    /** Snapshot interpolation delay, ms. Default 100. */
    delay?: number;
    /** Max ms between snapshots before history is dropped. Default `delay * 2 + 100`. */
    staleWindow?: number;
    /** Desync past which the play-out clock snaps instead of warping, ms. Default 500. */
    maxDesync?: number;
    /** Largest data gap held instead of bridged, ms. Default 250. */
    maxBridgeGap?: number;
    /** Snapshot ring capacity. Defaults to the context capacity. */
    capacity?: number;
    /**
     * Number of consecutive newest tick-ordered snapshots that may omit a
     * server entity before its synced components are removed from the local
     * world (predicted/skipped entities are exempt). Default 3.
     */
    absenceThreshold?: number;
}

/**
 * The default peer-render strategy: renders peer entities `delay` ms behind
 * newest, interpolating between the snapshots straddling that past time. The
 * Source-engine model, right for action games, MMOs, MOBAs, and `.io` titles.
 *
 * Pass an instance as `GameClient`'s `strategy`; the client binds the context.
 */
export class SnapshotInterpolationStrategy extends PeerRenderStrategy {
    private inner: SnapshotInterpolation | null = null;

    constructor(private readonly options: SnapshotInterpolationOptions = {}) {
        super();
    }

    protected override onBind(ctx: PeerRenderContext): void {
        const delay = this.options.delay ?? 100;
        const staleWindow = this.options.staleWindow ?? delay * 2 + 100;
        this.delay = delay;
        this.inner = new SnapshotInterpolation(
            ctx.serverToLocal,
            this.options.capacity ?? ctx.capacity,
            delay,
            staleWindow,
            this.options.maxDesync,
            ctx.tickIntervalMs,
            this.options.maxBridgeGap,
            ctx.snapshotPool,
            this.options.absenceThreshold,
        );
    }

    record(snapshot: BufferedSnapshot): void {
        this.inner?.record(snapshot);
    }

    apply(world: World, now: number, components: Component<any>[], shouldSkip: (entity: Entity) => boolean): void {
        this.inner?.apply(world, now, components, shouldSkip);
    }

    clear(): void {
        this.inner?.clear();
    }

    override setDelay(ms: number): void {
        this.delay = ms;
        this.inner?.setDelay(ms);
    }
    override setMaxDesync(ms: number): void {
        this.inner?.setMaxDesync(ms);
    }
    override setMaxBridgeGap(ms: number): void {
        this.inner?.setMaxBridgeGap(ms);
    }
    override setStaleWindow(ms: number): void {
        this.inner?.setStaleWindow(ms);
    }

    /** Tune how many consecutive missing snapshots trigger component removal. */
    setAbsenceThreshold(threshold: number): void {
        this.inner?.setAbsenceThreshold(threshold);
    }
}
