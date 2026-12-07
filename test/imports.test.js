import { test } from "node:test";
import assert from "node:assert/strict";

// Import only modules that do not depend on uninstalled packages
// (glsl-tone-map / glsl-smaa live under post-processing, not the standard
// pipeline or parser).
import * as pipeline from "../shaders/pipeline/index.js";
import * as chunks from "../shaders/chunks/index.js";
import {
  build,
  patchES300,
  replaceStrings,
  formatDefines,
  formatExtensions,
  getFormattedError,
  GLSL3,
} from "../parser.js";

test("all pipeline shaders import and are strings", () => {
  for (const [name, entry] of Object.entries(pipeline)) {
    if (entry.vert) assert.equal(typeof entry.vert, "string", `${name}.vert`);
    if (entry.frag) assert.equal(typeof entry.frag, "string", `${name}.frag`);
  }
});

test("all chunks import as strings or named-export objects", () => {
  for (const [name, chunk] of Object.entries(chunks)) {
    assert.ok(
      typeof chunk === "string" || (chunk !== null && typeof chunk === "object"),
      `chunk ${name}`,
    );
  }
  // math exposes individual GLSL snippets by name
  assert.equal(typeof chunks.math.quatToMat4, "string");
});

test("public parser API is intact", () => {
  for (const fn of [
    build,
    patchES300,
    replaceStrings,
    formatDefines,
    formatExtensions,
    getFormattedError,
  ]) {
    assert.equal(typeof fn, "function");
  }
  assert.equal(typeof GLSL3, "string");
});
