//------------------------------------------------------------------------------
// A6 — Production-shaped acceptance against the shipped demo map
// (demo/asset/json/demo_raycast_map.json) and the real Scene005 interaction
// pattern: camera.pick() -> door.toggle() -> hierarchy updates advance the
// animation -> Camera.move() collides through World.move().
//
// This is the headless, deterministic equivalent of pressing SPACE near the
// door in the Electron demo: the door starts blocked, the player waits at the
// cell edge until progress crosses 0.5, then walks through; closing later
// blocks the reverse crossing below 0.5.
//------------------------------------------------------------------------------

'use strict';

module.exports = function register(api) {
    const { test, assert, harness, rune } = api;
    const Door = rune.raycast.Door;

    test('A6 demo map: SPACE-style toggle opens and the player crosses after the 0.5 midpoint, then closing blocks return', () => {
        const demo = harness.loadDemoMap(rune);
        const mapJson = demo.json;
        const doorData = mapJson.doors[0];
        assert.equal(doorData.column, 3);
        assert.equal(doorData.row, 2);
        assert.equal(doorData.orientation, Door.VERTICAL);

        const world = new rune.raycast.World(demo.map);
        const spawn = mapJson.spawn;
        const camera = new rune.raycast.Camera(spawn.x, spawn.y, spawn.angle);

        const door = new Door(
            doorData.column, doorData.row, doorData.texture, doorData.orientation
        );
        // Mirror Scene005.m_initDoors(): closing is blocked while the observer
        // footprint overlaps the door cell.
        door.canClose = function () {
            return !world.overlapsCell(camera, this.x, this.y);
        };
        world.addChild(door);

        // Initial state: closed door blocks the cell; the demo interaction
        // range (2.5 tiles) from the spawn picks exactly this door.
        assert.equal(door.openness, 0);
        assert.equal(world.isBlocked(3, 2), true);
        assert.equal(camera.pick(world, 2.5), door);

        // Player presses the interact key (Scene005.m_interact).
        const picked = camera.pick(world, 2.5);
        assert.equal(picked, door);
        picked.toggle();
        assert.equal(door.m_target, 1);

        const frameMs = 16;
        const movePerFrame = 2 * frameMs / 1000; // demo movement speed: 2 tiles/s
        let firstPassFrame = -1;
        let cameraXAtThreshold = null;
        const positions = [];

        for (let frame = 0; frame < 120; frame++) {
            world.update(frameMs); // advances the door through the display hierarchy
            camera.move(world, 0, 1, movePerFrame); // forward along angle 0 (+X)
            positions.push(camera.x);

            if (firstPassFrame === -1 && door.openness >= Door.PASS_THRESHOLD) {
                firstPassFrame = frame;
                cameraXAtThreshold = camera.x;
            }
        }

        assert.notEqual(firstPassFrame, -1, 'opening animation reaches 0.5 within the simulated frames');
        assert.equal(door.openness, 1, 'door finishes opening (16ms * 63 frames at speed 1)');

        // Before the threshold frame the player must still be held at the door
        // cell edge (circle radius 0.2 contacts the cell at x ~= 2.8).
        for (let frame = 0; frame < firstPassFrame; frame++) {
            assert.ok(positions[frame] < 3.0,
                'player cannot enter the door cell before half-open at frame ' + frame +
                ' (x=' + positions[frame] + ')');
        }
        assert.ok(cameraXAtThreshold < 3.2, 'player is waiting at the doorway when threshold hits');

        // After the threshold the player travels through the door cell and is
        // stopped by the wall at (5,2), around x = 4.8.
        assert.ok(camera.x > 4.2, 'player crosses the half-open doorway, final x=' + camera.x);
        assert.ok(camera.x < 5.0, 'player stops at the wall behind the door, x=' + camera.x);

        // Turn around and interact with the now-open door to close it.
        camera.angle = Math.PI; // face west
        const closingTarget = camera.pick(world, 2.5);
        assert.equal(closingTarget, door, 'player can pick the door from the far side to close it');
        closingTarget.toggle();
        assert.equal(door.m_target, 0);

        // Step the closing animation without moving; the occupancy guard keeps
        // closing allowed because the camera is clear of the door cell.
        for (let frame = 0; frame < 45; frame++) {
            world.update(frameMs);
        }
        assert.ok(door.openness < Door.PASS_THRESHOLD, 'closing passes below 0.5, openness=' + door.openness);
        assert.equal(world.isBlocked(3, 2), true, 'door cell blocks again below the threshold');

        // Attempt to walk back west through the closing door.
        const xBefore = camera.x;
        camera.move(world, 0, 1, 1.0);
        assert.ok(camera.x < xBefore, 'movement toward the door is attempted');
        assert.ok(camera.x > 4.1, 'player is stopped on the east side of the closing door, x=' + camera.x);
        assert.ok(camera.x < 4.5, 'circle contact holds at the door cell edge, x=' + camera.x);
    });

    test('A6 headless scene wiring: World update drives Door update via the container hierarchy', () => {
        const env = harness.createWorld(rune, { width: 6, height: 6 });
        const door = harness.createDoor(rune, 2, 2, Door.VERTICAL);
        env.world.addChild(door);

        door.toggle(); // 0 -> 1
        assert.equal(door.m_target, 1);
        // Before any hierarchy tick the progress is still zero: the animation
        // is advanced solely through the normal update lifecycle.
        assert.equal(door.openness, 0);

        env.world.update(250);
        assert.ok(Math.abs(door.openness - 0.25) < 1e-12);
        env.world.update(250);
        assert.ok(Math.abs(door.openness - 0.5) < 1e-12);
        assert.equal(env.world.isBlocked(2, 2), false, 'half-open under hierarchy-driven animation');
        env.world.update(500);
        assert.equal(door.openness, 1);
    });
};
