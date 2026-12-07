#!/usr/bin/env node
//------------------------------------------------------------------------------
// Executable local acceptance for the raycast door progress work.
//
// Run with Node (no npm install / Electron / network needed):
//   node test/run-acceptance.cjs
// or:
//   npm run acceptance
//
// Loads the real ES5 sources from src/ in the same order as
// bin-debug/index.html and runs the A1-A6 acceptance scenarios registered in
// test/acceptance/. Exits non-zero when any case fails.
//------------------------------------------------------------------------------

'use strict';

const path = require('path');
const mini = require('./support/mini-test.cjs');
const harness = require('./support/rune-harness.cjs');

const rune = harness.loadRune();

const api = {
    test: mini.test,
    assert: mini.assert,
    harness: harness,
    rune: rune,
};

const suites = [
    './acceptance/01-half-open-threshold.cjs',
    './acceptance/02-unified-queries.cjs',
    './acceptance/03-cast-view-projection.cjs',
    './acceptance/04-removal-disposal.cjs',
    './acceptance/05-repeated-trigger.cjs',
    './acceptance/06-demo-scenario.cjs',
];

async function main() {
    console.log('Rune raycast door acceptance (Node ' + process.version + ')');
    console.log('Repo: ' + harness.REPO_ROOT);
    console.log('');

    for (const suite of suites) {
        console.log('Suite ' + suite);
        const register = require(path.join(__dirname, suite));
        register(api);
    }

    const ok = await mini.run();
    process.exit(ok ? 0 : 1);
}

main().catch((error) => {
    console.error('Acceptance runner crashed:');
    console.error(error && error.stack ? error.stack : error);
    process.exit(2);
});
