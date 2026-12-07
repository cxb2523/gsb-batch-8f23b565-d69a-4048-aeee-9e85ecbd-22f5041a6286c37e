//------------------------------------------------------------------------------
// Local acceptance harness for rune.raycast door progress behavior.
//
// Loads the exact SDK script order used by bin-debug/index.html into the Node
// global context with minimal browser/DOM stubs. No npm dependencies and no
// Electron/network are required:
//
//   node test/run-acceptance.cjs
//
// The production sources are ES5 classic scripts that attach to the global
// `rune` namespace, so vm.runInThisContext keeps them on the same realm as
// the test assertions (instanceof works across the loaded classes).
//------------------------------------------------------------------------------

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const REPO_ROOT = path.resolve(__dirname, '..', '..');

/**
 * A minimal 2D context whose methods are no-ops and whose state fields exist.
 * Canvas construction only needs the context object to be assignable.
 */
class StubContext2D {
    constructor() {
        this.imageSmoothingEnabled = false;
        this.fillStyle = '';
        this.strokeStyle = '';
        this.globalAlpha = 1;
        this.globalCompositeOperation = 'source-over';
        this.lineWidth = 1;
        this.lineCap = 'butt';
        this.lineJoin = 'miter';
        this.font = '10px sans-serif';
        this.textAlign = 'left';
        this.textBaseline = 'alphabetic';
        this.shadowColor = 'transparent';
        this.shadowBlur = 0;
    }
    createImageData(width, height) {
        return { width: width, height: height, data: new Uint8ClampedArray(Math.max(0, width * height * 4)) };
    }
    getImageData(x, y, width, height) {
        return { width: width, height: height, data: new Uint8ClampedArray(Math.max(0, width * height * 4)) };
    }
    putImageData() {}
    drawImage() {}
    drawRect() {}
    drawRectFill() {}
    fillRect() {}
    strokeRect() {}
    clearRect() {}
    fillText() {}
    strokeText() {}
    measureText() { return { width: 10, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 }; }
    save() {}
    restore() {}
    translate() {}
    rotate() {}
    scale() {}
    setTransform() {}
    resetTransform() {}
    transform() {}
    beginPath() {}
    closePath() {}
    moveTo() {}
    lineTo() {}
    bezierCurveTo() {}
    quadraticCurveTo() {}
    rect() {}
    arc() {}
    arcTo() {}
    ellipse() {}
    fill() {}
    stroke() {}
    clip() {}
    createLinearGradient() { return { addColorStop() {} }; }
    createRadialGradient() { return { addColorStop() {} }; }
    createPattern() { return null; }
}

/**
 * Stub HTMLCanvasElement; instances pass the SDK's `instanceof HTMLCanvasElement`
 * checks and provide a stub 2D context.
 */
class StubHTMLCanvasElement {
    constructor(width, height) {
        this.width = width || 16;
        this.height = height || 16;
        this.style = {};
        this.parentNode = null;
        this._context = new StubContext2D();
    }
    getContext() { return this._context; }
    addEventListener() {}
    removeEventListener() {}
    dispatchEvent() { return true; }
    toDataURL() { return 'data:image/png;base64,'; }
}

/**
 * Stub image resource usable wherever an HTMLImageElement/Image is expected.
 */
class StubHTMLImageElement {
    constructor(width, height) {
        this.width = width || 16;
        this.height = height || 16;
        this.naturalWidth = this.width;
        this.naturalHeight = this.height;
        this.style = {};
        this.complete = true;
    }
    addEventListener() {}
    removeEventListener() {}
}

function defineGlobal(name, value) {
    try {
        globalThis[name] = value;
    } catch (error) {
        // Node exposes some browser-ish globals (e.g. navigator) as read-only
        // getters; replace them via a configurable property descriptor.
        try {
            Object.defineProperty(globalThis, name, {
                value: value,
                writable: true,
                configurable: true,
            });
        } catch (defineError) {
            // The existing global is usable as-is.
        }
    }
}

function installBrowserStubs() {
    defineGlobal('HTMLCanvasElement', StubHTMLCanvasElement);
    defineGlobal('HTMLImageElement', StubHTMLImageElement);
    defineGlobal('Image', StubHTMLImageElement);
    defineGlobal('ImageData', class StubImageData {
        constructor(data, width, height) {
            this.data = data;
            this.width = width;
            this.height = height;
        }
    });
    defineGlobal('document', {
        createElement(tag) {
            if (tag === 'canvas') return new StubHTMLCanvasElement();
            if (tag === 'img') return new StubHTMLImageElement();
            return {
                tagName: String(tag || '').toUpperCase(),
                style: {},
                children: [],
                appendChild() {},
                removeChild() {},
                addEventListener() {},
                removeEventListener() {},
                getContext: () => new StubContext2D(),
            };
        },
        getElementById: () => null,
        getElementsByTagName: () => [],
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {},
        removeEventListener() {},
        createTextNode: (text) => ({ textContent: text }),
        body: { appendChild() {}, removeChild() {}, addEventListener() {}, style: {} },
        documentElement: { style: {} },
    });
    defineGlobal('window', globalThis);
    defineGlobal('navigator', { userAgent: 'rune-acceptance-node', language: 'en-US', platform: 'node' });
    defineGlobal('screen', { width: 1280, height: 720 });
    defineGlobal('requestAnimationFrame', () => 0);
    defineGlobal('cancelAnimationFrame', () => {});
    if (typeof globalThis.performance === 'undefined') {
        defineGlobal('performance', { now: () => Number(process.hrtime.bigint() / 1000000n) });
    }
    if (typeof globalThis.Audio === 'undefined') {
        defineGlobal('Audio', class StubAudio {
            constructor() { this.style = {}; }
            play() { return Promise.resolve(); }
            pause() {}
            load() {}
            addEventListener() {}
        });
    }
}

let cachedRune = null;

/**
 * Loads every src script referenced by bin-debug/index.html in document order.
 * @returns {Object} the global rune namespace
 */
function loadRune() {
    if (cachedRune) return cachedRune;
    installBrowserStubs();

    const htmlPath = path.join(REPO_ROOT, 'bin-debug', 'index.html');
    const html = fs.readFileSync(htmlPath, 'utf8');
    const scriptPaths = [...html.matchAll(/<script[^>]+src="(\.\.\/src\/[^"]+)"/g)].map((match) =>
        path.normalize(path.join(path.dirname(htmlPath), match[1]))
    );

    for (const file of scriptPaths) {
        const code = fs.readFileSync(file, 'utf8');
        vm.runInThisContext(code, { filename: file });
    }

    cachedRune = globalThis.rune;
    if (!cachedRune || !cachedRune.raycast || !cachedRune.raycast.World) {
        throw new Error('Rune SDK failed to load: rune.raycast.World is missing.');
    }
    return cachedRune;
}

/**
 * Builds a lightweight map + real TilemapDataLayer + World for unit scenarios.
 * The map object implements exactly the surface the raycast/tilemap code reads.
 *
 * @param {Object} rune Rune namespace.
 * @param {Object} [options]
 * @param {number} [options.width=10] Cell columns.
 * @param {number} [options.height=8] Cell rows.
 * @param {Array<[number, number]>} [options.walls] Cells carrying collision tile value 1.
 * @param {Object<number, Object>} [options.tileProperties] Extra tile value -> properties.
 * @returns {{rune: Object, map: Object, layer: Object, world: Object, width: number, height: number, data: number[]}}
 */
function createWorld(rune, options) {
    options = options || {};
    const width = options.width || 10;
    const height = options.height || 8;
    const data = new Array(width * height).fill(0);
    (options.walls || []).forEach(([column, row]) => {
        if (column >= 0 && row >= 0 && column < width && row < height) {
            data[row * width + column] = 1;
        }
    });

    const extraProperties = options.tileProperties || {};
    const map = {
        widthInTiles: width,
        heightInTiles: height,
        tileWidth: 16,
        tileHeight: 16,
        numTiles: width * height,
        texture: null,
        getProperty(name, defaultValue) {
            if (name === 'ceilingEnabled') return options.ceilingEnabled !== false;
            if (Object.prototype.hasOwnProperty.call(options, name)) return options[name];
            return defaultValue;
        },
        getTilePropertiesOf(value) {
            if (Object.prototype.hasOwnProperty.call(extraProperties, value)) {
                return extraProperties[value];
            }
            return value === 1 || value === 2 ? { collision: '0x1111' } : null;
        },
    };

    const layer = new rune.tilemap.TilemapDataLayer(map, data);
    map.back = layer;

    const world = new rune.raycast.World(map, layer);
    return { rune: rune, map: map, layer: layer, world: world, width: width, height: height, data: data };
}

/**
 * Creates a door with a stub image resource (no resource library needed).
 */
function createDoor(rune, column, row, orientation) {
    return new rune.raycast.Door(column, row, new StubHTMLImageElement(16, 16), orientation);
}

/**
 * Drives a door's real linear animation to an exact progress by stepping the
 * update loop. With speed 1 the motion advances `ms/1000` per call.
 */
function advanceDoorTo(door, progress) {
    door.speed = 1;
    if (door.m_target !== 1 && progress > door.openness) door.open();
    if (door.m_target !== 0 && progress < door.openness) door.close();
    const deltaMs = Math.round(Math.abs(progress - door.openness) * 1000);
    if (deltaMs > 0) door.update(deltaMs);
    return door.openness;
}

/**
 * Reads the shipped demo map JSON and installs it in a stub Application resource
 * registry so the real rune.tilemap.Tilemap.load() path can be exercised.
 */
function loadDemoMap(rune) {
    const mapJson = JSON.parse(fs.readFileSync(
        path.join(REPO_ROOT, 'demo', 'asset', 'json', 'demo_raycast_map.json'), 'utf8'
    ));
    const resources = new Map();
    resources.set('demo_raycast_map', { data: mapJson });
    resources.set('demo_raycast_door_16x16', { data: new StubHTMLImageElement(16, 16) });

    // InteractiveObject.application reads rune.system.Application.instance,
    // which is a getter over the static m_instance slot.
    rune.system.Application.m_instance = {
        resources: {
            get(name) {
                return resources.has(name) ? resources.get(name) : null;
            },
        },
    };

    const map = new rune.tilemap.Tilemap();
    map.load('demo_raycast_map');
    return { map: map, json: mapJson, resources: resources };
}

/**
 * Scans an object's own enumerable properties (and one level of nested motion
 * state) for a strict reference to the given world. Returns the offending path
 * or null. This backs the "no lingering World reference" acceptance.
 */
function findWorldReference(root, world) {
    if (root === world) return '<root>';
    const seen = new Set();
    const scan = (value, label, depth) => {
        if (value == null || typeof value !== 'object' || seen.has(value) || depth > 2) return null;
        seen.add(value);
        if (value === world) return label;
        let names;
        try {
            names = Object.keys(value);
        } catch (error) {
            return null;
        }
        for (const name of names) {
            let child;
            try {
                child = value[name];
            } catch (error) {
                continue;
            }
            if (child === world) return label + '.' + name;
            if (child && typeof child === 'object') {
                const found = scan(child, label + '.' + name, depth + 1);
                if (found) return found;
            }
        }
        return null;
    };
    return scan(root, 'door', 0);
}

module.exports = {
    REPO_ROOT: REPO_ROOT,
    StubHTMLImageElement: StubHTMLImageElement,
    loadRune: loadRune,
    createWorld: createWorld,
    createDoor: createDoor,
    advanceDoorTo: advanceDoorTo,
    loadDemoMap: loadDemoMap,
    findWorldReference: findWorldReference,
};
