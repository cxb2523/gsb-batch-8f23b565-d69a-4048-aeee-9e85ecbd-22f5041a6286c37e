//------------------------------------------------------------------------------
// A5 — Repeated interaction never stacks animations and never pushes progress
// outside [0, 1]. The door owns exactly one Motion controller for its lifetime;
// triggers only retarget it. A counting wrapper around Door.Motion proves that
// no additional animation instance is constructed by repeated triggers.
//------------------------------------------------------------------------------

'use strict';

module.exports = function register(api) {
    const { test, assert, harness, rune } = api;
    const Door = rune.raycast.Door;

    test('A5 repeated open/close/toggle reuses one Motion instance and stays clamped', () => {
        const env = harness.createWorld(rune, { width: 8, height: 6 });
        const door = harness.createDoor(rune, 2, 2, Door.VERTICAL);
        env.world.addChild(door);
        const motion = door.m_motion;

        // A counting wrapper records how many Motion controllers are constructed.
        const OriginalMotion = Door.Motion;
        let constructed = 0;
        function CountingMotion(owner) {
            constructed++;
            return new OriginalMotion(owner);
        }
        CountingMotion.prototype = OriginalMotion.prototype;
        Door.Motion = CountingMotion;
        try {
            const countedDoor = new Door(5, 2, new harness.StubHTMLImageElement(16, 16), Door.VERTICAL);
            env.world.addChild(countedDoor);
            assert.equal(constructed, 1, 'exactly one Motion is constructed per door');
            const countedMotion = countedDoor.m_motion;

            // Burst of every trigger kind, including same-frame repeats.
            for (let i = 0; i < 50; i++) countedDoor.open();
            for (let i = 0; i < 50; i++) countedDoor.close();
            for (let i = 0; i < 100; i++) countedDoor.toggle();
            for (let i = 0; i < 20; i++) countedDoor.toggle();

            assert.equal(countedDoor.m_motion, countedMotion, 'the same Motion instance is retained');
            assert.equal(constructed, 1, 'triggers never construct additional animations');

            // Huge steps and repeated advancement cannot escape [0, 1].
            countedDoor.open();
            for (let i = 0; i < 20; i++) countedDoor.update(100000);
            assert.equal(countedDoor.openness, 1, 'opening clamps at exactly 1');
            assert.equal(countedDoor.isOpen, true);

            countedDoor.close();
            for (let i = 0; i < 20; i++) countedDoor.update(100000);
            assert.equal(countedDoor.openness, 0, 'closing clamps at exactly 0');
            assert.equal(countedDoor.isOpen, false);
        } finally {
            Door.Motion = OriginalMotion;
        }

        // The original door behaves identically through rapid reversal.
        door.open();
        door.update(500); // 0.5
        assert.ok(Math.abs(door.openness - 0.5) < 1e-12);
        for (let i = 0; i < 10; i++) door.toggle(); // even count -> target back to 1? target was 1; toggles flip 10x -> 1
        door.update(250); // +0.25 -> 0.75
        assert.ok(door.openness > 0.5 && door.openness < 1);

        door.close();
        const samples = [];
        for (let i = 0; i < 8; i++) {
            door.update(150); // -0.15 each
            samples.push(door.openness);
            assert.ok(door.openness >= 0 && door.openness <= 1, 'progress always in [0,1]');
        }
        assert.equal(door.openness, 0, 'closes fully after enough steps');
        const decreasing = samples.every((value, i) => i === 0 || value <= samples[i - 1] + 1e-12);
        assert.equal(decreasing, true, 'closing progress is monotonic while target is 0');
        assert.equal(motion, door.m_motion, 'original door still owns its single motion');
    });

    test('A5 repeated triggers do not multiply the per-step advance rate', () => {
        const env = harness.createWorld(rune, { width: 8, height: 6 });
        const door = harness.createDoor(rune, 3, 3, Door.VERTICAL);
        env.world.addChild(door);
        door.speed = 1;

        door.open();
        door.update(250); // one step of 250ms at speed 1 -> 0.25
        assert.ok(Math.abs(door.openness - 0.25) < 1e-12, 'single step advances exactly once');

        // Spam the trigger before the next advancement; there is still only one
        // motion state, so the following single step adds exactly 0.25.
        for (let i = 0; i < 100; i++) door.open();
        door.update(250);
        assert.ok(Math.abs(door.openness - 0.5) < 1e-12,
            '100 repeated triggers do not stack motion; openness=' + door.openness);
        assert.equal(env.world.isBlocked(3, 3), false, 'threshold reached through the shared motion');
    });

    test('A5 world update drives each door motion exactly once per frame', () => {
        const env = harness.createWorld(rune, { width: 8, height: 6 });
        const door = harness.createDoor(rune, 2, 2, Door.VERTICAL);
        env.world.addChild(door);
        door.open();

        // One hierarchy tick with a 1000ms step completes the opening once.
        env.world.update(1000);
        assert.equal(door.openness, 1, 'hierarchy update advances the single child motion once');
        assert.equal(door.animating, false, 'motion is idle at target');

        // Repeated world ticks at the target do not change progress.
        env.world.update(16);
        env.world.update(16);
        assert.equal(door.openness, 1);
    });

    test('A5 rapid toggle reversal stays bounded and converges to the latest target', () => {
        const env = harness.createWorld(rune, { width: 8, height: 6 });
        const door = harness.createDoor(rune, 4, 4, Door.HORIZONTAL);
        env.world.addChild(door);

        // Alternate targets every 50ms frame for a while, recording progress.
        let target = 0;
        for (let frame = 0; frame < 40; frame++) {
            if (frame % 3 === 0) {
                door.toggle();
                target = 1 - target;
            }
            door.update(50); // speed 1 -> 0.05 per frame
            assert.ok(door.openness >= 0 && door.openness <= 1, 'bounded at frame ' + frame);
        }

        // Settle on open and run enough time to converge exactly to 1.
        door.open();
        door.update(10000);
        assert.equal(door.openness, 1);
        door.update(16);
        assert.equal(door.openness, 1);

        door.close();
        door.update(10000);
        assert.equal(door.openness, 0);
    });
};
