'use strict';

/**
 * q5play class sandbox.
 *
 * q5play.js is normally loaded as a q5/p5 addon and needs the browser plus
 * the Box2D v3 WASM module. Those dependencies are not available in an
 * offline Node test run, so this helper:
 *
 *   1. reads the real q5play.js source text,
 *   2. extracts the actual class declarations under test
 *      (InputDevice / Joint / GrabberJoint / Contro / Contros),
 *   3. evaluates them inside a vm context whose closure globals are stubbed.
 *
 * The production code being exercised is the exact code shipped in
 * q5play.js — nothing is reimplemented here. Only Box2D, the DOM and the
 * q5 runtime are replaced with lightweight fakes.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const Q5PLAY_PATH = path.join(__dirname, '..', '..', 'q5play.js');

/**
 * Extracts a top-level class assignment statement such as
 * `$.Joint = class { ... };` or `const Contros = class extends Array { ... };`
 * by brace matching while ignoring strings, template literals and comments.
 */
function extractClass(src, marker) {
	const start = src.indexOf(marker);
	if (start < 0) throw new Error('marker not found in q5play.js: ' + marker);

	let i = src.indexOf('{', start);
	if (i < 0) throw new Error('opening brace not found for: ' + marker);

	let depth = 0;
	let quoted = null;
	let lineComment = false;
	let blockComment = false;

	for (; i < src.length; i++) {
		const ch = src[i];
		const next = src[i + 1];

		if (lineComment) {
			if (ch === '\n') lineComment = false;
			continue;
		}
		if (blockComment) {
			if (ch === '*' && next === '/') {
				blockComment = false;
				i++;
			}
			continue;
		}
		if (quoted) {
			if (ch === '\\') {
				i++;
				continue;
			}
			if (ch === quoted) quoted = null;
			continue;
		}
		if (ch === '/' && next === '/') {
			lineComment = true;
			i++;
			continue;
		}
		if (ch === '/' && next === '*') {
			blockComment = true;
			i++;
			continue;
		}
		if (ch === '"' || ch === "'" || ch === '`') {
			quoted = ch;
			continue;
		}
		if (ch === '{') depth++;
		else if (ch === '}') {
			depth--;
			if (depth === 0) {
				i++;
				break;
			}
		}
	}

	let end = i;
	while (end < src.length && /\s/.test(src[end])) end++;
	if (src[end] === ';') end++;

	return src.slice(start, end);
}

/**
 * Minimal fake of the Box2D v3 WASM API surface touched by Joint and
 * GrabberJoint. Every created body / joint gets a monotonically increasing
 * id and destroys are recorded so tests can assert on them.
 */
function createBox2DStub() {
	let bodySeq = 0;
	let jointSeq = 0;
	const destroyedBodies = new Set();
	const destroyedJoints = new Set();
	const createdJoints = [];
	const createdBodies = [];

	const deletable = (obj) => {
		obj.delete = () => {};
		return obj;
	};

	function b2Transform() {
		return deletable({
			p: { x: 0, y: 0, Set() {} },
			q: { SetAngle() {} }
		});
	}

	const Box2D = {
		b2MotorJoint_GetMaxSpringForce: () => 0,
		b2MotorJoint_SetMaxSpringForce: () => {},
		b2MotorJoint_GetMaxSpringTorque: () => 0,
		b2MotorJoint_SetMaxSpringTorque: () => {}
	};

	const b2 = {
		Box2D,
		b2BodyType: {
			b2_dynamicBody: 0,
			b2_staticBody: 1,
			b2_kinematicBody: 2
		},
		b2DefaultBodyDef: () => deletable({ type: 0, enableSleep: true }),
		b2CreateBody: (worldId, bd) => {
			const bdID = { index1: ++bodySeq, kind: 'body', worldId };
			createdBodies.push(bdID);
			return bdID;
		},
		b2DestroyBody: (bdID) => destroyedBodies.add(bdID.index1),
		b2DefaultMotorJointDef: () =>
			deletable({
				base: {
					bodyIdA: null,
					bodyIdB: null,
					localFrameB: { p: null }
				},
				linearHertz: 0,
				linearDampingRatio: 0,
				maxSpringForce: 0,
				maxVelocityTorque: 0
			}),
		b2Body_GetLocalPoint: (bdID, v) => deletable({ x: v.x, y: v.y }),
		b2Body_GetMassData: () => deletable({ mass: 1, rotationalInertia: 1 }),
		b2CreateMotorJoint: (worldId, def) => {
			const jID = { index1: ++jointSeq, kind: 'motorJoint', worldId };
			createdJoints.push({ jID, def });
			return jID;
		},
		b2DestroyJoint: (jID) => destroyedJoints.add(jID.index1),
		b2Transform,
		b2Body_SetTargetTransform: () => {},
		b2Joint_WakeBodies: () => {},
		// unused by grabber joints but present for completeness
		b2DefaultWeldJointDef: () => deletable({ base: { localFrameA: { q: { SetAngle() {} } }, localFrameB: { p: null } } }),
		b2CreateWeldJoint: (worldId) => ({ index1: ++jointSeq, kind: 'weldJoint', worldId })
	};

	return {
		b2,
		createdBodies,
		createdJoints,
		destroyedBodies,
		destroyedJoints
	};
}

/** A fake gamepad object as the browser Gamepad API would provide. */
function fakeGamepad(index, id) {
	return {
		index,
		id: id ?? 'Testpad ' + index,
		connected: true,
		buttons: [],
		axes: []
	};
}

/** A fake physics sprite with the surface area Joint/GrabberJoint touch. */
function fakeSprite(name) {
	return {
		_isSprite: true,
		name: name ?? 'sprite',
		bdID: { index1: 1000 + Math.floor(Math.random() * 100000), kind: 'spriteBody' },
		x: 0,
		y: 0,
		_shapes: [{}],
		joints: []
	};
}

function createSandbox() {
	const src = fs.readFileSync(Q5PLAY_PATH, 'utf8');
	const box = createBox2DStub();
	const b2 = box.b2;

	const listeners = { gamepadconnected: [], gamepaddisconnected: [] };
	const window = {
		addEventListener(type, fn) {
			if (listeners[type]) listeners[type].push(fn);
		},
		removeEventListener() {}
	};

	// q5 runtime stub
	const $ = {
		_isGlobal: false,
		contro: null,
		world: { _timeStep: 1 / 60 },
		line() {},
		point() {}
	};

	const sandbox = {
		console,
		window,
		// navigator without getGamepads: the Contros constructor then skips
		// scanning for already-connected gamepads, just like in an unsupported
		// environment.
		navigator: {},
		$,
		log: () => {},
		using_p5: false,
		jointDict: {},
		wID: 'fake-world-id',
		meterSize: 60,
		scaleTo: (x, y) => ({ x: x / 60, y: y / 60, delete() {} }),
		...b2
	};
	sandbox.bodyTypes = [
		b2.b2BodyType.b2_dynamicBody,
		b2.b2BodyType.b2_staticBody,
		b2.b2BodyType.b2_kinematicBody
	];
	sandbox.globalThis = sandbox;

	vm.createContext(sandbox);

	const snippets = [
		extractClass(src, '$.InputDevice = class'),
		extractClass(src, '$.Joint = class'),
		extractClass(src, '$.GrabberJoint = class extends $.Joint'),
		extractClass(src, '$.Contro = class extends $.InputDevice'),
		extractClass(src, 'const Contros = class extends Array')
	];

	const script =
		snippets.join('\n\n') +
		'\n;globalThis.__exports = {' +
		'InputDevice: $.InputDevice, Joint: $.Joint, GrabberJoint: $.GrabberJoint,' +
		'Contro: $.Contro, Contros: Contros};';

	vm.runInContext(script, sandbox, { filename: 'q5play-extracted.js' });

	return {
		exports: sandbox.__exports,
		sandbox,
		window,
		listeners,
		box,
		fakeGamepad,
		fakeSprite
	};
}

module.exports = { createSandbox, extractClass, createBox2DStub, fakeGamepad, fakeSprite };
