// Boids control wiring and the predator idx-0 invariant (task: behaviour/speed/count consistency across
// mode switches, speed slider, Reset and count rebuilds).
//
// The page's initBoids() is driven here with a fake DOM (the same ids/controls index.html ships) and the
// recording mock device from test/helpers/mock-gpu.mjs, so the Reset / count-rebuild state preservation,
// the slider <-> simulation agreement and the destruction of every old GPU buffer are tested as a user
// drives them — no browser and no real GPU. The predator check compares the deployed float64 reference
// (js/refs/boids.js, the same oracle test/gpu/boids-measure.gpu.test.mjs runs against the real WGSL in CI)
// with an f32-faithful port of the compute shader's predator branch and with the shipped WGSL source.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { initBoids, BoidsSimulation, wgslModules } from '../js/examples/boids.js';
import { boidsStepAt } from '../js/refs/boids.js';
import { mockDevice } from './helpers/mock-gpu.mjs';
import { structLayout, decodeStruct, moduleCode } from './helpers/wgsl-layout.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const computeCode = moduleCode({ wgslModules }, 'compute');
const renderCode = moduleCode({ wgslModules }, 'render');
const paramsLayout = structLayout(computeCode, 'Params');
const renderUniformLayout = structLayout(renderCode, 'Uniforms');
const refsSource = readFileSync(join(here, '..', 'js', 'refs', 'boids.js'), 'utf8');

// ---- fake DOM -------------------------------------------------------------------------------------------

class FakeElement {
    constructor(id, { value, textContent = '', dataset = {}, tag = 'div' } = {}) {
        this.id = id;
        this.tagName = tag.toUpperCase();
        if (value !== undefined) this.value = String(value);
        this.textContent = textContent;
        this.innerHTML = '';
        this.dataset = dataset;
        this.width = 1000;
        this.height = 700;
        this._listeners = new Map();
    }
    addEventListener(type, fn) {
        if (!this._listeners.has(type)) this._listeners.set(type, []);
        this._listeners.get(type).push(fn);
    }
    removeEventListener() {}
    dispatch(type, event = {}) {
        const ev = { type, target: this, currentTarget: this, ...event };
        for (const fn of [...(this._listeners.get(type) ?? [])]) fn(ev);
    }
    click() { this.dispatch('click'); }
    getBoundingClientRect() {
        return { left: 0, top: 0, right: this.width, bottom: this.height, width: this.width, height: this.height };
    }
    getContext() {
        return { configure() {}, getCurrentTexture: () => ({ createView: () => ({}) }) };
    }
}

function createDom() {
    const els = {
        'canvas-boids': new FakeElement('canvas-boids', { tag: 'canvas' }),
        'output-boids': new FakeElement('output-boids'),
        'btn-boids-start': new FakeElement('btn-boids-start', { tag: 'button' }),
        'btn-boids-pause': new FakeElement('btn-boids-pause', { tag: 'button' }),
        'btn-boids-reset': new FakeElement('btn-boids-reset', { tag: 'button' }),
        'boids-count': new FakeElement('boids-count', { value: 2000, tag: 'input' }),
        'boids-count-value': new FakeElement('boids-count-value', { textContent: '2000' }),
        'boids-speed': new FakeElement('boids-speed', { value: 40, tag: 'input' }),
        'boids-speed-value': new FakeElement('boids-speed-value', { textContent: '40' }),
    };
    const behaviorButtons = ['flock', 'predator', 'scatter', 'vortex']
        .map(b => new FakeElement(`boids-behavior-${b}`, { tag: 'button', dataset: { behavior: b }, textContent: b }));
    const document = {
        getElementById: (id) => els[id] ?? null,
        querySelectorAll: (selector) => (selector === '.boids-behavior' ? behaviorButtons : []),
    };
    return { document, els, behaviorButtons };
}

// mockDevice()'s buffers are plain objects with a no-op destroy(); wrap createBuffer so each buffer's
// destroy() records the call and marks the buffer, letting tests prove rebuilds release the old resources.
function trackingDevice() {
    const inner = mockDevice();
    const destroyed = [];
    const device = new Proxy(inner, {
        get(target, prop) {
            if (prop === 'createBuffer') {
                return (desc) => {
                    const buffer = target.createBuffer(desc);
                    buffer.destroy = () => { destroyed.push(buffer); buffer.destroyed = true; };
                    return buffer;
                };
            }
            const value = target[prop];
            return typeof value === 'function' ? value.bind(target) : value;
        },
    });
    return { device, inner, destroyed };
}

async function setupPage() {
    const dom = createDom();
    const saved = {
        document: globalThis.document,
        window: globalThis.window,
        requestAnimationFrame: globalThis.requestAnimationFrame,
    };
    globalThis.document = dom.document;
    globalThis.window = { addEventListener() {}, removeEventListener() {} };
    // Start() runs one synchronous step in animate(); a no-op rAF keeps the test from scheduling a loop.
    globalThis.requestAnimationFrame = () => 0;

    const track = trackingDevice();
    const handle = await initBoids({ device: track.device });

    const restore = () => {
        try { handle.pause(); } catch { /* the mock is permissive; restore must still run */ }
        if (saved.document === undefined) delete globalThis.document; else globalThis.document = saved.document;
        if (saved.window === undefined) delete globalThis.window; else globalThis.window = saved.window;
        if (saved.requestAnimationFrame === undefined) delete globalThis.requestAnimationFrame;
        else globalThis.requestAnimationFrame = saved.requestAnimationFrame;
    };

    return {
        ...dom, handle,
        device: track.device, inner: track.inner, destroyed: track.destroyed,
        restore,
        lastParams() {
            const write = track.inner.lastWrite(handle.paramsBuffer);
            assert.ok(write, 'the current simulation uploaded its Params uniform');
            return decodeStruct(write.bytes, paramsLayout);
        },
    };
}

const outputText = (page) => page.els['output-boids'].innerHTML;

// ---- A1 / requested coverage: mode switch then Reset keeps the mode --------------------------------------

test('switching to predator then Reset rebuilds with predator mode and the panel still reports it', async () => {
    const page = await setupPage();
    try {
        assert.equal(page.handle.behaviorMode, 0, 'initial mode is flock');
        assert.match(outputText(page), /Behavior: Normal Flocking/);

        page.behaviorButtons.find(b => b.dataset.behavior === 'predator').click();
        assert.equal(page.handle.behaviorMode, 1, 'the behavior button applies to the live simulation');
        assert.match(outputText(page), /Behavior: Predator\/Prey/);

        page.els['btn-boids-reset'].click();

        // The returned handle is a stable live view onto the rebuilt simulation.
        assert.equal(page.handle.behaviorMode, 1, 'Reset must not revert predator to flock');
        assert.equal(page.handle.numBoids, 2000, 'Reset keeps the count slider value');
        assert.equal(page.handle.maxSpeed, 4, 'Reset keeps the effective speed');
        assert.match(outputText(page), /Behavior: Predator\/Prey/, 'output panel matches the rebuilt mode');
        assert.match(outputText(page), /Number of boids: 2,000/);
        assert.match(outputText(page), /Max speed: 4\.0/);

        // The params the GPU actually receives on the next step carry mode 1; the render Uniforms do too
        // (the red predator marker is gated on this same mode).
        page.els['btn-boids-start'].click();
        const params = page.lastParams();
        assert.equal(params.behaviorMode, 1);
        assert.equal(params.numBoids, 2000);
        assert.equal(params.maxSpeed, 4);
        const renderUniforms = decodeStruct(page.inner.lastWrite(page.handle.uniformBuffer).bytes, renderUniformLayout);
        assert.deepEqual(renderUniforms, { canvasSize: [1000, 700], behaviorMode: 1 });
    } finally {
        page.restore();
    }
});

// ---- A2 / requested coverage: speed slider is immediate and agrees after Reset ---------------------------

test('speed slider input applies immediately; after Reset the slider, label, sim and panel all show 6.0', async () => {
    const page = await setupPage();
    try {
        const speedSlider = page.els['boids-speed'];
        const speedValue = page.els['boids-speed-value'];

        speedSlider.value = '60'; // 60 / 10 = 6.0 px per step
        speedSlider.dispatch('input');

        assert.equal(page.handle.maxSpeed, 6.0, 'slider input changes the live simulation immediately');
        assert.equal(speedValue.textContent, '60');
        assert.match(outputText(page), /Max speed: 6\.0/, 'the output panel refreshes on slider input');

        page.els['btn-boids-reset'].click();

        assert.equal(page.handle.maxSpeed, 6.0, 'the rebuilt simulation inherits the effective maxSpeed');
        assert.equal(speedSlider.value, '60', 'the speed slider stays at the effective value');
        assert.equal(speedValue.textContent, '60', 'the slider label matches');
        assert.match(outputText(page), /Max speed: 6\.0/, 'the rebuilt panel reports 6.0');

        page.els['btn-boids-start'].click();
        assert.equal(page.lastParams().maxSpeed, 6.0, 'the GPU Params upload uses maxSpeed 6.0');
    } finally {
        page.restore();
    }
});

test('speed slider at 75 (7.5) then a count rebuild keeps speed and the count-slider count', async () => {
    const page = await setupPage();
    try {
        page.els['boids-speed'].value = '75';
        page.els['boids-speed'].dispatch('input');
        assert.equal(page.handle.maxSpeed, 7.5);

        page.els['boids-count'].value = '4000';
        page.els['boids-count'].dispatch('change');

        assert.equal(page.handle.numBoids, 4000, 'rebuild count comes from the count slider');
        assert.equal(page.handle.maxSpeed, 7.5, 'count rebuild inherits the effective speed');
        assert.equal(page.els['boids-count-value'].textContent, '4,000');
        assert.equal(page.els['boids-speed'].value, '75');
        assert.match(outputText(page), /Number of boids: 4,000/);
        assert.match(outputText(page), /Max speed: 7\.5/);

        page.els['btn-boids-start'].click();
        const params = page.lastParams();
        assert.equal(params.numBoids, 4000);
        assert.equal(params.maxSpeed, 7.5);
    } finally {
        page.restore();
    }
});

// ---- A3 + requested coverage: mode survives a count rebuild ----------------------------------------------

test('vortex mode + speed 5.0 + count 4000: count rebuild preserves mode and speed', async () => {
    const page = await setupPage();
    try {
        page.behaviorButtons.find(b => b.dataset.behavior === 'vortex').click();
        page.els['boids-speed'].value = '50';
        page.els['boids-speed'].dispatch('input');
        page.els['boids-count'].value = '4000';
        page.els['boids-count'].dispatch('change');

        assert.equal(page.handle.behaviorMode, 3);
        assert.equal(page.handle.maxSpeed, 5.0);
        assert.equal(page.handle.numBoids, 4000);
        assert.match(outputText(page), /Behavior: Vortex/);
        assert.match(outputText(page), /Max speed: 5\.0/);
        assert.match(outputText(page), /Number of boids: 4,000/);

        page.els['btn-boids-start'].click();
        const params = page.lastParams();
        assert.deepEqual({ mode: params.behaviorMode, speed: params.maxSpeed, n: params.numBoids },
            { mode: 3, speed: 5, n: 4000 });
    } finally {
        page.restore();
    }
});

test('switching modes several times then rebuilding keeps the last selected mode (scatter)', async () => {
    const page = await setupPage();
    try {
        const click = (mode) => page.behaviorButtons.find(b => b.dataset.behavior === mode).click();
        click('predator');
        click('flock');
        click('scatter');
        click('predator');
        click('scatter'); // last selection wins
        page.els['btn-boids-reset'].click();
        assert.equal(page.handle.behaviorMode, 2);
        assert.match(outputText(page), /Behavior: Scatter/);

        page.els['boids-count'].value = '300';
        page.els['boids-count'].dispatch('change');
        assert.equal(page.handle.behaviorMode, 2, 'count rebuild keeps the last mode');
        assert.equal(page.handle.numBoids, 300);
    } finally {
        page.restore();
    }
});

// ---- A4: every rebuild destroys the old simulation's GPU buffers -----------------------------------------

test('Reset and count rebuilds destroy all previous boid/params/uniform buffers (no leak)', async () => {
    const page = await setupPage();
    try {
        const currentBuffers = () => [
            page.handle.boidBuffers[0],
            page.handle.boidBuffers[1],
            page.handle.paramsBuffer,
            page.handle.uniformBuffer,
        ];
        const first = currentBuffers();
        assert.equal(page.destroyed.length, 0, 'nothing destroyed yet');

        page.els['btn-boids-reset'].click();
        for (const buffer of first) assert.equal(buffer.destroyed, true, 'first generation buffer destroyed on Reset');
        assert.equal(page.destroyed.length, 4);

        const second = currentBuffers();
        assert.ok(second.every(b => !b.destroyed), 'rebuilt simulation has live buffers');
        assert.ok(!second.includes(first[0]), 'rebuild allocates fresh buffers');

        page.els['boids-count'].value = '500';
        page.els['boids-count'].dispatch('change');
        for (const buffer of second) assert.equal(buffer.destroyed, true, 'second generation buffers destroyed on count rebuild');
        assert.equal(page.destroyed.length, 8);

        const third = currentBuffers();
        page.els['btn-boids-reset'].click();
        for (const buffer of third) assert.equal(buffer.destroyed, true, 'third generation buffers destroyed on further Reset');
        assert.equal(page.destroyed.length, 12);
        assert.ok(currentBuffers().every(b => !b.destroyed));
    } finally {
        page.restore();
    }
});

test('Reset while running restarts the rebuilt simulation and still destroys the old buffers', async () => {
    const page = await setupPage();
    try {
        page.els['btn-boids-start'].click(); // one synchronous step; rAF is stubbed
        assert.equal(page.handle.running, true);
        const oldBuffers = [page.handle.boidBuffers[0], page.handle.paramsBuffer];

        page.els['btn-boids-reset'].click();
        assert.equal(page.handle.running, true, 'wasRunning carries over to the rebuilt simulation');
        for (const buffer of oldBuffers) assert.equal(buffer.destroyed, true);
        assert.equal(page.destroyed.length, 4);
    } finally {
        page.restore();
    }
});

// ---- BoidsSimulation.reset() itself keeps configuration ----------------------------------------------------

test('BoidsSimulation.reset() re-seeds state but keeps behaviorMode and maxSpeed', () => {
    globalThis.window ??= { addEventListener() {} };
    const device = mockDevice();
    const canvas = {
        width: 800, height: 600,
        addEventListener() {},
        getContext: () => ({ configure() {}, getCurrentTexture: () => ({ createView: () => ({}) }) }),
    };
    const sim = new BoidsSimulation(device, canvas, 12, 5);
    sim.behaviorMode = 2;
    sim.reset();
    assert.equal(sim.frameCount, 0);
    assert.equal(sim.behaviorMode, 2, 'reset() must not force behaviorMode back to flock');
    assert.equal(sim.maxSpeed, 5, 'reset() keeps the effective maxSpeed');
    sim.destroy();
});

// ---- A5 / requested coverage: predator idx 0 acceleration, refs vs shader ---------------------------------

// f32-faithful port of the compute shader's predator `idx == 0u` branch:
//   let center = (params.boundsMin + params.boundsMax) * 0.5;
//   let toCenter = safeNormalize(center - boid.position) * params.maxSpeed * 0.5;
//   acceleration = toCenter;
// WGSL performs each f32 operation with one rounding; Math.fround reproduces that on the CPU.
const f32 = Math.fround;
function shaderPredatorZeroAccel(p, px, py) {
    const cx = f32(f32(p.boundsMin[0] + p.boundsMax[0]) * 0.5);
    const cy = f32(f32(p.boundsMin[1] + p.boundsMax[1]) * 0.5);
    const dx = f32(cx - px);
    const dy = f32(cy - py);
    const len = f32(Math.sqrt(f32(f32(dx * dx) + f32(dy * dy))));
    let nx = 0, ny = 0;
    if (len >= 1e-6) {
        nx = f32(dx / len);
        ny = f32(dy / len);
    }
    return [f32(f32(nx * p.maxSpeed) * 0.5), f32(f32(ny * p.maxSpeed) * 0.5)];
}

const predatorParams = (maxSpeed = 4) => ({
    separationRadius: 25, alignmentRadius: 50, cohesionRadius: 50,
    separationWeight: 1.5, alignmentWeight: 1, cohesionWeight: 1,
    maxSpeed, maxForce: 0.1, boundsMin: [0, 0], boundsMax: [1000, 700],
    mousePos: [500, 350], mouseRadius: 150, mouseForce: 0, behaviorMode: 1,
});

test('predator mode idx 0: refs acceleration is the center-seeking maxSpeed*0.5 vector (hand cases)', (t) => {
    const cases = [
        // boid 0 is 50 px directly above the world center (500, 350): seek direction (0, +1)
        { px: 500, py: 300, maxSpeed: 4, expected: [0, 2] },
        // 30 left and 40 below the center -> unit direction (-0.6, -0.8); *4*0.5
        { px: 530, py: 390, maxSpeed: 4, expected: [-1.2, -1.6] },
        // axis case at the Measure world's speed 5.0 (the vortex/predator slider scenario)
        { px: 500, py: 250, maxSpeed: 5, expected: [0, 2.5] },
        // exactly at the center: safeNormalize(0) is (0,0), so the predator has no seek acceleration
        { px: 500, py: 350, maxSpeed: 4, expected: [0, 0] },
    ];
    for (const c of cases) {
        const p = predatorParams(c.maxSpeed);
        // n=2: idx 0 is the predator; idx 1 sits far away and cannot change the idx-0 branch (it replaces acc).
        const boids = Float64Array.from([c.px, c.py, 0, 0, 10, 10, 0, 0]);
        const out = boidsStepAt(boids, 2, p, [0]);
        // Starting at rest and with |acc| <= maxSpeed*0.5 < maxSpeed, the returned velocity is exactly
        // the applied acceleration (the speed limit does not clamp it).
        t.diagnostic(`predator idx0 at (${c.px},${c.py}) v'=(${out[2]},${out[3]}) expected (${c.expected})`);
        assert.ok(Math.abs(out[2] - c.expected[0]) < 1e-12, `ax ${out[2]} vs ${c.expected[0]}`);
        assert.ok(Math.abs(out[3] - c.expected[1]) < 1e-12, `ay ${out[3]} vs ${c.expected[1]}`);

        const shaderAcc = shaderPredatorZeroAccel(p, c.px, c.py);
        assert.ok(Math.abs(shaderAcc[0] - c.expected[0]) < 1e-6, `f32 shader port ax ${shaderAcc[0]}`);
        assert.ok(Math.abs(shaderAcc[1] - c.expected[1]) < 1e-6, `f32 shader port ay ${shaderAcc[1]}`);
        // The f32 shader evaluation and the float64 reference agree to f32 rounding.
        assert.ok(Math.abs(shaderAcc[0] - out[2]) < 1e-6 && Math.abs(shaderAcc[1] - out[3]) < 1e-6,
            `shader port ${shaderAcc} vs refs velocity (${out[2]},${out[3]})`);
    }
});

test('predator mode idx 0 with nonzero velocity: refs acceleration equals the shader branch delta', () => {
    const p = predatorParams(4);
    // idx 0 at (500, 300) with velocity (1, -1): seek acc (0, 2); v+acc = (1, 1), under the limit 4.
    const boids = Float64Array.from([500, 300, 1, -1, 990, 690, 0, 0, 50, 60, 0, 0]);
    const out = boidsStepAt(boids, 3, p, [0]);
    const acc = [out[2] - boids[2], out[3] - boids[3]]; // limit is inactive here
    assert.ok(Math.abs(acc[0] - 0) < 1e-12 && Math.abs(acc[1] - 2) < 1e-12, `acc=${acc}`);
    const shaderAcc = shaderPredatorZeroAccel(p, 500, 300);
    assert.ok(Math.abs(shaderAcc[0] - acc[0]) < 1e-6 && Math.abs(shaderAcc[1] - acc[1]) < 1e-6);
    // The predator ignores the flocking/mouse terms: even with neighbors inside every radius, the
    // acceleration is purely the center-seek vector (the WGSL case assigns acceleration = toCenter).
});

test('shipped WGSL predator idx-0 branch and js/refs predator branch express the same formula', () => {
    // Anchor the actual shipped shader text to the reference semantics (the real WGSL-vs-ref numeric
    // comparison runs in test/gpu/boids-measure.gpu.test.mjs on Dawn/lavapipe in CI).
    assert.match(computeCode,
        /switch params\.behaviorMode \{[\s\S]*?case 1u: \{\s*\/\/ Predator mode[\s\S]*?if \(idx == 0u\) \{[\s\S]*?let center = \(params\.boundsMin \+ params\.boundsMax\) \* 0\.5;[\s\S]*?let toCenter = safeNormalize\(center - boid\.position\) \* params\.maxSpeed \* 0\.5;[\s\S]*?acceleration = toCenter;/);
    assert.match(refsSource,
        /if \(p\.behaviorMode === 1\) \{[\s\S]*?if \(idx === 0\) \{[\s\S]*?const \[nx, ny\] = safeNormalize\(center\[0\] - px, center\[1\] - py\);[\s\S]*?acc = \[nx \* p\.maxSpeed \* 0\.5, ny \* p\.maxSpeed \* 0\.5\];/);
    // Mode numbering is shared: 1 = predator in both the WGSL switch and the reference branch.
    assert.ok(computeCode.includes('case 1u: { // Predator mode'));
    assert.ok(refsSource.includes('if (p.behaviorMode === 1)'));

    // The render shader marks idx 0 red only while the render Uniforms carry predator mode (1).
    assert.match(renderCode, /struct Uniforms \{\s*canvasSize: vec2<f32>,\s*behaviorMode: u32,\s*\}/);
    assert.match(renderCode, /if \(instanceIdx == 0u && uniforms\.behaviorMode == 1u\) \{[\s\S]*?vec3<f32>\(1\.0, 0\.2, 0\.2\)/);
});
