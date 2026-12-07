//------------------------------------------------------------------------------
// A1 — Half-open threshold: isBlocked and cast switch at progress 0.5.
// Boundary is inclusive (0.5 is passable); below it the whole cell blocks.
// Both door orientations and the real animation stepping are covered.
//------------------------------------------------------------------------------

'use strict';

module.exports = function register(api) {
    const { test, assert, harness, rune } = api;
    const Door = rune.raycast.Door;

    test('A1 threshold constant is 0.5 and the Door.passable view matches it', () => {
        assert.equal(Door.PASS_THRESHOLD, 0.5);
        const env = harness.createWorld(rune, { width: 6, height: 6 });
        const door = harness.createDoor(rune, 2, 2, Door.VERTICAL);
        env.world.addChild(door);
        door.m_openness = 0.499;
        assert.equal(door.passable, false);
        door.m_openness = 0.5;
        assert.equal(door.passable, true);
        door.m_openness = 0.5001;
        assert.equal(door.passable, true);
    });

    test('A1 vertical door: isBlocked/cast block at 0.4 and pass at 0.6 (boundary matrix)', () => {
        const env = harness.createWorld(rune, {
            width: 10, height: 8,
            walls: [[8, 3]], // far wall directly behind the door line
        });
        const door = harness.createDoor(rune, 4, 3, Door.VERTICAL);
        env.world.addChild(door);

        const cases = [
            { progress: 0.0, blocked: true },
            { progress: 0.4, blocked: true },
            { progress: 0.499, blocked: true },
            { progress: 0.5, blocked: false },
            { progress: 0.5001, blocked: false },
            { progress: 0.6, blocked: false },
            { progress: 1.0, blocked: false },
        ];

        for (const c of cases) {
            door.m_openness = c.progress;

            assert.equal(
                env.world.isBlocked(4, 3), c.blocked,
                'isBlocked(4,3) at openness ' + c.progress
            );

            const hit = env.world.cast(3.5, 3.5, 1, 0, 10);
            if (c.blocked) {
                assert.equal(hit.hit, true, 'cast should hit at progress ' + c.progress);
                assert.equal(hit.column, 4, 'cast should stop in the door cell at ' + c.progress);
                assert.equal(hit.object, door, 'cast should report the door at ' + c.progress);
                assert.ok(Math.abs(hit.distance - 0.5) < 1e-9, 'door-cell entry distance');
            } else {
                // The ray must traverse the door cell and reach the far wall.
                assert.equal(hit.hit, true, 'cast should still hit the far wall at ' + c.progress);
                assert.equal(hit.column, 8, 'cast should reach wall column 8 at ' + c.progress);
                assert.equal(hit.object, null, 'wall hit carries no door object');
                assert.ok(hit.distance > 4.0, 'hit distance must be past the door plane');
            }
        }
    });

    test('A1 horizontal door obeys the same inclusive 0.5 boundary', () => {
        const env = harness.createWorld(rune, {
            width: 9, height: 8,
            walls: [[3, 7]],
        });
        const door = harness.createDoor(rune, 3, 4, Door.HORIZONTAL);
        env.world.addChild(door);

        door.m_openness = 0.4;
        assert.equal(env.world.isBlocked(3, 4), true);
        let hit = env.world.cast(3.5, 3.5, 0, 1, 10);
        assert.equal(hit.hit, true);
        assert.equal(hit.row, 4);
        assert.equal(hit.object, door);

        door.m_openness = 0.5;
        assert.equal(env.world.isBlocked(3, 4), false);
        hit = env.world.cast(3.5, 3.5, 0, 1, 10);
        assert.equal(hit.row, 7, 'ray crosses the half-open horizontal door to the far wall');
        assert.equal(hit.object, null);

        door.m_openness = 0.6;
        assert.equal(env.world.isBlocked(3, 4), false);
        hit = env.world.cast(3.5, 3.5, 0, 1, 10);
        assert.equal(hit.row, 7);
    });

    test('A1 animation crossing: one 500ms step at speed 1 reaches exactly 0.5 and opens passage', () => {
        const env = harness.createWorld(rune, { width: 8, height: 6 });
        const door = harness.createDoor(rune, 2, 2, Door.VERTICAL);
        env.world.addChild(door);

        door.open();
        door.update(499);
        assert.ok(door.openness < 0.5, '499ms advances to ~0.499');
        assert.equal(env.world.isBlocked(2, 2), true, 'still fully blocked just below threshold');

        const env2 = harness.createWorld(rune, { width: 8, height: 6 });
        const door2 = harness.createDoor(rune, 2, 2, Door.VERTICAL);
        env2.world.addChild(door2);
        door2.open();
        door2.update(500);
        assert.equal(door2.openness, 0.5, 'linear motion reaches the inclusive boundary exactly');
        assert.equal(env2.world.isBlocked(2, 2), false, 'exactly half-open is passable');
        const hit = env2.world.cast(1.5, 2.5, 1, 0, 10);
        assert.notEqual(hit.object, door2, 'cast no longer stops on the half-open door');
    });
};
