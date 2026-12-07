//------------------------------------------------------------------------------
// A2 — trace, pick, hasLineOfSight, canOccupy and move share the 0.5 rule.
// At progress 0.6 every gameplay query/movement passes the door cell; at 0.4
// the same operations are stopped. getPath() (which uses isBlocked) is covered
// with a corridor whose only crossing is the door.
//------------------------------------------------------------------------------

'use strict';

module.exports = function register(api) {
    const { test, assert, harness, rune } = api;
    const Door = rune.raycast.Door;

    function buildLineWorld(progress) {
        const env = harness.createWorld(rune, {
            width: 10, height: 8,
            walls: [[8, 3]], // wall terminates the line behind the door
        });
        const door = harness.createDoor(rune, 4, 3, Door.VERTICAL);
        door.m_openness = progress;
        env.world.addChild(door);

        // A real billboard standing behind the door at (7.5, 3.5), radius 0.3.
        const billboard = new rune.raycast.Billboard(
            7.5, 3.5, 16, 16, new harness.StubHTMLImageElement(16, 16)
        );
        billboard.interactive = false;
        env.world.addChild(billboard);

        return { env: env, door: door, billboard: billboard };
    }

    test('A2 trace reaches the behind billboard at 0.6 and stops at the door at 0.4', () => {
        const open = buildLineWorld(0.6);
        let hit = open.env.world.trace(3.5, 3.5, 1, 0, 10);
        assert.equal(hit.hit, true);
        assert.equal(hit.object, open.billboard, 'trace should reach the billboard behind the half-open door');
        assert.ok(hit.distance < 4.5, 'billboard distance is before the far wall, got ' + hit.distance);

        const closed = buildLineWorld(0.4);
        hit = closed.env.world.trace(3.5, 3.5, 1, 0, 10);
        assert.equal(hit.object, closed.door, 'trace should stop at the below-threshold door');
        assert.equal(hit.column, 4);
    });

    test('A2 pick can still select the doorway at every progress so it can be closed', () => {
        for (const progress of [0, 0.4, 0.5, 0.6, 1]) {
            const { env, door } = buildLineWorld(progress);
            const target = env.world.pick(3.5, 3.5, 1, 0, 10);
            assert.equal(target, door, 'pick should return the door at progress ' + progress);
        }

        // Occlusion still follows the threshold: a ray aimed at the door from
        // a position where another wall blocks first must not pick it.
        const env = harness.createWorld(rune, {
            width: 10, height: 8,
            walls: [[2, 3], [8, 3]],
        });
        const door = harness.createDoor(rune, 4, 3, Door.VERTICAL);
        door.m_openness = 0.6;
        env.world.addChild(door);
        const target = env.world.pick(0.5, 3.5, 1, 0, 10);
        assert.notEqual(target, door, 'a wall between observer and door occludes picking');
    });

    test('A2 hasLineOfSight is clear across a 0.6 door and blocked at 0.4', () => {
        const source = { x: 3.5, y: 3.5 };
        const target = { x: 7.5, y: 3.5 };

        const open = buildLineWorld(0.6);
        assert.equal(open.env.world.hasLineOfSight(source, target), true,
            'line of sight crosses a half-open door');

        const closed = buildLineWorld(0.4);
        assert.equal(closed.env.world.hasLineOfSight(source, target), false,
            'line of sight is stopped by a below-threshold door');

        const atBoundary = buildLineWorld(0.5);
        assert.equal(atBoundary.env.world.hasLineOfSight(source, target), true,
            'exactly 0.5 is clear');
    });

    test('A2 canOccupy accepts the door cell at 0.6 and rejects it at 0.4', () => {
        const actor = { radius: 0.2 };
        const position = { x: 4.5, y: 3.5 }; // center of the door cell

        const open = buildLineWorld(0.6);
        assert.equal(open.env.world.canOccupy(actor, position), true,
            'actor footprint fits the half-open door cell');

        const closed = buildLineWorld(0.4);
        assert.equal(closed.env.world.canOccupy(actor, position), false,
            'actor footprint cannot occupy a fully-blocked below-threshold cell');

        const boundary = buildLineWorld(0.5);
        assert.equal(boundary.env.world.canOccupy(actor, position), true,
            'boundary 0.5 occupancy is allowed');
    });

    test('A2 move slides through a 0.6 door but is stopped by a 0.4 door', () => {
        const open = buildLineWorld(0.6);
        const moverOpen = { x: 3.2, y: 3.5, radius: 0.2 };
        open.env.world.move(moverOpen, 2.0, 0);
        assert.ok(moverOpen.x > 4.5, 'mover crosses the door cell at 0.6, x=' + moverOpen.x);
        assert.ok(Math.abs(moverOpen.x - 5.2) < 1e-9, 'mover reaches requested displacement, x=' + moverOpen.x);

        const openLong = buildLineWorld(0.6);
        const moverLong = { x: 3.2, y: 3.5, radius: 0.2 };
        openLong.env.world.move(moverLong, 3.0, 0);
        assert.ok(moverLong.x > 5.5, 'long move passes fully through the doorway, x=' + moverLong.x);

        const closed = buildLineWorld(0.4);
        const moverClosed = { x: 3.2, y: 3.5, radius: 0.2 };
        closed.env.world.move(moverClosed, 2.0, 0);
        assert.ok(moverClosed.x < 4.0, 'mover is stopped before/at the closed door cell, x=' + moverClosed.x);
        assert.ok(moverClosed.x > 3.5, 'circle contact stops at the cell edge, x=' + moverClosed.x);

        // The same blocking applies to the vertical axis for a horizontal door.
        const envH = harness.createWorld(rune, { width: 9, height: 8, walls: [[3, 7]] });
        const doorH = harness.createDoor(rune, 3, 4, Door.HORIZONTAL);
        doorH.m_openness = 0.4;
        envH.world.addChild(doorH);
        const moverH = { x: 3.5, y: 3.2, radius: 0.2 };
        envH.world.move(moverH, 0, 2.0);
        assert.ok(moverH.y < 4.0, 'horizontal door blocks southward movement below threshold, y=' + moverH.y);

        doorH.m_openness = 0.6;
        envH.world.move(moverH, 0, 2.0);
        assert.ok(moverH.y > 4.5, 'horizontal door lets movement through at 0.6, y=' + moverH.y);
    });

    test('A2 getPath routes through the only corridor crossing once the door reaches 0.5', () => {
        // Column 4 is a solid wall except the door cell (4,3).
        const walls = [];
        for (let row = 0; row < 7; row++) {
            if (row !== 3) walls.push([4, row]);
        }
        const env = harness.createWorld(rune, { width: 9, height: 7, walls: walls });
        const door = harness.createDoor(rune, 4, 3, Door.VERTICAL);
        env.world.addChild(door);

        door.m_openness = 0.4;
        assert.equal(env.world.isBlocked(4, 3), true);
        const blockedPath = env.world.getPath(2.5, 3.5, 6.5, 3.5);
        assert.equal(blockedPath, null, 'no route through a below-threshold door in a sealed corridor');

        door.m_openness = 0.6;
        assert.equal(env.world.isBlocked(4, 3), false);
        const openPath = env.world.getPath(2.5, 3.5, 6.5, 3.5);
        assert.ok(openPath, 'a path exists through the half-open door');
        let crossesDoor = false;
        for (let i = 0; i < openPath.length; i++) {
            const point = openPath.getAt(i);
            if (Math.floor(point.x) === 4 && Math.floor(point.y) === 3) crossesDoor = true;
        }
        assert.equal(crossesDoor, true, 'path cell sequence includes the door cell');
    });
};
