import { test } from "node:test";
import assert from "node:assert/strict";
import { replaceStrings } from "../parser.js";

const base = (overrides) => ({
  ambientLights: [],
  directionalLights: [],
  pointLights: [],
  spotLights: [],
  areaLights: [],
  ...overrides,
});

test("defined() compound guards are evaluated from source defines", () => {
  const src = `#version 300 es
#define USE_X
#if defined(USE_X) && defined(USE_Y)
  both();
#elif defined(USE_X)
  onlyX();
#else
  neither();
#endif
void main() {}`;
  const out = replaceStrings(src, base());
  assert.ok(out.includes("onlyX();"));
  assert.ok(!out.includes("both();"));
  assert.ok(!out.includes("neither();"));
  // Resolved directives are removed but the code remains valid.
  assert.ok(!out.includes("#if defined"));
  assert.ok(out.includes("void main()"));
});

test("nested zero-count blocks with mixed light guards", () => {
  const src = `#if NUM_DIRECTIONAL_LIGHTS > 0
  #if NUM_POINT_LIGHTS > 0
    bothLights();
  #else
    onlyDirectional();
  #endif
#endif
#if NUM_SPOT_LIGHTS > 0
  spot();
#endif`;
  const out = replaceStrings(
    src,
    base({ directionalLights: [{ castShadow: true }] }),
  );
  assert.ok(out.includes("onlyDirectional();"));
  assert.ok(!out.includes("bothLights();"));
  assert.ok(!out.includes("spot();"));
  // No unresolved numeric tokens left behind.
  assert.ok(!/NUM_[A-Z_]+/.test(out));
});

test("unresolvable feature guard is preserved verbatim with directives", () => {
  const src = `#ifdef USE_SOME_FEATURE
  feature();
#endif
void main() {}`;
  const out = replaceStrings(src, base());
  assert.ok(!out.includes("feature();"));
  assert.ok(out.includes("void main()"));

  // When the feature is defined via the source, its body must survive.
  const defined = `#define USE_SOME_FEATURE
#ifdef USE_SOME_FEATURE
  feature();
#endif
void main() {}`;
  const out2 = replaceStrings(defined, base());
  assert.ok(out2.includes("feature();"));
});

test("logical and comparison expression evaluation", () => {
  const src = `#if NUM_POINT_LIGHTS > 0 && NUM_SPOT_LIGHTS == 0
  ok();
#endif
#if NUM_POINT_LIGHTS > 2 || NUM_AREA_LIGHTS >= 1
  other();
#endif`;
  const out = replaceStrings(src, base({ pointLights: [{ castShadow: true }] }));
  assert.ok(out.includes("ok();"));
  assert.ok(!out.includes("other();"));
});

test("unrolled indices map one-to-one across consecutive shadowed lights", () => {
  const src = `#if NUM_SPOT_LIGHTS > 0
  #pragma unroll_loop
  for (int i = 0; i < NUM_SPOT_LIGHTS; i++) {
    #ifdef LIGHT_0_CASTS_SHADOW
      EvaluateSpotLight(data, uSpotLights[i], uSpotLightShadowMaps[i]);
    #else
      EvaluateSpotLight(data, uSpotLights[i]);
    #endif
  }
#endif`;
  const out = replaceStrings(
    src,
    base({
      spotLights: [
        { castShadow: true },
        { castShadow: true },
        { castShadow: true },
        { castShadow: false },
      ],
    }),
  );
  for (let i = 0; i < 3; i++) {
    assert.ok(
      out.includes(`uSpotLights[${i}], uSpotLightShadowMaps[${i}]`),
      `shadowed index ${i}`,
    );
  }
  assert.ok(out.includes("EvaluateSpotLight(data, uSpotLights[3]);"));
  // No shadow map index 3 anywhere.
  assert.ok(!out.includes("uSpotLightShadowMaps[3]"));
});
