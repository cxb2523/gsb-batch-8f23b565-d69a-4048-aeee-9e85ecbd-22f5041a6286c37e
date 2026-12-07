# q5play local acceptance tests

These tests cover controller hotplug behavior: slot management, input reset,
and `GrabberJoint` release across connect / disconnect / reconnect cycles.

## Run

```sh
npm test
```

or directly:

```sh
node --test "tests/**/*.test.js"
```

No third-party packages are required — only Node.js (built-in test runner).

## Why a sandbox?

`q5play.js` is normally loaded as a q5/p5 addon and needs a browser plus the
Box2D v3 WASM module, neither of which is available in an offline Node run.
`helpers/q5play-sandbox.js` therefore:

1. reads the real `q5play.js` source,
2. extracts the actual `InputDevice`, `Joint`, `GrabberJoint`, `Contro` and
   `Contros` class declarations (brace-matched, comment/string aware),
3. evaluates them in a `vm` context where Box2D, the DOM and the q5 runtime
   are replaced with small fakes.

The production code under test is the exact code shipped in `q5play.js`; only
its external dependencies are stubbed. The fake Box2D module records every
created/destroyed body and joint id so tests can assert on joint lifecycle.

## Coverage

- `remove(index)` nulls a slot without shortening the array.
- A disconnected empty slot is reused by a new device; occupied slots are
  never overwritten.
- `onConnect` returning `false` rejects a controller and occupies no slot.
- Reconnection reuses the original slot (no duplicate) and input state is
  reset while the controller is offline.
- Disconnecting a grabbing controller releases **all** of its
  `GrabberJoint`s (including multiple simultaneous grabs): each joint leaves
  the sprite's `joints` array and is deleted, and reconnect-then-grab creates
  fresh joints with new ids.
- Existing `swap()` and the default `onDisconnect()` behavior are unchanged.
