//------------------------------------------------------------------------------
// A3 — castView keeps projecting the door leaf at its actual animated
// position and texture offset. The 0.5 gameplay threshold must not alter the
// render projection: rays that intersect the visible (slid) leaf hit the door
// with the openness-derived u; rays at the vacated part pass through.
//------------------------------------------------------------------------------

'use strict';

module.exports = function register(api) {
    const { test, assert, harness, rune } = api;
    const Door = rune.raycast.Door;

    test('A3 vertical door at 0.6: castView hits the remaining leaf with actual u=0.2', () => {
        const env = harness.createWorld(rune, {
            width: 10, height: 8,
            walls: [[8, 3]],
        });
        const door = harness.createDoor(rune, 4, 3, Door.VERTICAL);
        door.m_openness = 0.6;
        env.world.addChild(door);

        // Ray crosses the plane x = 4.5 at local y = 0.8 (world y = 3.8).
        // Texture offset u = localY - openness = 0.8 - 0.6 = 0.2, inside [0,1).
        const hit = env.world.castView(3.5, 3.8, 1, 0, 10);
        assert.equal(hit.hit, true, 'castView hits the visible part of the slid leaf');
        assert.equal(hit.object, door, 'hit object is the door');
        assert.equal(hit.column, 4);
        assert.equal(hit.row, 3);
        assert.equal(hit.side, 0, 'vertical door reports side 0');
        assert.ok(Math.abs(hit.u - 0.2) < 1e-9, 'texture offset follows actual position, u=' + hit.u);
        assert.ok(Math.abs(hit.distance - 1.0) < 1e-9, 'plane distance is cell-center offset');
    });

    test('A3 vertical door at 0.6: ray at the vacated half does not hit the leaf', () => {
        const env = harness.createWorld(rune, {
            width: 10, height: 8,
            walls: [[8, 3]],
        });
        const door = harness.createDoor(rune, 4, 3, Door.VERTICAL);
        door.m_openness = 0.6;
        env.world.addChild(door);

        // Local y = 0.5 -> u = -0.1: the leaf has slid past this region.
        const hit = env.world.castView(3.5, 3.5, 1, 0, 10);
        assert.equal(hit.hit, true, 'the ray still hits something (the far wall)');
        assert.notEqual(hit.object, door, 'the vacated doorway region is not projected as door');
        assert.equal(hit.tile, 1, 'the far wall tile is the rendered hit');
        assert.equal(hit.column, 8);

        // The same ray through the gameplay cast already passes at 0.6 too,
        // but for the threshold reason; castView must instead rely on geometry.
        const gameplay = env.world.cast(3.5, 3.5, 1, 0, 10);
        assert.equal(gameplay.object, null);
        assert.equal(gameplay.column, 8);
    });

    test('A3 castView offset tracks openness continuously (0 to 0.9)', () => {
        const env = harness.createWorld(rune, { width: 8, height: 6 });
        const door = harness.createDoor(rune, 2, 2, Door.VERTICAL);
        env.world.addChild(door);

        // Aim at local y = 0.95 (world y = 2.95), safely inside the leaf
        // window for every tested progress (max progress 0.9 -> u ~= 0.05).
        const localPosition = 0.95;
        for (const progress of [0, 0.1, 0.4, 0.5, 0.6, 0.9]) {
            door.m_openness = progress;
            const hit = env.world.castView(1.5, 2 + localPosition, 1, 0, 10);
            const expectedU = localPosition - progress;
            assert.equal(hit.object, door, 'door projected at progress ' + progress);
            assert.ok(Math.abs(hit.u - expectedU) < 1e-9,
                'u should be ' + expectedU + ' at progress ' + progress + ' but was ' + hit.u);
        }
    });

    test('A3 horizontal door at 0.6 projects along X with side=1 and correct u', () => {
        const env = harness.createWorld(rune, { width: 9, height: 8, walls: [[3, 7]] });
        const door = harness.createDoor(rune, 3, 4, Door.HORIZONTAL);
        door.m_openness = 0.6;
        env.world.addChild(door);

        // Plane y = 4.5; crossing at world x = 3.8 -> local x = 0.8 -> u = 0.2.
        const hit = env.world.castView(3.8, 3.5, 0, 1, 10);
        assert.equal(hit.hit, true);
        assert.equal(hit.object, door);
        assert.equal(hit.side, 1, 'horizontal door reports side 1');
        assert.ok(Math.abs(hit.u - 0.2) < 1e-9, 'horizontal texture offset u=' + hit.u);
    });

    test('A3 a visible closed door still projects the full leaf at progress 0', () => {
        const env = harness.createWorld(rune, { width: 8, height: 6 });
        const door = harness.createDoor(rune, 2, 2, Door.VERTICAL);
        env.world.addChild(door);

        const hit = env.world.castView(1.5, 2.5, 1, 0, 10);
        assert.equal(hit.object, door);
        assert.ok(Math.abs(hit.u - 0.5) < 1e-9, 'center ray maps to u=0.5 on the closed leaf');
    });

    test('A3 castView is unaffected by the pass threshold: at 0.5 the real leaf is still projected', () => {
        const env = harness.createWorld(rune, { width: 8, height: 6 });
        const door = harness.createDoor(rune, 2, 2, Door.VERTICAL);
        door.m_openness = 0.5;
        env.world.addChild(door);

        // At exactly the threshold gameplay is passable, but the leaf still
        // occupies local y in [0.5, 1]; aim at y = 2.75 (local 0.75 -> u=0.25).
        const view = env.world.castView(1.5, 2.75, 1, 0, 10);
        assert.equal(view.object, door, 'rendering still projects the half-open leaf');
        assert.ok(Math.abs(view.u - 0.25) < 1e-9, 'u=' + view.u);

        const gameplay = env.world.cast(1.5, 2.75, 1, 0, 10);
        assert.notEqual(gameplay.object, door, 'gameplay cast treats 0.5 as passable');
    });
};
