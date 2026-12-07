//------------------------------------------------------------------------------
// Minimal dependency-free test registry for the Rune door acceptance suite.
// Each acceptance module exports register(api) where api exposes test/assert.
//------------------------------------------------------------------------------

'use strict';

const assert = require('node:assert/strict');

const tests = [];

function test(name, fn) {
    tests.push({ name: name, fn: fn });
}

async function run() {
    let passed = 0;
    let failed = 0;
    const failures = [];
    const started = Date.now();

    for (const entry of tests) {
        try {
            await entry.fn();
            passed++;
            console.log('  ok - ' + entry.name);
        } catch (error) {
            failed++;
            failures.push({ name: entry.name, error: error });
            console.error('  FAIL - ' + entry.name);
            const stack = error && error.stack ? error.stack.split('\n').slice(0, 6).join('\n') : String(error);
            console.error('    ' + stack.replace(/\n/g, '\n    '));
        }
    }

    const elapsed = Date.now() - started;
    console.log('');
    console.log('Door acceptance: ' + passed + ' passed, ' + failed + ' failed (' + elapsed + 'ms)');
    if (failed > 0) {
        console.error('');
        console.error('Failed cases:');
        for (const failure of failures) {
            console.error('  - ' + failure.name);
        }
    }
    return failed === 0;
}

module.exports = { test: test, run: run, assert: assert, tests: tests };
