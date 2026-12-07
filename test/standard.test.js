/**
 * Acceptance tests for multi-light shadows + instancing shader assembly.
 *
 * Run: node --test test/
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { replaceStrings, build, patchES300, GLSL3 } from "../parser.js";
import standardVert from "../shaders/pipeline/standard.vert.js";
import standardFrag from "../shaders/pipeline/standard.frag.js";

const ctx = { capabilities: { isWebGL2: true } };

/** Count occurrences of a substring. */
function count(haystack, needle) {
  return haystack.split(needle).length - 1;
}

/**
 * Indices referenced on a given array, e.g. [0, 2] for "uFoo[2]".
 * Uniform array *declarations* (`uniform sampler2D uFoo[3];`) are ignored by
 * requiring an identifier or `)` before the bracket, so only real indexing is
 * captured.
 */
function referencedIndices(source, arrayName) {
  const pattern = new RegExp(`\\b${arrayName}\\[(\\d+)\\]`, "g");
  const declaration = new RegExp(`uniform[^;]*\\b${arrayName}\\[(\\d+)\\]`);
  const indices = new Set();
  let match;
  while ((match = pattern.exec(source)) !== null) {
    const line = source.slice(source.lastIndexOf("\n", match.index) + 1, match.index);
    if (declaration.test(`${line}${match[0]};`)) continue;
    indices.add(Number(match[1]));
  }
  return [...indices].sort((a, b) => a - b);
}

const allLightOptions = (overrides = {}) => ({
  ambientLights: [],
  directionalLights: [],
  pointLights: [],
  spotLights: [],
  areaLights: [],
  ...overrides,
});

// ---------------------------------------------------------------------------
// 1. Directional + point lights together, only some of them casting shadows
// ---------------------------------------------------------------------------
test("mixed directional and point lights, only some casting shadows", () => {
  const options = allLightOptions({
    // 3 directional: shadow, no shadow, shadow
    directionalLights: [
      { castShadow: true, shadowIntensity: 1 },
      { castShadow: false },
      { castShadow: true, shadowIntensity: 0.5 },
    ],
    // 2 point: no shadow, shadow
    pointLights: [
      { castShadow: false },
      { castShadow: true, shadowIntensity: 1 },
    ],
  });

  const assembled = replaceStrings(build(ctx, standardFrag), options);

  // Every directional light is still evaluated...
  assert.equal(count(assembled, "EvaluateDirectionalLight(data, uDirectionalLights[0]"), 1);
  assert.equal(count(assembled, "EvaluateDirectionalLight(data, uDirectionalLights[1]"), 1);
  assert.equal(count(assembled, "EvaluateDirectionalLight(data, uDirectionalLights[2]"), 1);

  // ...but only the shadowed ones reference a shadow map slot, and at the
  // exact same index as the light itself.
  assert.deepEqual(referencedIndices(assembled, "uDirectionalLights"), [0, 1, 2]);
  assert.deepEqual(
    referencedIndices(assembled, "uDirectionalLightShadowMaps"),
    [0, 2],
  );

  // Light 1 uses the no-shadow overload (two args, no sampler).
  assert.match(
    assembled,
    /EvaluateDirectionalLight\(data, uDirectionalLights\[1\]\);/,
  );

  // Point lights: index 0 unshadowed, index 1 shadowed.
  assert.deepEqual(referencedIndices(assembled, "uPointLights"), [0, 1]);
  assert.deepEqual(referencedIndices(assembled, "uPointLightShadowMaps"), [1]);
  assert.match(assembled, /EvaluatePointLight\(data, uPointLights\[0\]\);/);
  assert.match(
    assembled,
    /EvaluatePointLight\(data, uPointLights\[1\], uPointLightShadowMaps\[1\]\);/,
  );

  // No unroll scaffolding or markers survive unrolling. Regular GLSL loops
  // (e.g. the PCF kernel loops) are unrelated and must remain untouched.
  assert.ok(!assembled.includes("#pragma unroll_loop"));
  assert.ok(!assembled.includes("i < 2; i++"));
  assert.ok(!assembled.includes("i < 3; i++"));
  assert.ok(!assembled.includes("LIGHT_0_CASTS_SHADOW"));
});

// ---------------------------------------------------------------------------
// 2. Instanced rotation combined with skinning: deterministic single chain
// ---------------------------------------------------------------------------
test("instanced rotation and skinning follow one deterministic transform chain", () => {
  const defines = [
    "USE_NORMALS",
    "USE_INSTANCED_ROTATION",
    "USE_INSTANCED_SCALE",
    "USE_INSTANCED_OFFSET",
    "USE_SKIN",
  ];
  const vert = build(ctx, standardVert, defines);

  const rotationPos = vert.indexOf("rotationMat = quatToMat4(rotation)");
  const scalePos = vert.indexOf("position.xyz *= scale");
  const offsetPos = vert.indexOf("position.xyz += offset");
  const skinPos = vert.indexOf("mat4 skinMat");
  const modelPos = vert.indexOf("vec4 positionWorld = uModelMatrix * position");

  assert.ok(rotationPos > -1, "instanced rotation present");
  assert.ok(skinPos > -1, "skinning present");

  // Fixed order: displacement -> scale -> rotation -> offset -> skin -> model
  assert.ok(scalePos < rotationPos, "scale before rotation");
  assert.ok(rotationPos < offsetPos, "rotation before offset");
  assert.ok(offsetPos < skinPos, "instancing before skinning");
  assert.ok(skinPos < modelPos, "skinning before model matrix");
  assert.ok(vert.indexOf("uDisplacement") < scalePos || !vert.includes("USE_DISPLACEMENT_TEXTURE"));

  // Only ONE rotation matrix / skin matrix block must exist: the old shader
  // had divergent #ifndef USE_SKIN / #else branches with duplicate code.
  assert.equal(count(vert, "quatToMat4(rotation)"), 1);
  assert.equal(count(vert, "mat4 skinMat"), 1);
  assert.equal(count(vert, "uModelMatrix * position"), 1);
});

test("displacement texture is applied before instancing and skinning", () => {
  const defines = [
    "USE_NORMALS",
    "USE_TEXCOORD_0",
    "USE_DISPLACEMENT_TEXTURE",
    "USE_INSTANCED_ROTATION",
    "USE_SKIN",
  ];
  const vert = build(ctx, standardVert, defines);

  const displacementPos = vert.indexOf("uDisplacement * h * normal");
  const rotationPos = vert.indexOf("rotationMat = quatToMat4(rotation)");
  const skinPos = vert.indexOf("mat4 skinMat");

  assert.ok(displacementPos > -1);
  assert.ok(displacementPos < rotationPos);
  assert.ok(rotationPos < skinPos);
});

// ---------------------------------------------------------------------------
// 3. A light category with 0 lights leaves no loop body behind
// ---------------------------------------------------------------------------
test("zero-count light categories remove the whole guarded block", () => {
  const options = allLightOptions({
    directionalLights: [{ castShadow: true }],
  });
  const assembled = replaceStrings(build(ctx, standardFrag), options);

  // No point/spot/area/ambient loop bodies or evaluator calls remain.
  assert.ok(!assembled.includes("EvaluatePointLight"));
  assert.ok(!assembled.includes("EvaluateSpotLight"));
  assert.ok(!assembled.includes("EvaluateAreaLight"));
  assert.ok(!assembled.includes("EvaluateAmbientLight"));
  assert.ok(!assembled.includes("uPointLightShadowMaps"));
  assert.ok(!assembled.includes("uSpotLightShadowMaps"));

  // The dead `#if 0 > 0` guards themselves are gone too.
  assert.ok(!assembled.includes("#if 0 > 0"));
  assert.ok(!assembled.includes("NUM_POINT_LIGHTS"));
  assert.ok(!assembled.includes("NUM_SPOT_LIGHTS"));
  assert.ok(!assembled.includes("NUM_AREA_LIGHTS"));
  assert.ok(!assembled.includes("NUM_AMBIENT_LIGHTS"));

  // The one surviving directional loop is fully unrolled.
  assert.match(
    assembled,
    /EvaluateDirectionalLight\(data, uDirectionalLights\[0\], uDirectionalLightShadowMaps\[0\]\);/,
  );
});

test("zero lights everywhere produces no light evaluation at all", () => {
  const assembled = replaceStrings(build(ctx, standardFrag), allLightOptions());
  assert.ok(!assembled.includes("EvaluateDirectionalLight"));
  assert.ok(!assembled.includes("EvaluatePointLight"));
  assert.ok(!assembled.includes("EvaluateSpotLight"));
  assert.ok(!assembled.includes("EvaluateAreaLight"));
  assert.ok(!assembled.includes("EvaluateAmbientLight"));
  assert.ok(!assembled.includes("#pragma unroll_loop"));
});

test("missing light option keys no longer crash (treated as zero)", () => {
  assert.doesNotThrow(() =>
    replaceStrings(build(ctx, standardFrag), {
      directionalLights: [{ castShadow: true }],
    }),
  );
});

// ---------------------------------------------------------------------------
// 4. Shadow intensity 0 must not generate any shadow map sampling
// ---------------------------------------------------------------------------
test("shadowIntensity 0 emits the no-shadow overload without sampler", () => {
  const options = allLightOptions({
    directionalLights: [
      { castShadow: true, shadowIntensity: 1 },
      { castShadow: true, shadowIntensity: 0 },
    ],
    pointLights: [{ castShadow: true, shadowIntensity: 0 }],
    spotLights: [{ castShadow: true, shadowIntensity: 0 }],
  });

  const assembled = replaceStrings(build(ctx, standardFrag), options);

  // Directional light 1 and the point/spot lights carry no shadow map index.
  assert.deepEqual(
    referencedIndices(assembled, "uDirectionalLightShadowMaps"),
    [0],
  );
  assert.deepEqual(referencedIndices(assembled, "uPointLightShadowMaps"), []);
  assert.deepEqual(referencedIndices(assembled, "uSpotLightShadowMaps"), []);

  assert.match(
    assembled,
    /EvaluateDirectionalLight\(data, uDirectionalLights\[1\]\);/,
  );
  assert.match(assembled, /EvaluatePointLight\(data, uPointLights\[0\]\);/);
  assert.match(assembled, /EvaluateSpotLight\(data, uSpotLights\[0\]\);/);

  // The no-shadow overload bodies themselves never call the shadow samplers.
  const noShadowDirectional = assembled.slice(
    assembled.indexOf("void EvaluateDirectionalLight(inout PBRData data, DirectionalLight light) {"),
    assembled.indexOf("void EvaluateDirectionalLight(inout PBRData data, DirectionalLight light, sampler2D shadowMap) {"),
  );
  assert.ok(!noShadowDirectional.includes("getShadow"));
  assert.ok(!noShadowDirectional.includes("shadowMap"));
});

test("partial shadowIntensity keeps sampling and blends with mix()", () => {
  const options = allLightOptions({
    directionalLights: [{ castShadow: true, shadowIntensity: 0.25 }],
  });
  const assembled = replaceStrings(build(ctx, standardFrag), options);
  assert.match(
    assembled,
    /EvaluateDirectionalLight\(data, uDirectionalLights\[0\], uDirectionalLightShadowMaps\[0\]\);/,
  );
  assert.match(assembled, /mix\(\s*1\.0,[\s\S]*?light\.shadowIntensity\s*\)/);
});

// ---------------------------------------------------------------------------
// Full pipeline assembly: build + replaceStrings + patchES300 (WebGL2 output)
// ---------------------------------------------------------------------------
test("standard shader survives build, unroll and patchES300 for both stages", () => {
  const options = allLightOptions({
    directionalLights: [
      { castShadow: true, shadowIntensity: 1 },
      { castShadow: false },
    ],
    pointLights: [
      { castShadow: false },
      { castShadow: true, shadowIntensity: 0 },
      { castShadow: true, shadowIntensity: 1 },
    ],
    spotLights: [{ castShadow: true, shadowIntensity: 0.75 }],
  });

  const vertDefines = [
    "USE_NORMALS",
    "USE_INSTANCED_ROTATION",
    "USE_SKIN",
  ];
  const vert = patchES300(
    replaceStrings(build(ctx, standardVert, vertDefines), options),
    "vertex",
  );
  const frag = patchES300(
    replaceStrings(build(ctx, standardFrag), options),
    "fragment",
  );

  assert.ok(vert.startsWith(GLSL3));
  assert.ok(frag.startsWith(GLSL3));

  // ES300 keyword patching happened.
  assert.ok(vert.includes("in vec3 aPosition;"));
  assert.ok(!frag.includes("texture2D("));
  assert.ok(frag.includes("out vec4 outColor"));

  // Light array indices stay one-to-one: 2 directionals, 3 points, 1 spot.
  assert.deepEqual(referencedIndices(frag, "uDirectionalLights"), [0, 1]);
  assert.deepEqual(referencedIndices(frag, "uPointLights"), [0, 1, 2]);
  assert.deepEqual(referencedIndices(frag, "uSpotLights"), [0]);

  // Shadow maps only at valid indices: directional 0, point 2 (point 1 has
  // intensity 0), spot 0.
  assert.deepEqual(
    referencedIndices(frag, "uDirectionalLightShadowMaps"),
    [0],
  );
  assert.deepEqual(referencedIndices(frag, "uPointLightShadowMaps"), [2]);
  assert.deepEqual(referencedIndices(frag, "uSpotLightShadowMaps"), [0]);

  // Brace balance and preprocessor directive pairing on both stages. (Paren
  // counting is unreliable here because GLSL comments contain stray parens.)
  for (const [name, source] of [["vert", vert], ["frag", frag]]) {
    assert.equal(count(source, "{"), count(source, "}"), `${name} brace balance`);
    const ifCount = (source.match(/^\s*#(if|ifdef|ifndef)\b/gm) || []).length;
    const endifCount = (source.match(/^\s*#endif/gm) || []).length;
    assert.equal(ifCount, endifCount, `${name} #if/#endif pairing`);
  }
});

test("nested braces inside an unrolled loop body are handled", () => {
  const sample = `#if NUM_POINT_LIGHTS > 0
  #pragma unroll_loop
  for (int i = 0; i < NUM_POINT_LIGHTS; i++) {
    if (x > 0.0) {
      #ifdef LIGHT_0_CASTS_SHADOW
        EvaluatePointLight(data, uPointLights[i], uPointLightShadowMaps[i]);
      #else
        EvaluatePointLight(data, uPointLights[i]);
      #endif
    }
  }
#endif`;
  const out = replaceStrings(
    sample,
    allLightOptions({ pointLights: [{ castShadow: true }, { castShadow: false }] }),
  );
  assert.equal(count(out, "if (x > 0.0)"), 2);
  assert.match(out, /uPointLights\[0\], uPointLightShadowMaps\[0\]/);
  assert.match(out, /EvaluatePointLight\(data, uPointLights\[1\]\);/);
  assert.equal(count(out, "{"), count(out, "}"));
});
