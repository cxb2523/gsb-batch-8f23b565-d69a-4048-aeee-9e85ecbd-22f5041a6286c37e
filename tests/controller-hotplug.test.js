'use strict';

/**
 * Local acceptance tests for controller hotplug handling in q5play.
 *
 * Run with: node --test tests/
 * (no external dependencies; q5/Box2D are stubbed, see helpers/q5play-sandbox.js)
 *
 * Coverage:
 *   1. remove(index) empties the slot without shortening the array and the
 *      slot is reused by a newly connected device (no slot overwrites).
 *   2. onConnect returning false rejects a controller without occupying a slot.
 *   3. A reconnected controller keeps its original slot (no duplicate entry)
 *      and its input state is reset while disconnected.
 *   4. Disconnecting a controller that is grabbing sprites releases every
 *      GrabberJoint: joints leave sprite.joints, are deleted and the sprite
 *      stops following the stale target; re-grabbing creates fresh joints.
 *   5. Existing swap() and default onDisconnect() behavior is unchanged.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSandbox, fakeGamepad, fakeSprite } = require('./helpers/q5play-sandbox.js');

test('remove(index) nulls a slot without shortening the array', () => {
	const { exports } = createSandbox();
	const contros = new exports.Contros();

	contros._onConnect(fakeGamepad(0));
	contros._onConnect(fakeGamepad(1));
	assert.equal(contros.length, 2);

	contros.remove(0);

	assert.equal(contros.length, 2, 'array length must not shrink');
	assert.equal(contros[0], null, 'the removed slot must be empty');
	assert.ok(contros[1], 'the other slot must be untouched');
});

test('an empty slot left by disconnect is reused by a new device, never overwriting an occupied slot', () => {
	const { exports } = createSandbox();
	const contros = new exports.Contros();

	// pads A and B take slots 0 and 1
	contros._onConnect(fakeGamepad(0, 'PadA'));
	contros._onConnect(fakeGamepad(1, 'PadB'));
	const padB = contros[1];

	// simulate a user that fully removes A on disconnect
	contros.onDisconnect = () => true;
	contros._onDisconnect(fakeGamepad(0, 'PadA'));

	assert.equal(contros[0], null, 'slot 0 is empty after remove');
	assert.equal(contros[1], padB, 'Pad B is still in slot 1');
	assert.equal(contros.length, 2);

	// a brand new pad (different gamepad index) connects: it must fill the
	// first empty slot (0) instead of appending at slot 2 or touching slot 1
	contros._onConnect(fakeGamepad(2, 'PadC'));

	assert.equal(contros[0]?.id, 'PadC', 'new pad fills the first empty slot');
	assert.equal(contros[1], padB, 'occupied slot 1 is never overwritten');
	assert.equal(contros.length, 2, 'no extra slot was allocated');
});

test('onConnect returning false rejects the controller and occupies no slot', () => {
	const { exports } = createSandbox();
	const contros = new exports.Contros();
	let calls = 0;
	contros.onConnect = (gp) => {
		calls++;
		return gp.id === 'Allowed';
	};

	contros._onConnect(fakeGamepad(0, 'Blocked'));
	assert.equal(calls, 1);
	assert.equal(contros.length, 0, 'rejected pad creates no slot');
	assert.equal(contros[0], undefined);

	contros._onConnect(fakeGamepad(1, 'Allowed'));
	assert.equal(contros.length, 1);
	assert.equal(contros[0]?.id, 'Allowed');

	// another rejected pad must not disturb the occupied slot
	contros._onConnect(fakeGamepad(2, 'Blocked2'));
	assert.equal(contros.length, 1);
	assert.equal(contros[0]?.id, 'Allowed');
});

test('a reconnected controller reuses its original slot without creating a duplicate', () => {
	const { exports } = createSandbox();
	const contros = new exports.Contros();

	contros._onConnect(fakeGamepad(0, 'PadA'));
	contros._onConnect(fakeGamepad(1, 'PadB'));
	const slot0Before = contros[0];

	// default onDisconnect keeps the slot and resets input state
	contros._onDisconnect(fakeGamepad(0, 'PadA'));
	assert.equal(contros.length, 2, 'slot retained while disconnected');
	assert.equal(contros[0], slot0Before, 'same Contro object remains in the slot');
	assert.equal(contros[0].connected, false);

	// the same gamepad index reports back in
	contros._onConnect(fakeGamepad(0, 'PadA'));

	assert.equal(contros[0], slot0Before, 'reconnect reuses the original Contro/slot');
	assert.equal(contros[0].connected, true);
	assert.equal(contros.length, 2, 'no duplicate entry is created');
	assert.equal(contros[1]?.id, 'PadB', 'other controllers are unaffected');
});

test('input state of a disconnected slot is reset while it is offline', () => {
	const { exports } = createSandbox();
	const contros = new exports.Contros();
	contros._onConnect(fakeGamepad(0, 'PadA'));

	const c = contros[0];
	c.a = 5;
	c.b = 12;
	c.leftStick.x = 0.8;
	c.leftStick.y = -0.4;
	c.rightTrigger = 0.75;

	contros._onDisconnect(fakeGamepad(0, 'PadA'));

	assert.equal(c.a, 0);
	assert.equal(c.b, 0);
	assert.equal(c.leftStick.x, 0);
	assert.equal(c.leftStick.y, 0);
	assert.equal(c.rightTrigger, 0, 'all analog input is zeroed while disconnected');
});

test('disconnecting a grabbing controller releases all GrabberJoints and frees the sprites', () => {
	const { exports, box } = createSandbox();
	const contros = new exports.Contros();
	contros._onConnect(fakeGamepad(0, 'GrabPad'));
	const contro = contros[0];

	const spriteA = fakeSprite('A');
	const spriteB = fakeSprite('B');

	// the controller grabs two sprites at once
	const jointA = new exports.GrabberJoint(contro, spriteA);
	const jointB = new exports.GrabberJoint(contro, spriteB);

	assert.equal(contro.grabbers.length, 2);
	assert.ok(contro.grabbers.includes(jointA));
	assert.ok(contro.grabbers.includes(jointB));
	assert.ok(spriteA.joints.includes(jointA));
	assert.ok(spriteB.joints.includes(jointB));
	const jointIdA = jointA.jID.index1;
	const jointIdB = jointB.jID.index1;
	assert.notEqual(jointIdA, jointIdB);

	// pulling the controller mid-grab must release everything
	contros._onDisconnect(fakeGamepad(0, 'GrabPad'));

	assert.equal(jointA.deleted, true, 'joint A is deleted');
	assert.equal(jointB.deleted, true, 'joint B is deleted');
	assert.deepEqual(spriteA.joints, [], 'joint A is removed from sprite A joints');
	assert.deepEqual(spriteB.joints, [], 'joint B is removed from sprite B joints');
	assert.equal(contro.grabbers.length, 0, 'controller no longer references any grab');
	assert.ok(box.destroyedJoints.has(jointIdA), 'underlying motor joint A destroyed');
	assert.ok(box.destroyedJoints.has(jointIdB), 'underlying motor joint B destroyed');
	assert.ok(box.destroyedBodies.has(jointA._target.bdID.index1));
	assert.ok(box.destroyedBodies.has(jointB._target.bdID.index1));

	// the sprite is no longer dragged: no joint remains to push it toward the
	// stale controller target, and deleting again is a safe no-op (the joint
	// is not destroyed / removed twice)
	jointA.delete();
	assert.equal(box.destroyedJoints.has(jointIdA), true);
	assert.deepEqual(spriteA.joints, []);
});

test('after reconnect the controller can grab again with brand new joint ids', () => {
	const { exports, box } = createSandbox();
	const contros = new exports.Contros();
	contros._onConnect(fakeGamepad(0, 'GrabPad'));
	const contro = contros[0];

	const sprite = fakeSprite('A');
	const first = new exports.GrabberJoint(contro, sprite);
	const firstId = first.jID.index1;

	contros._onDisconnect(fakeGamepad(0, 'GrabPad'));
	assert.equal(first.deleted, true);
	assert.deepEqual(sprite.joints, []);

	// reconnect on the same slot, then grab again
	contros._onConnect(fakeGamepad(0, 'GrabPad'));
	assert.equal(contros[0], contro, 'same controller slot after reconnect');

	const second = new exports.GrabberJoint(contro, sprite);
	assert.notEqual(second.jID.index1, firstId, 'a deleted joint id is never reused');
	assert.equal(second.deleted, false);
	assert.ok(sprite.joints.includes(second));
	assert.equal(contro.grabbers.length, 1);
	assert.equal(contro.grabbers[0], second);

	// manual release also unregisters the joint from the controller
	second.delete();
	assert.equal(contro.grabbers.length, 0, 'manual delete unregisters the grab');
	assert.deepEqual(sprite.joints, []);
});

test('disconnecting a controller that grabs three sprites releases every single joint', () => {
	// guards against iterating the live grabbers array while delete() mutates it
	const { exports } = createSandbox();
	const contros = new exports.Contros();
	contros._onConnect(fakeGamepad(0, 'GrabPad'));
	const contro = contros[0];

	const sprites = [fakeSprite('A'), fakeSprite('B'), fakeSprite('C')];
	const joints = sprites.map((s) => new exports.GrabberJoint(contro, s));

	assert.equal(contro.grabbers.length, 3);

	contros._onDisconnect(fakeGamepad(0, 'GrabPad'));

	assert.ok(joints.every((j) => j.deleted), 'all three joints are deleted');
	assert.ok(sprites.every((s) => s.joints.length === 0), 'all sprites are freed');
	assert.equal(contro.grabbers.length, 0);
});

test('real gamepadconnected/gamepaddisconnected window events drive the same logic', () => {
	const { exports, listeners } = createSandbox();
	const contros = new exports.Contros();

	assert.equal(listeners.gamepadconnected.length, 1);
	assert.equal(listeners.gamepaddisconnected.length, 1);

	listeners.gamepadconnected[0]({ gamepad: fakeGamepad(0, 'EventPad') });
	assert.equal(contros[0]?.id, 'EventPad');

	contros[0].a = 3;
	listeners.gamepaddisconnected[0]({ gamepad: fakeGamepad(0, 'EventPad') });
	assert.equal(contros[0].connected, false);
	assert.equal(contros[0].a, 0, 'state reset through the DOM event path');

	listeners.gamepadconnected[0]({ gamepad: fakeGamepad(0, 'EventPad') });
	assert.equal(contros[0].connected, true);
	assert.equal(contros.length, 1, 'reconnect through events still reuses the slot');
});

test('swap() still swaps slots and keeps slot 0 synced to $.contro', () => {
	const { exports, sandbox } = createSandbox();
	const contros = new exports.Contros();
	contros._onConnect(fakeGamepad(0, 'PadA'));
	contros._onConnect(fakeGamepad(1, 'PadB'));
	const a = contros[0];
	const b = contros[1];

	contros.swap(0, 1);

	assert.equal(contros[0], b);
	assert.equal(contros[1], a);
	assert.equal(sandbox.$.contro, b, '$.contro follows slot 0 after swap');
});

test('default onDisconnect keeps the controller slot and resets state (backward compatible)', () => {
	const { exports } = createSandbox();
	const contros = new exports.Contros();
	contros._onConnect(fakeGamepad(0, 'PadA'));
	const before = contros[0];
	before.a = 9;

	assert.equal(contros.onDisconnect(fakeGamepad(0)), false, 'default returns false');

	contros._onDisconnect(fakeGamepad(0, 'PadA'));

	assert.equal(contros[0], before, 'slot is retained by default');
	assert.equal(contros[0].connected, false);
	assert.equal(contros[0].a, 0, 'state reset on disconnect');
	assert.equal(contros.length, 1);
});

test('onDisconnect returning true still empties the slot (backward compatible)', () => {
	const { exports } = createSandbox();
	const contros = new exports.Contros();
	contros._onConnect(fakeGamepad(0, 'PadA'));
	contros.onDisconnect = () => true;

	const contro = contros[0];
	const sprite = fakeSprite('A');
	const joint = new exports.GrabberJoint(contro, sprite);

	contros._onDisconnect(fakeGamepad(0, 'PadA'));

	assert.equal(contros[0], null, 'slot is emptied when onDisconnect returns true');
	assert.equal(joint.deleted, true, 'grabs are released even when the slot is removed');
	assert.deepEqual(sprite.joints, []);
});
