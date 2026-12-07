//------------------------------------------------------------------------------
// A4 — Removing or disposing a door mid-animation stops its motion, restores
// the cell to an ordinary empty space immediately, and leaves no World
// reference behind in the door or its animation controller.
//------------------------------------------------------------------------------

'use strict';

module.exports = function register(api) {
    const { test, assert, harness, rune } = api;
    const Door = rune.raycast.Door;

    function midOpenDoor(env, column, row) {
        const door = harness.createDoor(rune, column, row, Door.VERTICAL);
        env.world.addChild(door);
        door.open();
        door.update(300); // speed 1 -> openness ~= 0.3, still below threshold
        assert.ok(door.openness < 0.5, 'fixture: door is mid-opening below threshold');
        assert.equal(env.world.isBlocked(column, row), true, 'fixture: cell blocks before removal');
        return door;
    }

    test('A4 removeChild (no dispose): cell is passable immediately and motion freezes', () => {
        const env = harness.createWorld(rune, { width: 8, height: 6 });
        const door = midOpenDoor(env, 2, 2);
        const frozenProgress = door.openness;
        const motion = door.m_motion;

        const removed = env.world.removeChild(door);
        assert.equal(removed, door, 'removeChild returns the door');

        // The cell is ordinary empty space on the very next query, no tick needed.
        assert.equal(env.world.getDoorAt(2, 2), null);
        assert.equal(env.world.isBlocked(2, 2), false);
        const hit = env.world.cast(1.5, 2.5, 1, 0, 10);
        assert.notEqual(hit.object, door, 'ray no longer sees the removed door');
        assert.equal(hit.column, 8, 'ray reaches the out-of-map boundary past the cell');

        // Lifecycle stop flags and parent detachment.
        assert.equal(door.parent, null);
        assert.equal(motion.m_stopped, true, 'the owned motion was stopped by fini()');
        assert.equal(door.animating, false);

        // The world update hierarchy no longer drives the door; driving the
        // detached door directly must also leave its progress frozen.
        env.world.update(16);
        env.world.update(16);
        for (let i = 0; i < 10; i++) door.update(1000);
        assert.ok(Math.abs(door.openness - frozenProgress) < 1e-12,
            'detached door progress stays at ' + frozenProgress + ' but is ' + door.openness);

        // No retained reference to the World anywhere on the door/motion graph.
        const referencePath = harness.findWorldReference(door, env.world);
        assert.equal(referencePath, null, 'door/motion must not reference World (' + referencePath + ')');
    });

    test('A4 removeChild(door, true) disposes: passage restored, motion stopped, update safe', () => {
        const env = harness.createWorld(rune, { width: 8, height: 6 });
        const door = midOpenDoor(env, 5, 2);
        const frozenProgress = door.openness;

        env.world.removeChild(door, true);

        assert.equal(env.world.getDoorAt(5, 2), null);
        assert.equal(env.world.isBlocked(5, 2), false, 'disposed door cell is immediately empty');
        assert.equal(door.parent, null);
        assert.equal(door.m_disposed, true, 'door marked disposed');
        assert.equal(door.m_motion.m_stopped, true);

        // Advancing a disposed door must be a safe no-op for its motion.
        assert.doesNotThrow(() => {
            for (let i = 0; i < 5; i++) door.update(10000);
        });
        assert.ok(Math.abs(door.openness - frozenProgress) < 1e-12,
            'disposed door progress frozen at ' + frozenProgress);

        const hit = env.world.cast(4.5, 2.5, 1, 0, 10);
        assert.notEqual(hit.object, door);
    });

    test('A4 direct door.dispose() detaches it from the World and restores passage', () => {
        const env = harness.createWorld(rune, { width: 8, height: 6 });
        const door = midOpenDoor(env, 1, 4);

        assert.doesNotThrow(() => door.dispose());

        assert.equal(env.world.getDoorAt(1, 4), null, 'dispose() removes the door from the child list');
        assert.equal(env.world.isBlocked(1, 4), false, 'cell is normal empty space after dispose');
        assert.equal(door.parent, null);
        assert.equal(door.m_disposed, true);
        assert.doesNotThrow(() => env.world.update(16), 'world update survives child disposal');
    });

    test('A4 world.dispose() stops every door motion without throwing', () => {
        const env = harness.createWorld(rune, { width: 8, height: 6 });
        const doorA = midOpenDoor(env, 2, 2);
        const doorB = harness.createDoor(rune, 5, 4, Door.HORIZONTAL);
        env.world.addChild(doorB);
        doorB.open();
        doorB.update(200);

        assert.doesNotThrow(() => env.world.dispose());

        assert.equal(doorA.m_disposed, true);
        assert.equal(doorA.m_motion.m_stopped, true);
        assert.equal(doorB.m_disposed, true);
        assert.equal(doorB.m_motion.m_stopped, true);
        assert.equal(env.world.map, null, 'world releases its map reference');
        assert.equal(env.world.layer, null, 'world releases its layer reference');
    });

    test('A4 a removed door can be re-added and its single motion resumes', () => {
        const env = harness.createWorld(rune, { width: 8, height: 6 });
        const door = harness.createDoor(rune, 2, 2, Door.VERTICAL);
        env.world.addChild(door);
        door.open();
        door.update(250); // 0.25

        env.world.removeChild(door);
        assert.equal(door.m_motion.m_stopped, true);

        env.world.addChild(door); // addChildAt invokes init()
        assert.equal(door.parent, env.world);
        assert.equal(door.m_motion.m_stopped, false, 'init() re-arms the same motion');
        assert.equal(env.world.getDoorAt(2, 2), door);

        door.update(250);
        assert.ok(Math.abs(door.openness - 0.5) < 1e-9, 'motion continues from 0.25 to ~0.5, got ' + door.openness);
        assert.equal(env.world.isBlocked(2, 2), false);
    });
};
